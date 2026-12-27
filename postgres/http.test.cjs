'use strict'
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID:id}=require('node:crypto')
const {local}=require('./local.cjs'),{makeServer}=require('../server.cjs')
test('loopback PostgreSQL workspace enforces sign-in, roles, suspension and rotation',async t=>{
  const app=await local(),server=makeServer(app)
  const password=id(),other=id()
  t.after(async()=>{server.close();await app.close()})
  await app.initialize('North','lead',password)
  await app.initialize('South','lead',other)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin='http://127.0.0.1:'+server.address().port
  const post=async(session,action,values={},source=origin)=>{
    const {cookie='',...identity}=session
    const response=await fetch(origin+'/api',{method:'POST',headers:{cookie,origin:source,'content-type':'application/json'},
      body:JSON.stringify({...identity,action,...values})})
    return {code:response.status,body:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]}
  }
  async function enter(store,login,pass){
    const r=await post({},'login',{store,login,password:pass,till:'East'})
    assert.equal(r.code,200)
    return {...r.body,cookie:r.cookie}
  }
  const owner=await enter('North','lead',password)
  assert.equal((await post(owner,'workspace',{},'null')).code,403)
  assert.equal((await post(owner,'workspace',{store:'South'})).code,403)
  assert.equal((await post(owner,'workspace',{sessionTag:'old'})).code,401)
  assert.equal((await post(owner,'addUser',{revision:0,role:'cashier',login:'desk',password})).code,200)
  const desk=await enter('North','desk',password)
  assert.equal((await post(desk,'backup')).code,403)
  assert.equal((await post(desk,'report',{period:'Today'})).code,403)
  assert.equal((await post(desk,'addUser',{revision:0,role:'manager',login:'another',password})).code,403)
  const view=(await post(desk,'workspace')).body
  assert.equal(view.role,'cashier')
  assert.deepEqual(view.users,[])
  assert.equal((await post(owner,'removeUser',{revision:0,login:'desk'})).code,200)
  assert.equal((await post(desk,'workspace')).code,401)
  const south=await enter('South','lead',other)
  const current=await enter('North','lead',password)
  const next=id()
  assert.equal((await post(current,'password',{current:password,password:next})).code,200)
  assert.equal((await post(current,'workspace')).code,401)
  const latest=await enter('North','lead',next)
  await app.suspend('North')
  assert.equal((await post(latest,'workspace')).code,403)
  assert.equal((await post(south,'workspace')).code,200)
  await app.suspend('North',false)
  assert.equal((await post(latest,'workspace')).code,401)
})
