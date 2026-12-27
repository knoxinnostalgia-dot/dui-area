const test=require('node:test')
const assert=require('node:assert/strict')
const pos=require('../store.js')
const {bounds,summarize,query}=require('../insights.js')
const now=new Date(2024,2,4,12)
const today=bounds('Today',now)
function basket(){
  const s=pos.read(null,true)
  s.cart.items=[{id:'demo-0',quantity:2}]
  s.products[0].price=10.25
  s.products[0].unitCost=3.15
  s.cart.discount=10
  return s
}
test('price after discount, exclusive of tax, less snapshot cost',()=>{
  const s=basket(), sale=pos.checkout(s,'Cash',25)
  sale.createdAt=now.toISOString()
  s.products[0].unitCost=99
  const r=summarize(pos.read(JSON.stringify(s),true),today)
  assert.equal(sale.total,19.93)
  assert.equal(r.revenue,18.45)
  assert.equal(r.profit,12.15)
  assert.equal(r.orders,1)
  assert.equal(r.units,2)
  assert.equal(r.best[0].count,2)
  assert.equal(summarize(pos.read(null,false),today).orders,0)
})
test('refund reverses revenue and historical cost only on refund date',()=>{
  const s=basket(), sale=pos.checkout(s,'Card')
  sale.createdAt=new Date(2024,1,29,23,59).toISOString()
  pos.refund(s,sale.id)
  sale.refundedAt=now.toISOString()
  assert.equal(summarize(s,bounds('Last month',now)).profit,12.15)
  const r=summarize(s,today)
  assert.equal(r.refunds,19.93)
  assert.equal(r.returns,1)
  assert.equal(r.orders,0)
  assert.equal(r.profit,-12.15)
  assert.equal(r.revenue,-18.45)
  assert.equal(summarize(s,bounds('Last 7 days',now)).profit,0)
})
test('legacy, mixed and blank costs are incomplete, explicit zero is valid',()=>{
  const s=basket()
  s.products[0].unitCost=0
  const sale=pos.checkout(s,'Card')
  sale.createdAt=now.toISOString()
  assert.equal(summarize(s,today).profit,18.45)
  delete sale.items[0].unitCost
  s.products[0].unitCost=10
  assert.equal(summarize(s,today).profit,null)
  sale.items.push({...sale.items[0],unitCost:1})
  assert.equal(summarize(s,today).profit,null)
  sale.items[0].unitCost=null
  assert.equal(summarize(s,today).profit,null)
  sale.refundedAt=new Date(2024,2,5).toISOString()
  assert.equal(summarize(s,bounds('Today',new Date(2024,2,5))).profit,null)
})
test('local midnight included, next midnight excluded',()=>{
  const s=basket(), sale=pos.checkout(s,'Card')
  for(const [offset,n] of [[-1,0],[0,1],[+today[1]-today[0]-1,1],[+today[1]-today[0],0]]){
    sale.createdAt=new Date(+today[0]+offset).toISOString()
    assert.equal(summarize(s,today).orders,n)
  }
})
test('Monday weeks, leap month, rolling and previous windows',()=>{
  const d=(month,day)=>new Date(2024,month-1,day)
  assert.deepEqual(bounds('This week',now),[d(3,4),d(3,5)])
  assert.deepEqual(bounds('Last week',now),[d(2,26),d(3,4)])
  assert.deepEqual(bounds('Last month',now),[d(2,1),d(3,1)])
  assert.deepEqual(bounds('Last 7 days',now),[d(2,27),d(3,5)])
  assert.deepEqual(bounds('Last 7 days',now,true),[d(2,20),d(2,27)])
  assert.deepEqual(bounds('Last 30 days',now),[d(2,4),d(3,5)])
  assert.deepEqual(bounds('Last month',d(1,1)),[d(0,1),d(1,1)])
})
test('compound questions, comparisons, unsupported scope and inventory',()=>{
  const q=query('What are the profit, and how much does it sell in one week or one month?')
  assert.deepEqual(q.selected,['Last 7 days','Last 30 days'])
  assert.deepEqual(q.metrics,['revenue','profit'])
  assert.equal(query('compare revenue this week vs last week').compare,true)
  assert.deepEqual(query('net profit').metrics,['net'])
  assert.deepEqual(query('orders, units and refunds').metrics,['orders','units','refunds'])
  assert.ok(query('best sellers last 30 days').metrics.includes('best'))
  assert.equal(query('low stock').stock,true)
  assert.deepEqual(query('What were my sales this month compared with last month?').selected,['This month','Last month'])
  assert.deepEqual(query('How much did we sell in the past week?').selected,['Last 7 days'])
  assert.deepEqual(query('What is the top-selling product?').metrics,['best'])
  assert.equal(query('What is out of stock?').empty,true)
  for(const q of ['weather','sales next year','cash sales','sales of shoes','sales for shoes','profit margin','orders last 90 days'])assert.equal(query(q),null)
})
test('QR payload keeps encoded SKUs and excludes preview or loopback hosts',()=>{
  const p={id:'x',sku:'A&B + 1'}
  for(const host of ['foo.openai.com','preview.chatgpt.com','x.oaiusercontent.com','127.0.0.2','[::1]','localhost.']){
    assert.equal(pos.qrPayload(p,'https://'+host+'/'),p.sku)
  }
  assert.equal(new URL(pos.qrPayload(p,'https://shop.example/')).searchParams.get('sku'),p.sku)
})
