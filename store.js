/* Persistence-independent register logic. All checkout arithmetic is in hundredths of a kyat. */
const POS = (() => {
  const key = 'field-form-pos-v1', demoKey = 'dui-demo-v2'
  const cents = n => Math.round((Number(n) + Number.EPSILON) * 100)
  const uid = () => crypto.randomUUID()
  const now = () => new Date().toISOString()
  const emptyCart = () => ({items:[], customer:'', note:'', discount:0, unit:'%'})
  const base = () => ({products:[], sales:[], stockMovements:[], held:[], cart:emptyCart(),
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
  function read(raw,demo) {
    if(raw===null) return fresh(demo)
    const data = JSON.parse(raw)
    if(!Array.isArray(data.products)||!Array.isArray(data.sales)) throw Error('Invalid store data')
    const defaults=base()
    const settings={...defaults.settings,...data.settings}
    if(data.settings?.manualRate===undefined && data.settings?.fallbackRate) settings.manualRate=data.settings.fallbackRate
    const s = {...defaults,...data,settings}
    if(![s.stockMovements,s.held,s.cart?.items].every(Array.isArray)) throw Error('Invalid store data')
    return s
  }
  function lines(s,cart=s.cart) {
    return cart.items.map(item=>({...s.products.find(p=>p.id===item.id),...item}))
  }
  function totals(s,cart=s.cart) {
    const subtotal=lines(s,cart).reduce((n,p)=>n+cents(p.price)*p.quantity,0)
    if(!Number.isSafeInteger(subtotal)||subtotal<0) throw Error('Invalid order total')
    const discount = Math.min(subtotal,cart.unit==='%' ? Math.round(subtotal*cents(cart.discount)/10000) : cents(cart.discount))
    const taxRate=Number(s.settings.taxRate)
    const tax=Math.round((subtotal-discount)*cents(taxRate)/10000)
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
  const rate = s=>Number(s.settings.manualRate||s.settings.liveRate)||null
  function checkout(s,method,received) {
    if(!s.cart.items.length) throw Error('Your order is empty')
    const items=lines(s).map(p=>{
      if(!Number.isInteger(p.quantity)||p.quantity<1||p.archived||!(p.quantity<=p.stock)) throw Error('Not enough stock')
      return {id:p.id,sku:p.sku,name:p.name,variant:p.variant,quantity:p.quantity,price:p.price}
    })
    const summary=totals(s)
    const paid = method==='Cash' ? cents(received) : cents(summary.total)
    if(!Number.isSafeInteger(paid)||paid<cents(summary.total)) throw Error('Insufficient payment')
    const sale={id:'DUI-'+String(s.sales.length+1).padStart(4,'0'),createdAt:now(),store:s.settings.name,
      staff:s.settings.staff,customer:s.cart.customer||'Walk-in customer',note:s.cart.note,paymentMethod:method,
      received:paid/100,change:(paid-cents(summary.total))/100,items,...summary,exchangeRate:rate(s)}
    for(const item of items) s.products.find(p=>p.id===item.id).stock-=item.quantity
    s.sales.push(sale)
    s.cart=emptyCart()
    return sale
  }
  function refund(s,id) {
    const sale=s.sales.find(a=>a.id===id)
    if(!sale||sale.refundedAt) throw Error('Order already refunded')
    sale.refundedAt=now()
    for(const item of sale.items) {
      const p=s.products.find(p=>p.id===item.id)
      if(!p||item.scanOnly) continue
      p.stock+=item.quantity
      s.stockMovements.unshift({id:uid(),productId:p.id,productName:p.name,quantity:item.quantity,note:'Refund '+id,createdAt:sale.refundedAt})
    }
  }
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
  return {key,demoKey,uid,now,read,lines,adjust,totals,checkout,refund,hold,resume,rate,cents,emptyCart}
})()
if(typeof module!=='undefined') module.exports=POS
