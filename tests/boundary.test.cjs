'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {readCommand}=require('../http-input.cjs')
const {config}=require('../postgres/gateway.cjs')
function input(data,headers={}){
  return {headers,async *[Symbol.asyncIterator](){yield Buffer.from(data)}}
}
test('API transport requires a command object, finite values and bounded request sizes',async()=>{
  for(const data of ['[]','{}','null','{','{"action":"sale","amount":1e400}']){
    await assert.rejects(readCommand(input(data)),{status:400})
  }
  await assert.rejects(readCommand(input('{}',{'content-length':String(16*1024*1024+1)})),{status:413})
  await assert.rejects(readCommand(input(JSON.stringify({action:'login',note:'a'.repeat(131072)}))),{status:413})
  await assert.rejects(readCommand(input('{}',{'content-encoding':'gzip'})),{status:415})
  const record={action:'product',name:"O'Brien & Sons",price:15.25}
  assert.deepEqual(await readCommand(input(JSON.stringify(record))),record)
})
test('issuer configuration rejects ambiguous key IDs and non-signing keys',()=>{
  const k={kid:'primary',kty:'EC',crv:'P-256',x:'fixture',y:'fixture'}
  for(const keys of [[k,k],[{...k,use:'enc'}],[{...k,d:'fixture'}],[]]){
    assert.throws(()=>config({origin:'https://pos.invalid',issuer:'https://issuer.invalid',clientId:'register',audience:'dui',jwks:{keys}}))
  }
})
