'use strict'
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http')
const {config,listener}=require('./ingress-only.cjs')
test('ingress-only configuration requires Render, explicit mode, host and no secrets',()=>{
 const e={DUI_INGRESS_ONLY:'synthetic',RENDER:'true',RENDER_EXTERNAL_HOSTNAME:'dui-stage.onrender.com',PORT:'10000'}
 assert.deepEqual(config(e),{host:e.RENDER_EXTERNAL_HOSTNAME,port:10000})
 for(const extra of [{DUI_INGRESS_ONLY:''},{RENDER:'false'},{PORT:'0'},{RENDER_EXTERNAL_HOSTNAME:'somewhere.invalid'},
   {DATABASE_URL:'not-a-credential'},{DUI_STAGING_DB_HOST:'example'},{DUI_RUNTIME_PASSWORD:'not-a-credential'},
   {DUI_STAGING_SHOPS:'mock'},{DUI_RENDER_EDGE_REVIEWED:'approved-staging-only'}])
   assert.throws(()=>config({...e,...extra}))
})
test('only health and ingress are served, no data or website; spoofed content/headers rejected',async t=>{
 const host='dui-stage.onrender.com',server=listener(host)
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close())
 async function req(path,headers={},method='GET',body){
  return new Promise((resolve,reject)=>{const q=http.request({host:'127.0.0.1',port:server.address().port,path,method,headers:{host,...headers}},r=>{
   let b='';r.on('data',s=>b+=s);r.on('end',()=>resolve([r.statusCode,JSON.parse(b)]))});q.on('error',reject);q.end(body)})
 }
 assert.deepEqual(await req('/healthz'),[200,{ingressOnly:'ready',database:'disabled',businessApi:'disabled'}])
 assert.equal((await req('/ingress-check',{'x-forwarded-proto':'https'}))[0],200)
 for(const headers of [{},{'x-forwarded-proto':'http'},{'x-forwarded-proto':'https,http'},{'x-forwarded-proto':'https',forwarded:'for=bad'},
  {'x-forwarded-proto':'https','x-forwarded-host':'evil.invalid'},{'x-forwarded-proto':'https','x-forwarded-user':'admin'}])
  assert.deepEqual(await req('/ingress-check',headers),[403,{transportAccepted:false,database:'disabled',businessApi:'disabled'}])
 for(const route of ['/','/api','/auth/start','/postgres/local.cjs','/ingress-check?x=1','/healthz/','/favicon.ico'])
  assert.equal((await req(route))[0],404)
 assert.equal((await req('/healthz',{host:'wrong.invalid'}))[0],404)
 assert.equal((await req('/healthz',{},'POST'))[0],404)
 assert.equal((await req('/healthz',{'content-length':'1'},'GET','x'))[0],404)
})
