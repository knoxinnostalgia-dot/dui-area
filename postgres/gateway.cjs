'use strict'
// API boundary only. No listener, forwarded-header trust or development sign-in fallback.
const {jwtVerify,createLocalJWKSet}=require('jose')
const {service}=require('./service.cjs')
const {identity,requireValue:check,digest}=require('./control.cjs')
function config({origin,issuer,audience,clientId,jwks}){
  for(const value of [origin,issuer]){
    const url=new URL(value)
    check(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash)
  }
  check(new URL(origin).origin===origin)
  check([audience,clientId].every(v=>typeof v==='string'&&v.trim()===v&&v.length>0))
  check(Array.isArray(jwks?.keys)&&jwks.keys.length>0&&jwks.keys.every(k=>
    typeof k?.kid==='string'&&k.kid.trim()&&(!k.use||k.use==='sig')&&
    !['d','k','p','q','dp','dq','qi','oth'].some(name=>name in k)&&
    ((k.kty==='EC'&&k.crv==='P-256'&&k.x&&k.y)||(k.kty==='RSA'&&k.n&&k.e))))
  check(new Set(jwks.keys.map(k=>k.kid)).size===jwks.keys.length)
  return {origin,issuer,audience,clientId,keys:createLocalJWKSet(jwks)}
}
function databaseOptions({host,database,user,password,ca}){
  check([host,database,user,password,ca].every(v=>typeof v==='string'&&v.trim()))
  check(/^[a-z0-9.-]+$/i.test(host)&&!['postgres','dui_operator','dui_identity','dui_runtime'].includes(user))
  return {host,database,user,password,port:5432,ssl:{ca,servername:host,rejectUnauthorized:true,minVersion:'TLSv1.2'},
    connectionTimeoutMillis:5000,statement_timeout:10000,idle_in_transaction_session_timeout:15000,max:8}
}
function exactAudience(value,expected,issuer,allowAuth0Userinfo=false){
  if(value===expected)return true
  if(!allowAuth0Userinfo)return false
  const userinfo=new URL('/userinfo',issuer).href
  return Array.isArray(value)&&value.length===2&&new Set(value).size===2&&value.includes(expected)&&value.includes(userinfo)&&expected!==userinfo
}
function createApi(settings,runtime,enrollment,{allowAuth0Userinfo=false}={}){
  const {origin,issuer,audience,clientId,keys}=config(settings)
  const accept=identity(enrollment)
  return service(runtime,async({jwt,invitation},shop)=>{
    let p
    try{
      const {payload,protectedHeader}=await jwtVerify(jwt,keys,{algorithms:['ES256','RS256'],issuer,audience,typ:'at+jwt',
        requiredClaims:['exp','iat','sub','jti','client_id','scope'],maxTokenAge:300})
      check(typeof protectedHeader.kid==='string'&&protectedHeader.kid.length,401)
      p=payload
    }catch{check(false,401)}
    check(p.client_id===clientId&&p.exp>p.iat&&p.exp-p.iat<=300&&exactAudience(p.aud,audience,issuer,allowAuth0Userinfo)&&
      [p.sub,p.jti].every(v=>typeof v==='string'&&v.trim()&&v.length<=255)&&
      typeof p.scope==='string'&&p.scope.split(' ').includes('dui:session'),401)
    return accept(shop,p,invitation)
  })
}
const tag=secret=>digest('dui-session:'+secret)
const directTls=req=>req.socket.encrypted&&['TLSv1.2','TLSv1.3'].includes(req.socket.getProtocol())
function handler(settings,runtime,enrollment){
  return apiHandler(settings,createApi(settings,runtime,enrollment),directTls)
}
// Only the reviewed staging composition may supply a distinct transport guard.
function apiHandler(settings,api,transport){
  const {origin}=config(settings)
  const buckets=new Map()
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Type','application/json')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Strict-Transport-Security','max-age=31536000')
    const cookie=value=>res.setHeader('Set-Cookie','__Host-dui='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+(value?28800:0))
    try{
      const h=req.headers
      check(transport(req)&&
        h.host===new URL(origin).host&&h.origin===origin&&req.url==='/api'&&req.method==='POST'&&h['content-type']==='application/json',403)
      const now=Math.floor(Date.now()/60000),ip=req.socket.remoteAddress
      for(const [k,b] of buckets)if(b.minute!==now)buckets.delete(k)
      const b=buckets.get(ip)||{minute:now,hits:0,login:0}
      buckets.set(ip,b)
      check(++b.hits<=600,429)
      const d=await require('../http-input.cjs').readCommand(req)
      check(typeof d?.store==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(d.store))
      const [,shop,secret]=(h.cookie||'').match(/(?:^|; *)__Host-dui=([a-f0-9-]{36})\.([a-f0-9]{64})(?:;|$)/)||[]
      let result
      if(d.action==='login'){
        check(++b.login<=30,429)
        const jwt=h.authorization?.match(/^Bearer ([^ ]+)$/)?.[1]
        check(jwt&&jwt.length<12000,401)
        if(secret){
          try{await api.execute(shop,secret,{action:'logout'})}
          catch(e){if(![401,403].includes(e.status))throw e}
          cookie('')
        }
        const next=await api.signIn(d.store,{jwt,invitation:d.invitation},d.till)
        cookie(d.store+'.'+next)
        result={store:d.store,sessionTag:tag(next)}
      }else{
        check(secret&&shop===d.store&&d.sessionTag===tag(secret),401)
        result=await api.execute(shop,secret,d)
        if(d.action==='workspace')result.sessionTag=tag(secret)
        if(d.action==='logout')cookie('')
      }
      res.end(JSON.stringify(result))
    }catch(e){
      res.statusCode=e.status||((e instanceof SyntaxError||/^2[23]/.test(e.code||''))?400:503)
      res.end('{"message":"Request declined"}')
    }
  }
}
module.exports={handler,databaseOptions,config,createApi,apiHandler,tag,directTls,exactAudience}
