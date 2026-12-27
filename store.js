/* Persistence-independent register logic. All checkout arithmetic is in hundredths of a kyat. */
const POS = (() => {
  const ops=typeof module==='undefined'?Operations:require('./operations.js')
  const key = 'field-form-pos-v1', demoKey = 'dui-demo-v2'
  const cents = n => Math.round((Number(n) + Number.EPSILON) * 100)
  const uid = () => crypto.randomUUID()
  const now = () => new Date().toISOString()
  const emptyCart = () => ({items:[], customer:'', note:'', discount:0, unit:'%'})
  const base = () => ({shifts:[],expenses:[],suppliers:[],purchases:[],products:[], sales:[], stockMovements:[], held:[], cart:emptyCart(),
    settings:{name:'My store',staff:'Owner',taxRate:0,manualRate:null,liveRate:null,liveUpdatedAt:null,qrBaseUrl:''}})
  const sample = [
    ['Heavyweight Tee','Tops',25000,24,'Washed black'],
    ['Canvas Tote','Bags',18500,12,'Natural'],
    ['Classic Cap','Accessories',15000,17,'Forest green'],
    ['Retro Sneakers','Footwear',65000,3,'Ivory'],
    ['Straight Jeans','Bottoms',48000,15,'Mid blue'],
    ['Oxford Shirt','Tops',35000,16,'Sky blue'],
    ['Crossbody Bag','Bags',22000,5,'Rust'],
    ['Retro Sunglasses','Accessories',28000,21,'Tortoiseshell'],
    ['Striped Tee','Tops',23000,18,'Cream'],
    ['Chino Shorts','Bottoms',32000,10,'Sand'],
    ['Daypack','Bags',42000,9,'Navy'],
    ['Crew Socks','Accessories',6000,36,'Ivory'],
    ['Everyday Hoodie','Tops',52000,8,'Heather grey'],
    ['Suede Derby','Footwear',78000,4,'Tan'],
    ['Ribbed Beanie','Accessories',14000,12,'Orange'],
    ['Classic Watch','Accessories',85000,8,'Black']
  ]
  function fresh(demo) {
    const s = base()
    if (demo) {
      Object.assign(s.settings,{name:'Demo store',staff:'Demo Cashier',taxRate:8})
      s.products = sample.map(([name,category,price,stock,variant],i)=>({
        id:'demo-'+i,sku:'DUI-'+String(i+1).padStart(3,'0'),name,category,price,stock,variant,photo:i
      }))
      s.cart.items=[{id:'demo-0',quantity:2},{id:'demo-2',quantity:1},{id:'demo-1',quantity:1}]
    }
    return s
  }
  const validMoney=n=>Number.isFinite(n)&&n>=0&&Number.isSafeInteger(cents(n))&&cents(n)/100===n
  const validRate=n=>n==null||Number.isFinite(n)&&n>0&&n<=1e12
  const unique=(rows,key='id')=>new Set(rows.map(row=>row[key])).size===rows.length
  function parse(raw){
    return JSON.parse(raw,(key,value)=>{
      if(['__proto__','prototype','constructor'].includes(key))throw Error('Invalid store data')
      return value
    })
  }
  function validateProduct(p){
    if(!validMoney(p.price)||(p.unitCost!=null&&!validMoney(p.unitCost))||
      !Number.isSafeInteger(p.stock)||p.stock<0)throw Error('Invalid product amounts')
  }
  function validateSettings(settings){
    if(!validMoney(settings.taxRate)||settings.taxRate>100||
      !validRate(settings.manualRate)||!validRate(settings.liveRate))throw Error('Invalid tax or exchange rate')
  }
  function restore(raw,demo){
    const data=parse(raw)
    const check=ok=>{if(!ok)throw Error('Invalid backup')}
    const text=v=>typeof v==='string'&&v.trim().length>0
    const date=v=>text(v)&&Number.isFinite(Date.parse(v))
    check(data.format==='dui-backup-1'&&data.demo===demo&&data.state?.settings)
    const s=read(JSON.stringify(data.state),demo)
    validateSettings(s.settings)
    check(text(s.settings.name)&&text(s.settings.staff))
    if(s.settings.qrBaseUrl)qrPayload({sku:'check',id:'check'},s.settings.qrBaseUrl)
    const skus=new Set()
    for(const p of s.products){
      validateProduct(p)
      check(text(p.id)&&text(p.sku)&&text(p.name)&&text(p.category))
      const sku=p.sku.trim().toLowerCase()
      check(!skus.has(sku))
      skus.add(sku)
    }
    check(unique(s.products)&&unique(s.sales)&&unique(s.held))
    check(s.stockMovements.every(m=>Number.isSafeInteger(m.quantity)&&date(m.createdAt)))
    for(const c of [s.cart,...s.held]){
      check(Array.isArray(c.items)&&c.items.every(i=>Object.keys(i).every(k=>k==='id'||k==='quantity')))
      totals(s,c)
    }
    check(s.held.every(h=>text(h.id)))
    for(const o of s.sales){
      check(text(o.id)&&date(o.createdAt)&&(o.refundedAt==null||date(o.refundedAt)))
      check(Array.isArray(o.items)&&o.items.length&&[o.total,o.tax,o.subtotal,o.discount??0,o.taxRate].every(validMoney))
      check(o.taxRate<=100&&o.items.every(i=>text(i.id)&&Number.isSafeInteger(i.quantity)&&i.quantity>0&&
        validMoney(i.price)&&(i.unitCost==null||validMoney(i.unitCost)&&Number.isSafeInteger(cents(i.unitCost)*i.quantity))))
      const subtotal=o.items.reduce((sum,i)=>sum+cents(i.price)*i.quantity,0)
      const net=subtotal-cents(o.discount??0)
      check(subtotal===cents(o.subtotal)&&net>=0&&net+cents(o.tax)===cents(o.total))
      check(cents(o.tax)===percent(net,o.taxRate))
      if(o.received!=null)check(validMoney(o.received)&&validMoney(o.change)&&cents(o.received)-cents(o.total)===cents(o.change))
    }
    return ops.validate(s)
  }
  // Integer half-up rounding without an unsafe intermediate multiplication.
  const percent=(amount,rate)=>Number((BigInt(amount)*BigInt(cents(rate))+5000n)/10000n)
  function read(raw,demo) {
    if(raw===null) return fresh(demo)
    const data = parse(raw)
    if(!Array.isArray(data.products)||!Array.isArray(data.sales)) throw Error('Invalid store data')
    const defaults=base()
    const settings={...defaults.settings,...data.settings}
    if(data.settings?.manualRate===undefined && data.settings?.fallbackRate) settings.manualRate=data.settings.fallbackRate
    const s = {...defaults,...data,settings}
    if(![s.stockMovements,s.held,s.cart?.items].every(Array.isArray)) throw Error('Invalid store data')
    return s
  }
  function lines(s,cart=s.cart) {
    const products=new Map(s.products.map(p=>[p.id,p]))
    return cart.items.map(({id,quantity})=>({...products.get(id),id,quantity}))
  }
  function totals(s,cart=s.cart) {
    validateSettings(s.settings)
    if(!unique(cart.items)||!validMoney(cart.discount)||!['%','Ks'].includes(cart.unit)||
      cart.unit==='%'&&cart.discount>100)throw Error('Invalid order')
    const rows=lines(s,cart)
    for(const p of rows){
      validateProduct(p)
      if(!Number.isSafeInteger(p.quantity)||p.quantity<1||
        (p.unitCost!=null&&!Number.isSafeInteger(cents(p.unitCost)*p.quantity)))throw Error('Invalid quantity or cost')
    }
    const subtotal=rows.reduce((n,p)=>n+cents(p.price)*p.quantity,0)
    if(!Number.isSafeInteger(subtotal)||subtotal<0) throw Error('Invalid order total')
    const discount = Math.min(subtotal,cart.unit==='%' ? percent(subtotal,cart.discount) : cents(cart.discount))
    const taxRate=Number(s.settings.taxRate)
    const tax=percent(subtotal-discount,taxRate)
    const total=subtotal-discount+tax
    if(!Number.isSafeInteger(total)||total<0||discount<0) throw Error('Invalid order total')
    return {subtotal:subtotal/100,discount:discount/100,tax:tax/100,taxRate,total:total/100}
  }
  function adjust(s,id,by) {
    const product=s.products.find(p=>p.id===id && !p.archived)
    const row=s.cart.items.find(i=>i.id===id), quantity=(row?.quantity||0)+by
    if(!product||quantity>product.stock && by>0) throw Error('Not enough stock')
    if(quantity<=0) s.cart.items=s.cart.items.filter(i=>i.id!==id)
    else if(row) row.quantity=quantity
    else s.cart.items.push({id,quantity})
    if(!s.cart.items.length) s.cart.discount=0
    if(s.cart.unit==='Ks') s.cart.discount=totals(s).discount
  }
  // Portable SKU labels never depend on the address of a preview or login service.
  function qrPayload(item,baseUrl='') {
    const sku=String(item.sku||'').trim()
    if(!sku) throw Error('A SKU is required for QR labels.')
    if(!baseUrl) return sku
    if(typeof baseUrl!=='string'||baseUrl.length>600||!/^https?:\/\//i.test(baseUrl))throw Error('Enter a valid public POS address.')
    const url=new URL(baseUrl)
    if(!['https:','http:'].includes(url.protocol)) throw Error('Enter a valid public POS address.')
    const host=url.hostname.toLowerCase().replace(/\.$/,'')
    if(host.endsWith('.localhost')||host.startsWith('127.')||host.endsWith('.oaiusercontent.com')||host==='localhost'||host==='127.0.0.1'||host==='[::1]'||host==='chatgpt.com'||host.endsWith('.chatgpt.com')||host==='openai.com'||host.endsWith('.openai.com')) return sku
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)
      throw Error('Use a public HTTPS address without credentials, query or fragment.')
    url.searchParams.set('add',item.id);url.searchParams.set('sku',sku)
    return url.href
  }
  function scanProduct(products,value){
    const input=value.trim()
    if(!input||input.length>2048)return
    const lookup=sku=>products.find(p=>!p.archived&&p.sku.toLowerCase()===sku.toLowerCase())
    if(!/^https?:\/\//i.test(input))return lookup(input)
    let url
    try{url=new URL(input)}catch{return}
    if(url.username||url.password||url.searchParams.getAll('sku').length!==1)return
    const sku=url.searchParams.get('sku')
    if(sku)return lookup(sku)
  }
  const rate = s=>Number(s.settings.manualRate||s.settings.liveRate)||null
  function checkout(s,method,received,saleId) {
    if(!s.cart.items.length) throw Error('Your order is empty')
    if(!['Cash','Card','Mobile wallet','Other'].includes(method))throw Error('Invalid payment method')
    if(method==='Cash'&&(!String(received??'').trim()||!validMoney(Number(received))))throw Error('Invalid payment')
    const items=lines(s).map(p=>{
      if(!Number.isInteger(p.quantity)||p.quantity<1||p.archived||!(p.quantity<=p.stock)) throw Error('Not enough stock')
      return {id:p.id,sku:p.sku,name:p.name,variant:p.variant,quantity:p.quantity,price:p.price,
        unitCost:Number.isFinite(p.unitCost)&&p.unitCost>=0?p.unitCost:null}
    })
    const summary=totals(s)
    const paid = method==='Cash' ? cents(received) : cents(summary.total)
    if(!Number.isSafeInteger(paid)||paid<cents(summary.total)) throw Error('Insufficient payment')
    const sale={id:saleId??'DUI-'+String(s.sales.length+1).padStart(4,'0'),createdAt:now(),store:s.settings.name,
      staff:s.settings.staff,customer:s.cart.customer||'Walk-in customer',note:s.cart.note,paymentMethod:method,
      received:paid/100,change:(paid-cents(summary.total))/100,items,...summary,exchangeRate:rate(s)}
    if(s.sales.some(o=>o.id===sale.id))throw Error('Duplicate sale number')
    sale.shiftId=ops.current(s)?.id??null
    for(const item of items)ops.move(s,s.products.find(p=>p.id===item.id),-item.quantity,'Sale '+sale.id)
    s.sales.push(sale)
    s.cart=emptyCart()
    return sale
  }
  const refund=ops.refund
  function hold(s) {
    if(!s.cart.items.length) throw Error('Your order is empty')
    s.held.unshift({...s.cart,id:uid(),createdAt:now()})
    s.cart=emptyCart()
  }
  function resume(s,id) {
    const cart=s.held.find(c=>c.id===id)
    if(!cart) throw Error('Order not found')
    if(lines(s,cart).some(p=>p.archived||!(p.stock>=p.quantity))) throw Error('Not enough stock')
    if(s.cart.items.length) hold(s)
    s.cart={items:cart.items,note:cart.note,customer:cart.customer,discount:cart.discount,unit:cart.unit}
    s.held=s.held.filter(c=>c.id!==id)
  }
  return {key,demoKey,uid,now,read,lines,adjust,totals,checkout,refund,hold,resume,rate,cents,emptyCart,qrPayload,restore,validateProduct,scanProduct}
})()
if(typeof module!=='undefined') module.exports=POS
