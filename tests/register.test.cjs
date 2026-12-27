const test = require('node:test')
const assert = require('node:assert/strict')
const pos = require('../store.js')
const sample = () => pos.read(null,true)

test('demo basket and real store are separate',()=>{
  const s=sample(), real=pos.read(null,false)
  assert.equal(s.products.length,16)
  assert.equal(real.products.length,0)
  assert.equal(real.cart.items.length,0)
  assert.equal(real.settings.taxRate,0)
  assert.notEqual(pos.key,pos.demoKey)
  assert.deepEqual(pos.totals(s),{subtotal:83500,discount:0,tax:6680,total:90180,taxRate:8})
})
test('a legacy catalog and its sales and rate remain available',()=>{
  const before={products:[{id:'a',name:'Tea',sku:'T',stock:2,price:105}],sales:[{id:'FF-1'}],settings:{fallbackRate:468,taxRate:7}}
  const s=pos.read(JSON.stringify(before),false)
  assert.deepEqual(s.products,before.products)
  assert.deepEqual(s.sales,before.sales)
  assert.equal(pos.rate(s),468)
  assert.equal(s.settings.taxRate,7)
  assert.throws(()=>pos.read('broken',false))
})
test('percentage discount is applied before tax, then exact change is returned',()=>{
  const s=sample()
  s.cart.discount=10
  assert.deepEqual(pos.totals(s),{subtotal:83500,discount:8350,tax:6012,total:81162,taxRate:8})
  assert.equal(pos.checkout(s,'Cash',100000).change,18838)
})
test('rounds fractional kyat at line and tax boundaries',()=>{
  const s=sample()
  s.cart=pos.emptyCart()
  s.products[0].price=10.29
  pos.adjust(s,'demo-0',3)
  s.cart.unit='Ks'
  s.cart.discount=2.75
  assert.deepEqual(pos.totals(s),{subtotal:30.87,discount:2.75,taxRate:8,tax:2.25,total:30.37})
  assert.equal(pos.checkout(s,'Cash',30.5).change,.13)
})
test('insufficient payment and oversell fail before writing a sale',()=>{
  const s=sample()
  assert.throws(()=>pos.checkout(s,'Cash',90179.99),/Insufficient/)
  assert.throws(()=>pos.adjust(s,'demo-3',4),/stock/)
  s.products[1].stock=0
  assert.throws(()=>pos.checkout(s,'Cash',100000),/stock/)
  assert.equal(s.products[0].stock,24)
  assert.equal(s.sales.length,0)
})
test('sale survives reload, snapshot prices are stable, refund restores stock once',()=>{
  let s=sample()
  const sale=pos.checkout(s,'Cash',100000)
  assert.equal(sale.change,9820)
  assert.equal(s.products[0].stock,22)
  assert.equal(s.cart.items.length,0)
  assert.throws(()=>pos.checkout(s,'Cash',100000))
  s=pos.read(JSON.stringify(s),true)
  s.products[0].price=90000
  assert.equal(s.sales[0].items[0].price,25000)
  pos.refund(s,sale.id)
  assert.equal(s.products[0].stock,24)
  assert.throws(()=>pos.refund(s,sale.id))
  assert.equal(s.products[0].stock,24)
})
test('held tickets stay separate and validate stock on resume',()=>{
  const s=sample()
  s.cart.note='Gift'
  pos.hold(s)
  pos.adjust(s,'demo-5',1)
  const id=s.held[0].id
  s.products[0].stock=1
  assert.throws(()=>pos.resume(s,id))
  s.products[0].stock=2
  pos.resume(s,id)
  assert.equal(s.cart.note,'Gift')
  assert.equal(s.held[0].items[0].id,'demo-5')
  assert.equal(pos.checkout(s,'Card').received,90180)
})
test('flat discounts never exceed the subtotal after removing an item',()=>{
  const s=sample()
  s.cart.discount=80000
  s.cart.unit='Ks'
  pos.adjust(s,'demo-0',-2)
  assert.equal(s.cart.discount,33500)
  assert.equal(pos.totals(s).total,0)
})
test('QR encoding supports store addresses and percent-encoded SKU values',()=>{
  const ctx={window:{}}
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require('node:path').join(__dirname,'../assets/qr.js'),'utf8'),ctx)
  const qr=new ctx.window.QRCode(0,0)
  qr.addData('https://example.com/?add=demo-4&sku='+encodeURIComponent('ဖိနပ်'))
  qr.make()
  assert.ok(qr.getModuleCount()>=21)
  assert.ok(qr.isDark(0,0))
})


test('portable labels contain a plain SKU and ignore ChatGPT preview addresses',()=>{
  const p={id:'product-1',sku:'SKU-001'}
  assert.equal(pos.qrPayload(p),'SKU-001')
  assert.equal(pos.qrPayload(p,'https://chatgpt.com/c/abc'),'SKU-001')
  assert.equal(pos.qrPayload(p,'http://localhost:8765/'),'SKU-001')
  const link=new URL(pos.qrPayload(p,'https://store.example/pos/'))
  assert.equal(link.origin,'https://store.example')
  assert.equal(link.searchParams.get('sku'),'SKU-001')
  assert.equal(link.searchParams.get('add'),'product-1')
})
