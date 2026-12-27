'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),{randomUUID:id}=require('node:crypto')
const {service,postgres}=require('./service.cjs')
const ddl=['001.sql','002.sql'].map(file=>fs.readFileSync(path.join(__dirname,file),'utf8')).join('\n')
test('PostgreSQL shop boundary, retries, guarded stock, returns, revocation and RLS',async t=>{
  let db,transaction
  if(process.env.DUI_TEST_NATIVE==='1'){
    // Only the dedicated ephemeral CI service. Never read a connection URL.
    const {Pool}=require('pg')
    db=new Pool({host:'127.0.0.1',port:55439,user:'postgres',database:'dui_disposable',password:process.env.DUI_TEST_PASSWORD,ssl:false})
    t.after(()=>db.end())
    const {rows}=await db.query("SELECT current_database() AS name,to_regnamespace('dui') AS existing")
    assert.deepEqual(rows,[{name:'dui_disposable',existing:null}])
    await db.query(ddl)
    transaction=postgres(db)
  }else{
    const {PGlite}=require('@electric-sql/pglite')
    db=new PGlite()
    t.after(()=>db.close())
    await db.exec(ddl)
    transaction=work=>db.transaction(work)
  }
  const A=id(),B=id(),product=id(),credential=id(),staff=id()
  const verified=async token=>token===credential?'lead':token===staff?'desk':null
  const api=service(transaction,verified)
  const q=async(sql,...p)=>(await db.query(sql,p)).rows
  for(const shop of [A,B]){
    await q("INSERT INTO dui.shops(shop,name,enabled,tax_bps) VALUES($1,'Demo',true,500)",shop)
    await q("INSERT INTO dui.members(shop,subject,access,enabled) VALUES($1,'lead','owner',true),($1,'desk','cashier',true)",shop)
    await q("INSERT INTO dui.products VALUES($1,$2,'Tea','Tea',10000,4000,2,true)",shop,product)
    await q("INSERT INTO dui.shifts(shop,id,till,subject,opening) VALUES($1,$2,'Main','desk',0)",shop,id())
  }
  await transaction(async c=>{
    await c.query('SET LOCAL ROLE dui_runtime')
    assert.equal((await c.query('SELECT * FROM dui.products')).rows.length,0)
    await c.query("SELECT set_config('dui.shop',$1,true)",[A])
    assert.equal((await c.query('SELECT * FROM dui.products')).rows.length,1)
    assert.equal((await c.query('UPDATE dui.products SET stock=0 WHERE shop=$1 RETURNING id',[B])).rows.length,0)
  })
  await assert.rejects(api.signIn(A,id(),'Main'),{status:401})
  const owner=await api.signIn(A,credential,'Main'),cash=await api.signIn(A,staff,'Main'),other=await api.signIn(B,credential,'Main')
  const catalog={action:'catalog'}
  await assert.rejects(api.execute(B,owner,catalog),{status:401})
  assert.equal('unitCost' in (await api.execute(A,cash,catalog)).products[0],false)
  const pay={action:'sale',items:[{id:product,quantity:2,price:1}],method:'Cash',received:200,discount:10,revision:0,requestId:id()}
  // Fail after changing stock but before committing the receipt.
  await q("ALTER TABLE dui.requests ADD CONSTRAINT drill CHECK (revision<0)")
  await assert.rejects(api.execute(A,cash,pay),{code:'23514'})
  assert.equal((await api.execute(A,cash,catalog)).products[0].stock,2)
  assert.equal((await q('SELECT * FROM dui.events')).length,0)
  await q('ALTER TABLE dui.requests DROP CONSTRAINT drill')
  const results=await Promise.allSettled([pay,{...pay,requestId:id()}].map(d=>api.execute(A,cash,d)))
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1,results.map(x=>x.reason?.stack).join(' '))
  const first=results.findIndex(x=>x.status==='fulfilled')
  const receipt=results[first].value
  assert.equal(results[1-first].reason.status,409)
  assert.equal((await api.execute(B,other,catalog)).products[0].stock,2)
  assert.equal((await api.execute(A,cash,catalog)).products[0].stock,0)
  assert.equal(Number((await q('SELECT total FROM dui.events'))[0].total),18900)
  const retry={...pay,requestId:(await q('SELECT request_id FROM dui.requests'))[0].request_id}
  assert.deepEqual(await api.execute(A,cash,retry),receipt)
  await assert.rejects(api.execute(A,cash,{...retry,discount:0}),{status:409})
  const ret={action:'refund',id:receipt.id,quantities:[1],revision:1,requestId:id()}
  await assert.rejects(api.execute(B,other,{...ret,revision:0}))
  await assert.rejects(api.execute(A,cash,ret),{status:403})
  const result=await api.execute(A,owner,ret)
  assert.deepEqual(await api.execute(A,owner,ret),result)
  assert.equal(Number((await q("SELECT total FROM dui.events WHERE kind='refund'"))[0].total),9450)
  await assert.rejects(api.execute(A,owner,{...ret,quantities:[2],requestId:id(),revision:2}))
  assert.equal((await api.execute(A,owner,catalog)).products[0].stock,1)
  assert.equal((await q('SELECT * FROM dui.audit WHERE event_id IS NOT NULL')).length,2)
  const second=await api.signIn(A,credential,'Back')
  let rev=2
  const send=async(token,action,data={})=>{
    const request={action,revision:rev,requestId:id(),...data}
    const reply=await api.execute(A,token,request)
    assert.deepEqual(await api.execute(A,token,request),reply)
    rev=reply.revision
    return reply.result
  }
  const workspace=async token=>(await api.execute(A,token,{action:'workspace'})).data
  await assert.rejects(api.execute(A,cash,{action:'expense',revision:rev,requestId:id()}),{status:403})
  await send(second,'openShift',{amount:300})
  await send(second,'cashMove',{amount:25,direction:'Out',note:'Bank'})
  await send(cash,'hold',{items:[{id:product,quantity:1}],customer:'Lee',note:'Test',discount:10})
  const held=(await workspace(cash)).held[0]
  assert.equal((await send(cash,'resume',{id:held.id,items:[]})).note,'Test')
  await send(owner,'supplier',{name:'Demo',contact:'Test desk'})
  const supplier=(await workspace(owner)).suppliers[0]
  await send(owner,'purchase',{supplierId:supplier.id,productId:product,cost:75,quantity:3})
  const po=(await workspace(owner)).purchases[0]
  await send(owner,'receivePO',{id:po.id,quantity:2})
  await send(owner,'expense',{category:'Rent',amount:10,note:'Synthetic'})
  await send(owner,'settings',{name:'Test',timeZone:'Asia/Yangon',taxRate:10})
  const view=await workspace(owner)
  assert.equal(view.products[0].unitCost,75)
  assert.equal(view.sales[0].items[0].unitCost,40)
  assert.equal(view.sales[0].taxRate,5)
  assert.equal(view.purchases[0].receipts[0].quantity,2)
  assert.equal(view.stockMovements.length,3)
  const report=await api.execute(A,owner,{action:'report',period:'All time'})
  assert.equal(report.revenue,90)
  assert.equal(report.profit,50)
  assert.equal(report.net,40)
  const projected=await workspace(cash)
  assert.equal(projected.sales.length,0)
  assert.equal(projected.expenses.length,0)
  assert.equal(projected.shifts.length,1)
  assert.equal(projected.products[0].unitCost,undefined)
  assert.equal((await send(cash,'closeShift',{amount:94.5})).discrepancy,0)
  assert.equal((await send(second,'closeShift',{amount:275})).expected,275)
  await assert.rejects(workspace(other),{status:401})
  assert.equal((await api.execute(B,other,{action:'workspace'})).data.products[0].stock,2)
  const {rehearse}=require('./rehearse.cjs')
  const preview=await rehearse(transaction,B,'lead')
  assert.equal(preview.added,16)
  await assert.rejects(rehearse(transaction,B,'lead','wrong'))
  assert.equal((await rehearse(transaction,B,'lead',preview.fingerprint)).rolledBack,true)
  assert.equal((await api.execute(B,other,catalog)).products.length,1)
  await q("UPDATE dui.members SET generation=generation+1 WHERE shop=$1 AND subject='desk'",A)
  await assert.rejects(api.execute(A,cash,catalog),{status:401})
  await service(transaction,verified).execute(A,owner,{action:'logout'})
  await assert.rejects(api.execute(A,owner,catalog),{status:401})
  await q('UPDATE dui.limits SET hits=180,starts=date_trunc(\'minute\',now()) WHERE shop=$1',B)
  await assert.rejects(api.execute(B,other,catalog),{status:429})
})
