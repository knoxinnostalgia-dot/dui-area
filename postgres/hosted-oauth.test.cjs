'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {generateKeyPair,exportJWK,SignJWT}=require('jose'),{randomUUID}=require('node:crypto')
const {oauth}=require('./hosted-oauth.cjs')
test('PKCE nonce, confidential exchange, exact issuer and one-use browser-bound flow',async()=>{
  const {privateKey,publicKey}=await generateKeyPair('ES256'),issuer='https://identity.invalid/',clientId='staging-client',audience='https://dui.invalid/api'
  const settings={origin:'https://dui.invalid',issuer,clientId,audience,clientSecret:'x'.repeat(32),jwks:{keys:[{...await exportJWK(publicKey),kid:'test'}]}}
  let nonce,challenge,mode='good',calls=0,now=Date.now()
  const jwt=(claims,aud,typ)=>new SignJWT(claims).setProtectedHeader({alg:'ES256',kid:'test',typ}).setIssuer(issuer)
    .setAudience(aud).setSubject('synthetic-staff').setIssuedAt().setExpirationTime('2m').setJti(randomUUID()).sign(privateKey)
  const flow=oauth(settings,{clock:()=>now,exchange:async(url,req)=>{
    calls++;assert.equal(url.href,'https://identity.invalid/oauth/token');assert.equal(req.redirect,'error')
    assert.equal(require('node:crypto').createHash('sha256').update(req.body.get('code_verifier')).digest('base64url'),challenge)
    assert.equal(req.body.get('client_secret'),settings.clientSecret)
    return {ok:true,json:async()=>({token_type:'Bearer',access_token:await jwt({client_id:clientId,scope:'dui:session'},mode==='aud-array'?[audience,'other']:audience,'at+jwt'),
      id_token:await jwt({nonce:mode==='wrong-nonce'?'wrong':nonce},clientId,'JWT')})}
  }})
  const store=randomUUID()
  function begin(){
    const r=flow.begin({store,till:'Main'}),url=new URL(r.location)
    nonce=url.searchParams.get('nonce');challenge=url.searchParams.get('code_challenge')
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.match(r.cookie,/Secure; HttpOnly; SameSite=Lax/)
    assert.ok(!r.location.includes(settings.clientSecret))
    return {state:url.searchParams.get('state'),binding:r.cookie.match(/^__Host-dui-oauth=([^;]+)/)[1],code:'synthetic'}
  }
  const valid=begin();await assert.rejects(()=>flow.finish({...valid,binding:'attacker'}));assert.equal(calls,0)
  const out=await flow.finish(valid);assert.equal(out.store,store);assert.equal(out.till,'Main');assert.ok(out.jwt);assert.equal(calls,1)
  await assert.rejects(()=>flow.finish(valid));assert.equal(calls,1)
  for(mode of ['wrong-nonce','aud-array'])await assert.rejects(()=>flow.finish(begin()))
  mode='good';const stale=begin();now+=300001;await assert.rejects(()=>flow.finish(stale))
})

test('exact stage Auth0 audience pair only; production still single-audience',()=>{
  const {exactAudience}=require('./gateway.cjs'),issuer='https://tenant.invalid/',api='https://dui.invalid/api',userinfo=issuer+'userinfo'
  assert.ok(exactAudience(api,api,issuer));assert.ok(!exactAudience([api,userinfo],api,issuer));assert.ok(exactAudience([api,userinfo],api,issuer,true));assert.ok(exactAudience([userinfo,api],api,issuer,true))
  for(const aud of [[api],[api,api],[api,'https://other.invalid/userinfo'],[api,userinfo,'extra'],[userinfo],null])assert.equal(exactAudience(aud,api,issuer,true),false)
})
