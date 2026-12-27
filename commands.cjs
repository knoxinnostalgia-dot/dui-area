'use strict'
const pos=require('./store'),ops=require('./operations'),ins=require('./insights')
const ensure=(value,message='Check the submitted values')=>{if(!value)throw Object.assign(Error(message),{publicMessage:message,status:400})}
const text=(v,max=160)=>{ensure(typeof v==='string'&&v.length<=max);return v.trim()}
const money=n=>Number.isFinite(n)&&n>=0&&n<=1e9&&pos.cents(n)/100===n
function cart(s,d,allowEmpty=false){
  const items=d.items
  ensure(Array.isArray(items)&&items.length<=200&&(allowEmpty||items.length))
  s.cart=pos.emptyCart()
  for(const item of items){
    ensure(Number.isSafeInteger(item.quantity)&&item.quantity>0)
    pos.adjust(s,item.id,item.quantity)
  }
  const {unit='%',discount=0,customer='',note=''}=d
  ensure(['%','Ks'].includes(unit)&&money(discount)&&discount<=(unit==='%'?100:pos.totals(s).subtotal))
  Object.assign(s.cart,{unit,discount,customer:text(customer,100),note:text(note,500)})
  pos.totals(s)
}
function amend(s,d){
  const p=s.products.find(x=>x.id===d.id)
  if(d.action==='product'){
    ensure(!d.id||p)
    const name=text(d.name,70),sku=text(d.sku,48),category=text(d.category,32),variant=text(d.variant||'',48)
    ensure(name&&category&&sku&&money(d.price)&&(d.unitCost==null||money(d.unitCost)))
    ensure(!s.products.some(x=>x!==p&&x.sku.toLowerCase()===sku.toLowerCase()),'SKU already in use')
    ensure([d.stock,d.reorder].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000))
    const item=p||{id:pos.uid(),stock:0}
    if(d.image!=null)ensure(typeof d.image==='string'&&d.image.length<1500000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(d.image))
    Object.assign(item,{name,sku,category,variant,price:d.price,reorder:d.reorder,unitCost:d.unitCost??null})
    if('image' in d){item.image=d.image;if(!d.image)delete item.photo}
    if(item.stock!==d.stock)ops.move(s,item,d.stock-item.stock,p?'Stock adjustment':'Opening stock')
    if(!p)s.products.unshift(item)
    return item.id
  }
  ensure(p)
  if(d.action==='stock'){
    ensure(!p.archived&&Number.isSafeInteger(d.quantity)&&d.quantity>0&&d.quantity<=1000000)
    ops.move(s,p,d.quantity,text(d.note||'Delivery'))
  }else{
    ensure(typeof d.archived==='boolean'&&!s.held.some(h=>h.items.some(x=>x.id===p.id)))
    p.archived=d.archived
  }
  return p.id
}
function settings(s,d){
  s.settings.name=text(d.name,48)
  ensure(s.settings.name)
  s.settings.taxRate=d.taxRate
  if(d.timeZone){
    const zone=text(d.timeZone,80)
    ensure(zone)
    try{new Intl.DateTimeFormat('en',{timeZone:zone})}catch{ensure(false,'Use an IANA time zone such as Asia/Yangon')}
    s.settings.timeZone=zone
  }
  if('manualRate' in d)s.settings.manualRate=d.manualRate
  if('qrBaseUrl' in d){
    const base=text(d.qrBaseUrl,600)
    if(base)pos.qrPayload({sku:'test',id:'test'},base)
    s.settings.qrBaseUrl=base
  }
  pos.totals(s)
}
function projection(s,actor){
  const {login,till,role}=actor
  const data={...s,cart:pos.emptyCart(),settings:{...s.settings,staff:login},till}
  if(role!=='cashier')return data
  const shifts=s.shifts.filter(x=>x.staff===login&&(x.till||'Main')===till)
  const current=ops.current(s)
  const visible=({id,sku,name,category,variant,price,stock,reorder,image,photo})=>({id,sku,name,category,variant,price,stock,reorder,image,photo})
  const held=s.held.filter(h=>h.operator===login&&h.till===till)
    .map(({id,createdAt,note,customer,discount,unit,items})=>({id,createdAt,note,customer,discount,unit,
      items:items.map(({id,quantity})=>({id,quantity}))}))
  const shift=({id,staff,till,opening,createdAt,moves,closedAt,counted,closedBy})=>({
    id,staff,till,opening,createdAt,closedAt,counted,closedBy,
    moves:moves.map(({id,staff,amount,direction,note,createdAt})=>({id,staff,amount,direction,note,createdAt}))})
  return {settings:{name:s.settings.name,staff:login,taxRate:s.settings.taxRate,timeZone:s.settings.timeZone,manualRate:s.settings.manualRate,liveRate:s.settings.liveRate},
    till,cart:pos.emptyCart(),held,
    products:s.products.filter(p=>!p.archived).map(visible),sales:[],expenses:[],suppliers:[],stockMovements:[],purchases:[],
    shifts:shifts.map(x=>({...shift(x),summary:ops.drawer(s,x)})),occupied:!!current&&current.staff!==login}
}
function report(s,d){
  ensure(ins.periods.includes(d.period))
  const now=ins.clock(s)
  const range=ins.bounds(d.period,now,!!d.previous)
  const {paid,shifts,...summary}=ins.summarize(s,range)
  return {...summary,timeZone:s.settings.timeZone,shifts:shifts.map(x=>({...x,summary:ops.drawer(s,x)}))}
}
function apply(s,actor,d,saleId){
  const action=d.action,owner=actor.role==='owner',manage=owner||actor.role==='manager'
  const active=ops.current(s)
  function ensure(ok,status=400){if(!ok)throw Object.assign(Error('Request declined'),{status})}
  let result,detail=''
  s.settings.staff=actor.login
  if(['cashMove','closeShift','sale'].includes(action)&&!manage&&active?.staff!==actor.login)ensure(false,403)
  if(action==='settings'){
    ensure(owner,403)
    settings(s,d)
  }else if(['product','stock','archive'].includes(action)){
    ensure(manage,403)
    detail=' '+amend(s,d)
  }else if(['hold','resume','deleteHeld'].includes(action)){
    const target=s.held.find(x=>x.id===d.id)
    if(action!=='hold')ensure(target&&(manage||target.operator===actor.login&&target.till===actor.till),403)
    const previous=s.cart
    if(action!=='deleteHeld'){
      cart(s,d,true)
      if(action==='hold')ensure(s.cart.items.length)
      if(s.cart.items.length){
        pos.hold(s)
        Object.assign(s.held[0],{operator:actor.login,till:actor.till})
      }
    }
    if(action==='resume'){
      s.cart=pos.emptyCart()
      pos.resume(s,d.id)
      result={...s.cart,items:s.cart.items.map(({id,quantity})=>({id,quantity}))}
    }else if(action==='deleteHeld')s.held=s.held.filter(x=>x.id!==d.id)
    s.cart=previous
  }else if(action==='sale'){
    ensure(ops.current(s)&&Array.isArray(d.items)&&d.items.length&&d.items.length<=200)
    const previousCart=s.cart
    cart(s,d)
    const sale=pos.checkout(s,d.method,d.received,saleId)
    sale.till=actor.till
    s.cart=previousCart
    detail=' '+sale.id
    result={...sale,items:sale.items.map(({unitCost,...rest})=>rest)}
  }else if(action==='refund'){
    ensure(manage&&ops.current(s),403)
    result=pos.refund(s,d.id,d.quantities)
    detail=' '+d.id+' '+result.id
  }else if(action==='catalog'){
    ensure(manage,403)
    ops.importProducts(s,d.products)
  }else{
    ensure(['openShift','closeShift','cashMove'].includes(action)||manage,403)
    const id=ops.command(s,action,d)
    detail=' '+id
    if(action==='closeShift')result=ops.drawer(s,active)
    else result={id}
  }
  return {result,detail}
}
module.exports={apply,cart,amend,settings,projection,report}
