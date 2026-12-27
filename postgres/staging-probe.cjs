'use strict'
// Staging connection preflight ONLY; no business API, no fixtures, no migrations.
const http=require('node:http')
const tls=require('node:tls')
const {databaseOptions}=require('./gateway.cjs')
const {Pool}=require('pg')
function check(valid){if(!valid)throw Error('Staging preflight declined')}
function settings(e){
  check(e.DUI_STAGING_PROBE_ONLY==='synthetic')
  const host=e.DUI_STAGING_DB_HOST||''
  const database=e.DUI_STAGING_DB_NAME||''
  const user=e.DUI_STAGING_DB_USER||''
  check(/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.neon\.tech$/.test(host))
  check(!host.includes('-pooler.'))
  check(/^dui_staging_[a-z0-9_]{1,35}$/.test(database))
  check(user==='dui_staging_probe')
  check(typeof e.DUI_STAGING_DB_PASSWORD==='string'&&e.DUI_STAGING_DB_PASSWORD.length>=20)
  const ca=e.DUI_STAGING_DB_CA||tls.getCACertificates('default').join('\n')
  const db=databaseOptions({host,database,user,password:e.DUI_STAGING_DB_PASSWORD,ca})
  db.max=1
  const render=e.DUI_STAGING_RENDER==='1'
  const publicHost=e.RENDER_EXTERNAL_HOSTNAME||''
  if(render)check(e.RENDER==='true'&&/^[a-z0-9-]+\.onrender\.com$/.test(publicHost))
  const port=render?Number(e.PORT):8794
  check(Number.isInteger(port)&&port>1024&&port<=65535)
  return {db,port,bind:render?'0.0.0.0':'127.0.0.1',publicHost:render?publicHost:'127.0.0.1:'+port}
}
async function verify(pool,expectedDb){
  const c=await pool.connect()
  try{
    check(c.connection?.stream?.encrypted===true&&c.connection.stream.authorized===true)
    await c.query('BEGIN READ ONLY')
    const {rows:[r]}=await c.query(`SELECT current_database() AS db, current_user AS actor,
      p.rolsuper OR p.rolcreaterole OR p.rolcreatedb OR p.rolbypassrls OR p.rolreplication OR p.rolinherit AS elevated,
      EXISTS(SELECT 1 FROM pg_auth_members WHERE member=p.oid) AS member,
      has_database_privilege(current_user,current_database(),'CREATE') AS dbcreate,
      has_schema_privilege(current_user,'public','CREATE') AS schemacreate,
      COALESCE(has_schema_privilege(current_user,to_regnamespace('dui'),'USAGE'),false) AS duiaccess
      FROM pg_roles p WHERE p.rolname=current_user`)
    check(r&&r.db===expectedDb&&r.actor==='dui_staging_probe'&&!r.elevated&&!r.member&&!r.dbcreate&&!r.schemacreate&&!r.duiaccess)
    await c.query('COMMIT')
  }catch(e){try{await c.query('ROLLBACK')}catch{}throw e}
  finally{c.release(true)}
}
function listener(host){
  return http.createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('X-Robots-Tag','noindex, nofollow')
    res.setHeader('Content-Type','application/json')
    if(req.method!=='GET'||!['/healthz','/ingress-check'].includes(req.url)||req.headers.host!==host){
      res.statusCode=404;res.end('{"message":"Not found"}');return
    }
    // No DB query triggered by this endpoint, no connection metadata.
    if(req.url==='/ingress-check'){
      const h=req.headers
      const ready=h['x-forwarded-proto']==='https'&&!h.forwarded&&(!h['x-forwarded-host']||h['x-forwarded-host']===h.host)&&!h['x-forwarded-user']
      return res.end(JSON.stringify({transportAccepted:ready,businessApi:'disabled'}))
    }
    res.end('{"stagingProbe":"ready","businessApi":"disabled"}')
  })
}
async function main(){
  const s=settings(process.env),pool=new Pool(s.db)
  try{await verify(pool,s.db.database)}finally{await pool.end()}
  const server=listener(s.publicHost)
  server.listen(s.port,s.bind,()=>console.log('Staging probe ready; retail API disabled'))
}
module.exports={settings,verify,listener}
if(require.main===module)main().catch(()=>{console.error('Staging probe failed; verify configuration and least-privilege login. Retail API is disabled.');process.exitCode=1})
