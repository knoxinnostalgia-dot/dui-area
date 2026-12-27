'use strict'
// Confidential OAuth authorization-code exchange helper. No listener; no fixture login.
// Caller must enforce HTTPS, exact origin, cookie and route checks, and pass verified
// access token to the existing hosted gateway on the server side only.
const {randomBytes,createHash,timingSafeEqual}=require('node:crypto')
const {jwtVerify,createLocalJWKSet}=require('jose')
const {config,exactAudience}=require('./gateway.cjs')
const check=(ok)=>{if(!ok)throw Error('Sign-in declined')}
const token=()=>randomBytes(32).toString('base64url')
const equal=(x,y)=>typeof x==='string'&&typeof y==='string'&&Buffer.byteLength(x)===Buffer.byteLength(y)&&timingSafeEqual(Buffer.from(x),Buffer.from(y))
const validId=x=>typeof x==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x)
function oauth(settings,{exchange=fetch,clock=Date.now,allowAuth0Userinfo=false}={}){
  const {origin,issuer,audience,clientId}=config(settings)
  check(typeof settings.clientSecret==='string'&&settings.clientSecret.length>=24)
  const base=new URL(issuer)
  check(base.pathname==='/'&&!base.port)
  const authorize=new URL('/authorize',base),endpoint=new URL('/oauth/token',base)
  const callback=origin+'/auth/callback',keys=createLocalJWKSet(settings.jwks)
  const pending=new Map()
  function begin({store,till,invitation,sku}){
    check(validId(store)&&typeof till==='string'&&/^[A-Za-z0-9._-]{1,48}$/.test(till))
    check(sku===undefined||typeof sku==='string'&&sku.length<=200)
    check(invitation===undefined||typeof invitation==='string'&&/^[a-f0-9]{64}$/.test(invitation))
    const now=clock()
    for(const [k,v] of pending)if(v.until<=now)pending.delete(k)
    check(pending.size<64)
    const state=token(),binding=token(),verifier=token(),nonce=token()
    pending.set(state,{binding,verifier,nonce,store,till,invitation,sku,until:now+300000})
    const url=new URL(authorize)
    url.search=new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:callback,audience,
      scope:'openid dui:session',prompt:'login',state,nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'})
    return {location:url.href,cookie:'__Host-dui-oauth='+binding+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=300'}
  }
  async function finish({state,binding,code}){
    const row=pending.get(state)
    check(row&&row.until>clock()&&equal(binding,row.binding))
    pending.delete(state) // one attempt; no replay even on token endpoint failure
    check(typeof code==='string'&&code.length>0&&code.length<=4096)
    const answer=await exchange(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({
        grant_type:'authorization_code',client_id:clientId,client_secret:settings.clientSecret,code,
        code_verifier:row.verifier,redirect_uri:callback})})
    check(answer.ok)
    const body=await answer.json()
    check(body.token_type?.toLowerCase()==='bearer'&&typeof body.access_token==='string'&&body.access_token.length<12000&&
      typeof body.id_token==='string'&&body.id_token.length<12000&&!body.refresh_token)
    const {payload:id}=await jwtVerify(body.id_token,keys,{algorithms:['ES256','RS256'],issuer,audience:clientId,
      requiredClaims:['iat','exp','sub','nonce'],maxTokenAge:300})
    check(id.aud===clientId&&equal(id.nonce,row.nonce)&&(!id.azp||id.azp===clientId))
    // Same exact contract as gateway. Do not substitute the ID token.
    const {payload:a,protectedHeader:h}=await jwtVerify(body.access_token,keys,{algorithms:['ES256','RS256'],issuer,audience,typ:'at+jwt',
      requiredClaims:['iat','exp','sub','jti','client_id','scope'],maxTokenAge:300})
    check(typeof h.kid==='string'&&h.kid.length&&exactAudience(a.aud,audience,issuer,allowAuth0Userinfo)&&a.client_id===clientId&&a.sub===id.sub&&a.exp>a.iat&&a.exp-a.iat<=300&&
      [a.sub,a.jti].every(x=>typeof x==='string'&&x.trim()&&x.length<=255)&&typeof a.scope==='string'&&a.scope.split(' ').includes('dui:session'))
    return {jwt:body.access_token,store:row.store,till:row.till,invitation:row.invitation,sku:row.sku}
  }
  return {begin,finish}
}
module.exports={oauth}
