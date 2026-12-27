'use strict'
// Synthetic-only reviewed application composition. No fixture server or production credentials.
// Existing gateway direct-TLS entitlement remains the default; Render opt-in requires explicit review.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),tls=require('node:tls')
const {Pool}=require('pg')
const {postgres}=require('./service.cjs')
const {createApi,apiHandler,tag,config,databaseOptions,directTls}=require('./gateway.cjs')
const {oauth}=require('./hosted-oauth.cjs')
const {readCommand}=require('../http-input.cjs')
const {randomBytes}=require('node:crypto')
const root=path.resolve(__dirname,'..')
const fail=(ok,status=403)=>{if(!ok)throw Object.assign(Error('Request declined'),{status})}
const cookie=(name,value,ttl,lax=false)=>name+'='+value+'; Path=/; Secure; HttpOnly; SameSite='+(lax?'Lax':'Strict')+'; Max-Age='+ttl
const getCookie=(h,name)=>(h.cookie||'').match(new RegExp('(?:^|; *)'+name+'=([^;]+)(?:;|$)'))?.[1]
const files=['style.css','terminal.css','stage-terminal.js','app.js','dui-i18n.js','store.js','operations.js','insights.js','privacy.html','terms.html','assets/catalog.webp','assets/dui.svg','assets/icons.js','assets/qr.js','assets/inter.woff2','assets/myanmar.woff2']
const types={html:'text/html',js:'text/javascript',css:'text/css',woff2:'font/woff2',webp:'image/webp',svg:'image/svg+xml'}
function shell(){
  const entry=fs.readFileSync(path.join(root,'terminal.html'),'utf8')
    .replace('Use the business ID and login issued by your store owner.','SYNTHETIC STAGING ONLY. Use the shop ID and invitation from your operator. Sign in through the approved identity provider.')
    .replace(/<label>Login[\s\S]*?<\/label>\s*<label>Password[\s\S]*?<\/label>/,'<label>Invitation (first sign-in only)<input type="password" name="invitation" maxlength="64" autocomplete="off"></label>')
  return fs.readFileSync(path.join(root,'index.html'),'utf8')
    .replace('<html lang="en">','<html lang="en" data-server data-access data-hosted-stage>')
    .replace('connect-src https://open.er-api.com',"connect-src 'self'")
    .replace('</head>','<link rel="stylesheet" href="/terminal.css"></head>')
    .replace('<header id="top">','<template id="entry">'+entry+'</template><aside id="connection" role="alert" hidden></aside><header id="top">')
    .replace('<script src="app.js">','<script src="/stage-terminal.js"></script><script src="app.js">')
}
function compose(settings,runtime,enrollment,{transport=directTls,exchange}={}){
  const {origin}=config(settings),host=new URL(origin).host
  const api=createApi(settings,runtime,enrollment,{allowAuth0Userinfo:settings.authProfile==='auth0-rfc9068'}),route=apiHandler(settings,api,transport)
  const auth=oauth(settings,{exchange,allowAuth0Userinfo:settings.authProfile==='auth0-rfc9068'})
  const completed=new Map(),budgets=new Map()
  function rate(req){
    const minute=Math.floor(Date.now()/60000)
    for(const [k,v] of budgets)if(v.minute!==minute)budgets.delete(k)
    const k=req.socket.remoteAddress,b=budgets.get(k)||{minute,hits:0}
    budgets.set(k,b);fail(++b.hits<=30,429)
  }
  function json(res,body){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(body))}
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Robots-Tag','noindex, nofollow')
    res.setHeader('Strict-Transport-Security','max-age=31536000')
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    try{
      fail(transport(req)&&req.headers.host===host)
      const u=new URL(req.url,origin)
      fail(u.origin===origin)
      if(req.url==='/api'){
        // Browser can never pass an access token directly; only callback can sign in.
        fail(!req.headers.authorization)
        const session=getCookie(req.headers,'__Host-dui')
        if(session)fail(settings.allowedShops.includes(session.split('.')[0]))
        return await route(req,res)
      }
      if(req.method==='POST'&&req.url==='/auth/start'){
        rate(req);fail(req.headers.origin===origin&&req.headers['content-type']==='application/json')
        const d=await readCommand(req);fail(d.action==='login'&&settings.allowedShops.includes(d.store))
        const start=auth.begin({store:d.store,till:d.till,invitation:d.invitation||undefined,sku:d.sku||undefined})
        const old=getCookie(req.headers,'__Host-dui')
        if(old){
          const [shop,secret]=old.split('.')
          if(settings.allowedShops.includes(shop)&&/^[a-f0-9]{64}$/.test(secret||'')){
            try{await api.execute(shop,secret,{action:'logout'})}catch(e){if(![401,403].includes(e.status))throw e}
          }
        }
        res.setHeader('Set-Cookie',[cookie('__Host-dui','',0),cookie('__Host-dui-ready','',0),start.cookie])
        return json(res,{location:start.location})
      }
      if(req.method==='GET'&&u.pathname==='/auth/callback'){
        rate(req)
        fail(u.searchParams.getAll('state').length===1&&u.searchParams.getAll('code').length===1)
        res.setHeader('Set-Cookie',cookie('__Host-dui-oauth','',0,true))
        const grant=await auth.finish({state:u.searchParams.get('state'),code:u.searchParams.get('code'),binding:getCookie(req.headers,'__Host-dui-oauth')})
        fail(settings.allowedShops.includes(grant.store),403)
        const secret=await api.signIn(grant.store,{jwt:grant.jwt,invitation:grant.invitation},grant.till)
        const token=randomBytes(32).toString('hex'),now=Date.now()
        for(const [k,v] of completed)if(v.until<=now)completed.delete(k)
        fail(completed.size<64,429)
        completed.set(token,{store:grant.store,sessionTag:tag(secret),sessionCookie:grant.store+'.'+secret,until:now+60000,sku:grant.sku})
        res.setHeader('Set-Cookie',[cookie('__Host-dui-oauth','',0,true),cookie('__Host-dui',grant.store+'.'+secret,28800),cookie('__Host-dui-ready',token,60)])
        res.statusCode=303;res.setHeader('Location','/');return res.end()
      }
      if(req.method==='POST'&&req.url==='/auth/session'){
        fail(req.headers.origin===origin&&req.headers['content-type']==='application/json')
        const body=await readCommand(req);fail(body.action==='resume')
        const ready=getCookie(req.headers,'__Host-dui-ready'),value=completed.get(ready)
        fail(value&&value.until>Date.now()&&getCookie(req.headers,'__Host-dui')===value.sessionCookie,401)
        completed.delete(ready)
        res.setHeader('Set-Cookie',cookie('__Host-dui-ready','',0))
        return json(res,{store:value.store,sessionTag:value.sessionTag,sku:value.sku})
      }
      fail(req.method==='GET',404)
      if(u.pathname==='/'||u.pathname==='/index.html'){
        res.setHeader('Content-Type','text/html; charset=utf-8')
        return res.end(shell())
      }
      const file=u.pathname.slice(1);fail(files.includes(file),404)
      const actual=file==='stage-terminal.js'?path.join(__dirname,file):path.join(root,file)
      res.setHeader('Content-Type',types[file.split('.').pop()])
      res.end(fs.readFileSync(actual))
    }catch(e){res.statusCode=e.status||400;json(res,{message:'Request declined'})}
  }
}
const {renderTransport}=require('./render-ingress.cjs')
function environment(e){
  fail(e.DUI_STAGING_ONLY==='synthetic'&&e.DUI_RENDER_EDGE_REVIEWED==='approved-staging-only'&&e.RENDER==='true')
  const host=e.RENDER_EXTERNAL_HOSTNAME||''
  fail(/^[a-z0-9-]+\.onrender\.com$/.test(host)&&e.DUI_ORIGIN==='https://'+host)
  const allowedShops=(e.DUI_STAGING_SHOPS||'').split(',')
  fail(allowedShops.length<=5&&allowedShops.every(s=>/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)))
  fail(e.DUI_AUTH_PROFILE==='auth0-rfc9068')
  const settings={authProfile:e.DUI_AUTH_PROFILE,origin:e.DUI_ORIGIN,issuer:e.DUI_ISSUER,audience:e.DUI_AUDIENCE,clientId:e.DUI_CLIENT_ID,clientSecret:e.DUI_CLIENT_SECRET,jwks:JSON.parse(e.DUI_JWKS||'{}'),allowedShops}
  config(settings)
  const make=(role)=>{
    const dbhost=e.DUI_STAGING_DB_HOST||'',database=e.DUI_STAGING_DB_NAME||''
    fail(/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.neon\.tech$/.test(dbhost)&&!dbhost.includes('-pooler.')&&/^dui_staging_[a-z0-9_]{1,35}$/.test(database))
    const password=e['DUI_'+role.toUpperCase()+'_PASSWORD'];fail(typeof password==='string'&&password.length>=20)
    return databaseOptions({host:dbhost,database,user:'dui_staging_'+role,password,ca:tls.getCACertificates('default').join('\n')})
  }
  const runtime=make('runtime'),identity=make('identity')
  fail(runtime.password!==identity.password)
  const port=Number(e.PORT);fail(Number.isInteger(port)&&port>1024&&port<65536)
  return {settings,runtime,identity,port}
}
async function verifyRole(pool,role,expectedDatabase){
  const c=await pool.connect()
  try{
    fail(c.connection.stream.encrypted&&c.connection.stream.authorized)
    const {rows:[r]}=await c.query(`SELECT current_user AS "user",current_database() AS db,
      p.rolsuper OR p.rolcreaterole OR p.rolcreatedb OR p.rolbypassrls OR p.rolreplication OR p.rolinherit AS elevated,
      has_database_privilege(current_user,current_database(),'CREATE') AS dbcreate,
      has_schema_privilege(current_user,'public','CREATE') AS publiccreate,
      has_schema_privilege(current_user,'dui','CREATE') AS duicreate,
      ARRAY(SELECT a.rolname FROM pg_auth_members m JOIN pg_roles a ON a.oid=m.roleid WHERE m.member=p.oid) AS members
      FROM pg_roles p WHERE p.rolname=current_user`)
    fail(r.user==='dui_staging_'+role&&r.db===expectedDatabase&&!r.elevated&&!r.dbcreate&&!r.publiccreate&&!r.duicreate&&r.members.length===1&&r.members[0]==='dui_'+role)
    await c.query('BEGIN READ ONLY')
    await c.query('SET LOCAL ROLE dui_'+role)
    // Existing db roles have separate narrowly scoped rights. No operator role in web process.
    await c.query('ROLLBACK')
  }finally{c.release(true)}
}
async function main(){
  const cfg=environment(process.env),a=new Pool({...cfg.runtime,max:2}),b=new Pool({...cfg.identity,max:2})
  try{
    await verifyRole(a,'runtime',cfg.runtime.database);await verifyRole(b,'identity',cfg.identity.database)
    http.createServer(compose(cfg.settings,postgres(a),postgres(b),{transport:renderTransport})).listen(cfg.port,'0.0.0.0',()=>console.log('Synthetic staging only'))
  }catch(e){await Promise.all([a.end(),b.end()]);throw e}
}
module.exports={compose,environment,renderTransport}
if(require.main===module)main().catch(()=>{console.error('Staging configuration declined; no retail listener started.');process.exitCode=1})
