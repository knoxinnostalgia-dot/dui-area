'use strict'
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http')
const {settings,verify,listener}=require('./staging-probe.cjs')
const env={DUI_STAGING_PROBE_ONLY:'synthetic',DUI_STAGING_DB_HOST:'ep-example.ap-southeast-1.aws.neon.tech',
  DUI_STAGING_DB_NAME:'dui_staging_test',DUI_STAGING_DB_USER:'dui_staging_probe',
  DUI_STAGING_DB_PASSWORD:'a'.repeat(32)}
test('preflight rejects production, non-Neon, privileged or missing opt-in settings',()=>{
  const s=settings(env);assert.equal(s.bind,'127.0.0.1');assert.equal(s.db.ssl.rejectUnauthorized,true)
  for(const change of [{DUI_STAGING_PROBE_ONLY:''},{DUI_STAGING_DB_NAME:'neondb'},
    {DUI_STAGING_DB_USER:'postgres'},{DUI_STAGING_DB_HOST:'example.org'},
    {DUI_STAGING_DB_HOST:'ep-example-pooler.neon.tech'},{DUI_STAGING_RENDER:'1'}])
    assert.throws(()=>settings({...env,...change}))
})
test('preflight requires authenticated TLS and denies elevated, member or retail-access login',async()=>{
  const base={db:'dui_staging_test',actor:'dui_staging_probe',elevated:false,member:false,
    dbcreate:false,schemacreate:false,duiaccess:false}
  function fixture(change={},authorized=true){
    const sql=[]
    const c={connection:{stream:{encrypted:true,authorized}},async query(q){sql.push(q);return {rows:[{...base,...change}]}},release(){sql.push('release')}}
    return {pool:{connect:async()=>c},sql}
  }
  const good=fixture();await verify(good.pool,base.db);assert.deepEqual(good.sql.slice(0,1),['BEGIN READ ONLY'])
  assert.equal(good.sql.at(-2),'COMMIT')
  for(const f of [fixture({},false),...['elevated','member','dbcreate','schemacreate','duiaccess'].map(k=>fixture({[k]:true})),fixture({db:'production'})]){
    await assert.rejects(()=>verify(f.pool,base.db));assert.equal(f.sql.at(-1),'release')
  }
})
test('probe serves only static health, never retail/API or credentials',async t=>{
  const server=listener('stage.example')
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  async function req(path,host='stage.example',method='GET'){
    return new Promise((resolve,reject)=>{const r=http.request({host:'127.0.0.1',port:server.address().port,path,method,headers:{host}},
      res=>{let body='';res.on('data',x=>body+=x);res.on('end',()=>resolve([res.statusCode,JSON.parse(body)]))});r.on('error',reject);r.end()})
  }
  assert.deepEqual(await req('/healthz'),[200,{stagingProbe:'ready',businessApi:'disabled'}])
  for(const [path,host,method] of [['/'],['/api'],['/healthz','other.example'],['/healthz','stage.example','POST'],['/healthz?x=1']])
    assert.equal((await req(path,host,method))[0],404)
})
