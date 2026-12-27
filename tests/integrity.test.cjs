const test=require('node:test')
const assert=require('node:assert/strict')
const pos=require('../store.js')
const demo=()=>pos.read(null,true)
const backup=state=>JSON.stringify({format:'dui-backup-1',demo:true,state})
test('round-trip demo backup with held order, refunded sale and optional costs',()=>{
  const s=demo()
  s.products[0].unitCost=1.03
  pos.hold(s)
  pos.adjust(s,'demo-0',1)
  pos.refund(s,pos.checkout(s,'Cash',30000).id)
  assert.deepEqual(pos.restore(backup(s),true),s)
  assert.throws(()=>pos.restore(backup(s),false))
})
test('import requires unique records, simple lines, valid amounts and consistent totals',()=>{
  const original=demo()
  pos.checkout(original,'Card')
  for(const mutate of [
    s=>s.products.push(s.products[0]),
    s=>s.products[1].sku=s.products[0].sku.toLowerCase(),
    s=>s.settings.liveRate=-1,
    s=>s.sales[0].total++,
    s=>s.sales[0].items[0].quantity=0.5,
    s=>s.sales[0].items[0].unitCost=-1,
    s=>s.sales[0].tax++,
    s=>s.sales[0].createdAt='unknown',
    s=>s.cart.items.push({id:'demo-0',quantity:1,price:4}),
    s=>s.settings.constructor='invalid'
  ]){
    const s=structuredClone(original)
    mutate(s)
    assert.throws(()=>pos.restore(backup(s),true))
  }
})
test('checkout rejects invalid arithmetic before changing stock or sales',()=>{
  for(const mutate of [
    s=>s.cart.items.push(s.cart.items[0]),
    s=>s.settings.taxRate=101,
    s=>s.products[0].unitCost=Infinity,
    s=>s.products[0].price=-10,
    s=>s.cart.discount=-5,
    s=>s.cart.items[0].quantity=1.5
  ]){
    const s=demo()
    mutate(s)
    assert.throws(()=>pos.checkout(s,'Card'))
    assert.equal(s.products[0].stock,24)
    assert.equal(s.sales.length,0)
  }
  assert.throws(()=>pos.checkout(demo(),'Cash',100000.001))
})
test('plain and HTTPS labels resolve by SKU in the destination catalog',()=>{
  const s=demo(), p=s.products[0]
  const url=pos.qrPayload({...p,id:'other'},'https://shop.example/pos/')
  assert.equal(pos.scanProduct(s.products,url),p)
  assert.equal(pos.scanProduct(s.products,p.sku),p)
  assert.equal(pos.scanProduct(s.products,'https://shop.example/?add=demo-0'),undefined)
  for(const address of ['http://shop.example','https://shop.example/?q=x','https://user@shop.example/','https://shop.example/#part']){
    assert.throws(()=>pos.qrPayload(p,address))
  }
})
