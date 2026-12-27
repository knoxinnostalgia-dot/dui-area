const test=require('node:test'),assert=require('node:assert/strict')
const pos=require('../store'),op=require('../operations'),ins=require('../insights')
const demo=()=>pos.read(null,true)
const report=s=>ins.summarize(s,ins.bounds('All time'))
const restore=s=>pos.restore(JSON.stringify({format:'dui-backup-1',demo:true,state:s}),true)
test('split returns conserve every cent across lines and reject repeats',()=>{
  const s=demo()
  s.products[0].price=3.37;s.products[1].price=1.11
  s.cart.items=[{id:'demo-0',quantity:3},{id:'demo-1',quantity:4}]
  s.cart.discount=13.25
  const sale=pos.checkout(s,'Card')
  const first=pos.refund(s,sale.id,[1,2])
  assert.deepEqual(op.remaining(sale),[2,2])
  assert.equal(s.products[0].stock,22)
  assert.throws(()=>pos.refund(s,sale.id,[3,0]))
  const second=pos.refund(s,sale.id,[1,0]),last=pos.refund(s,sale.id)
  for(const key of ['subtotal','tax','discount','total'])assert.equal([first,second,last].reduce((n,r)=>n+pos.cents(r[key]),0),pos.cents(sale[key]))
  assert.equal(s.products[0].stock,24)
  assert.equal(report(restore(s)).revenue,0)
  assert.throws(()=>pos.refund(s,sale.id))
  first.total++
  assert.throws(()=>restore(s))
})
test('cash movements, expense, card payment and later shift refund are independent',()=>{
  const s=demo()
  s.products.forEach(p=>p.unitCost=1000)
  op.command(s,'openShift',{amount:50})
  assert.throws(()=>op.command(s,'openShift',{amount:0}))
  const sale=pos.checkout(s,'Cash',100000)
  pos.adjust(s,'demo-0',1);pos.checkout(s,'Card')
  op.command(s,'cashMove',{amount:100,direction:'Out',note:'Deposit'})
  op.command(s,'expense',{amount:500,category:'Rent',note:'Shop'})
  assert.equal(op.drawer(s).expected,90130)
  op.command(s,'closeShift',{amount:90125})
  op.command(s,'openShift',{amount:50000})
  pos.refund(s,sale.id,[1,0,0])
  assert.equal(op.drawer(s).expected,23000)
  assert.equal(op.drawer(s,s.shifts[1]).discrepancy,-5)
  const r=report(restore(s))
  assert.equal(r.cogs,4000);assert.equal(r.expenses,500);assert.equal(r.net,79000)
  assert.equal(r.returnedUnits,1)
  assert.equal(r.movement,-4)
})
test('purchase receipts cannot exceed outstanding quantity or alter past costs',()=>{
  const s=demo(),product=s.products[0]
  const id=op.command(s,'supplier',{name:'Local supplier'})
  const sale=pos.checkout(s,'Card')
  const po=op.command(s,'purchase',{supplierId:id,productId:product.id,quantity:3,cost:11.11})
  op.command(s,'receivePO',{id:po,quantity:2})
  assert.equal(product.stock,24);assert.equal(product.unitCost,11.11)
  assert.equal(sale.items[0].unitCost,null);assert.equal(report(s).net,null)
  assert.throws(()=>op.command(s,'receivePO',{id:po,quantity:2}))
  assert.equal(op.outstanding(restore(s).purchases[0]),1)
})
test('catalog imports validate the whole batch before mutation',()=>{
  const s=demo(),p={sku:'T',name:'Tea',category:'Food',stock:6,reorder:7,price:20}
  assert.throws(()=>op.importProducts(s,[p,p]))
  assert.equal(s.products.length,16)
  op.importProducts(s,[p])
  assert.equal(op.low(s.products.at(-1)),true)
  assert.equal(ins.trend(s).at(-1).movement,6)
})
test('partial refund dates and prior full-return records',()=>{
  const s=demo(),o=pos.checkout(s,'Card')
  o.createdAt='2024-01-01T10:00:00'
  pos.refund(s,o.id,[1,0,0]).createdAt='2024-02-01T12:00:00'
  const r=ins.summarize(s,ins.bounds('Today',new Date(2024,1,1)))
  assert.equal(r.revenue,-25000)
  assert.equal(r.refunds,27000)
  delete o.refunds;o.refundedAt='2024-02-01T12:00:00'
  assert.equal(report(s).revenue,0)
  assert.throws(()=>pos.refund(s,o.id))
})

test('expense coverage and shift/trend prompts are explicit',()=>{
  const s=demo()
  s.products.forEach(p=>p.unitCost=1)
  pos.checkout(s,'Cash',100000)
  assert.equal(report(s).net,null)
  assert.deepEqual(ins.query('Estimated operating profit this month').metrics,['net'])
  assert.deepEqual(ins.query('Shift summary today').metrics,['shifts'])
  assert.equal(ins.query('Inventory trend').trend,'movement')
  assert.equal(ins.query('Sales trend').trend,'revenue')
})
test('split penny rounding matches every final refund for different discounts',()=>{
  for(const discount of [0,1.25,50,99.99,100]){
    const s=demo()
    s.cart.discount=discount
    s.products[0].price=.03;s.products[1].price=.01;s.products[2].price=.02
    const sale=pos.checkout(s,'Card')
    for(const q of [[1,0,0],[0,1,0],[1,0,0],[0,0,1]]){
      assert.ok(pos.refund(s,sale.id,q).total>=0)
    }
    assert.equal(sale.refunds.reduce((sum,r)=>sum+pos.cents(r.total),0),pos.cents(sale.total))
  }
})
