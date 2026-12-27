'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {createService}=require('../server.cjs'),{randomUUID}=require('node:crypto')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
test('restart preserves session expiry, revocation and account-scoped limits',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dui-test-'))
  const file=path.join(dir,'test.sqlite'),password=randomUUID(),now=Date.now()
  let service=createService(file)
  t.after(()=>{service.close();fs.unlinkSync(file);fs.rmdirSync(dir)})
  service.initialize('A','lead',password)
  const actor=service.login({store:'A',login:'lead',password})
  const key=randomUUID()
  service.sessions.set(key,{actor,until:now+1000,expiry:now+2000})
  service.sessions.limit(['A','lead'],1,now)
  service.close()
  service=createService(file)
  assert.equal(service.sessions.get(key,now).actor.login,'lead')
  assert.throws(()=>service.sessions.limit(['A','lead'],1,now),{status:429})
  service.sessions.limit(['B','lead'],1,now)
  assert.equal(service.sessions.get(key,now+2001),null)
  service.sessions.delete(key)
  assert.equal(service.sessions.get(key,now),null)
})
test('cashier projections strip unrecognized nested fields',()=>{
  const state=require('../store').read(null,false)
  const actor={login:'desk',till:'Front',role:'cashier'}
  state.held=[{operator:'desk',till:'Front',items:[{id:'T',quantity:1,unitCost:123}],privateData:true}]
  state.shifts=[{staff:'desk',till:'Front',opening:0,moves:[],privateData:true}]
  const result=JSON.stringify(require('../commands.cjs').projection(state,actor))
  assert.doesNotMatch(result,/unitCost|privateData/)
})
