'use strict'
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),https=require('node:https')
const {execFileSync}=require('node:child_process'),{randomUUID:id,createHash}=require('node:crypto')
const {generateKeyPair,exportJWK,SignJWT}=require('jose')
const {PGlite}=require('@electric-sql/pglite')
const {operator}=require('./control.cjs'),{compose,environment,renderTransport}=require('./hosted-stage.cjs')
test('synthetic hosted POS: HTTPS shell, OAuth exchange, QR, session, real retail actions and denial gates',async t=>{
  const db=new PGlite();t.after(()=>db.close())
  await db.exec(['001','002','003'].map(x=>fs.readFileSync(path.join(__dirname,x+'.sql'),'utf8')).join('\n'))
  const transaction=work=>db.transaction(work),issuer='https://issuer.invalid/',clientId='client',audience='https://dui.invalid/api'
  const shop=await operator(transaction,issuer).provision('Synthetic shop','owner')
  const another=await operator(transaction,issuer).provision('Other shop','owner')
  const pem=execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout','-','-out','-'],{encoding:'utf8',stdio:['ignore','pipe','ignore']})
  const key=pem.match(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/)[0],cert=pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)[0]
  const server=https.createServer({key,cert});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close())
  const origin='https://127.0.0.1:'+server.address().port,{privateKey,publicKey}=await generateKeyPair('ES256')
  const settings={authProfile:'auth0-rfc9068',origin,issuer,clientId,audience,clientSecret:'x'.repeat(32),allowedShops:[shop.shop],jwks:{keys:[{...await exportJWK(publicKey),kid:'test'}]}}
  let nonce,challenge
  const mint=(claims,aud,typ)=>new SignJWT(claims).setProtectedHeader({alg:'ES256',kid:'test',typ}).setIssuer(issuer).setAudience(aud).setSubject('owner').setIssuedAt().setExpirationTime('2m').setJti(id()).sign(privateKey)
  server.on('request',compose(settings,transaction,transaction,{exchange:async(url,req)=>{
    assert.equal(createHash('sha256').update(req.body.get('code_verifier')).digest('base64url'),challenge)
    return {ok:true,json:async()=>({token_type:'Bearer',access_token:await mint({client_id:clientId,scope:'dui:session'},[audience,issuer+'userinfo'],'at+jwt'),id_token:await mint({nonce},clientId,'JWT')})}
  }}))
  const cookies=new Map()
  const agent=new https.Agent({ca:cert})
  t.after(()=>agent.destroy())
  function request(route,body,headers={}){
    return new Promise((resolve,reject)=>{
      const h={cookie:[...cookies].map(x=>x.join('=')).join('; '),...(body&&{origin,'content-type':'application/json'}),...headers}
      const q=https.request(origin+route,{method:body?'POST':'GET',agent,headers:h},r=>{
        let data='';r.on('data',x=>data+=x);r.on('end',()=>{
          for(const line of r.headers['set-cookie']||[]){const [name,...value]=line.split(';')[0].split('=');if(value.join('='))cookies.set(name,value.join('='));else cookies.delete(name)}
          let result=data;try{result=JSON.parse(data)}catch{}
          resolve({status:r.statusCode,body:result,headers:r.headers})
        })
      });q.on('error',reject);q.end(body?JSON.stringify(body):undefined)
    })
  }
  const shell=await request('/?sku=TEA');assert.equal(shell.status,200);assert.match(shell.body,/SYNTHETIC STAGING ONLY/);assert.match(shell.body,/stage-terminal.js/);assert.match(shell.headers['content-security-policy'],/script-src 'self'/);assert.match(shell.headers['content-security-policy'],/frame-ancestors 'none'/);assert.doesNotMatch(shell.body,/name="password"/)
  assert.equal((await request('/postgres/local.cjs')).status,404)
  assert.equal((await request('/api',{action:'workspace',store:shop.shop})).status,401)
  assert.equal((await request('/api',{action:'login',store:shop.shop,till:'Main'},{authorization:'Bearer invalid'})).status,403)
  assert.equal((await request('/api',{action:'workspace',store:shop.shop},{'x-forwarded-user':'owner'})).status,401)
  assert.equal((await request('/auth/start',{action:'login',store:another.shop,till:'Main'})).status,403)
  assert.equal((await request('/auth/start',{action:'login',store:shop.shop,till:'Main'},{origin:'https://other.invalid'})).status,403)
  const start=await request('/auth/start',{action:'login',store:shop.shop,till:'Main',invitation:shop.invitation,sku:'TEA'})
  assert.equal(start.status,200)
  const url=new URL(start.body.location);nonce=url.searchParams.get('nonce');challenge=url.searchParams.get('code_challenge')
  const callback=await request('/auth/callback?state='+url.searchParams.get('state')+'&code=test')
  assert.equal(callback.status,303);assert.equal(callback.headers.location,'/');assert.ok(cookies.has('__Host-dui'))
  const session=await request('/auth/session',{action:'resume'});assert.equal(session.status,200);assert.equal(session.body.sku,'TEA')
  assert.equal((await request('/auth/session',{action:'resume'})).status,401)
  const issuedCookie=cookies.get('__Host-dui')
  assert.match(issuedCookie,/^[a-f0-9-]{36}\.[a-f0-9]{64}$/)
  assert.equal((await request('/api',{action:'workspace',store:shop.shop,sessionTag:session.body.sessionTag},{cookie:'__Host-dui='+shop.shop+'.'+'0'.repeat(64)})).status,401)
  const call=(action,args={})=>request('/api',{action,store:session.body.store,sessionTag:session.body.sessionTag,...args})
  assert.equal((await call('workspace')).status,200)
  const product=await call('product',{requestId:id(),revision:0,name:'Tea',sku:'TEA',price:100,unitCost:40,stock:2,category:'Drinks',reorder:1});assert.equal(product.status,200)
  const entry=(await call('workspace')).body.data.products[0]
  assert.equal((await call('openShift',{requestId:id(),revision:1,amount:0})).status,200)
  const payload={requestId:id(),revision:2,method:'Card',items:[{id:entry.id,quantity:1}]}
  const sale=await call('sale',payload);assert.equal(sale.status,200)
  assert.deepEqual((await call('sale',payload)).body,sale.body)
  const workspace=(await call('workspace')).body.data;assert.equal(workspace.products[0].stock,1);assert.equal(workspace.sales.length,1)
  assert.equal((await call('workspace',{store:another.shop})).status,401)
  assert.equal((await request('/api',{action:'workspace',store:shop.shop,sessionTag:session.body.sessionTag},{origin:'https://untrusted.invalid'})).status,403)
  assert.equal((await call('workspace',{sessionTag:'wrong'})).status,401)
  assert.equal((await request('/api',JSON.parse('{"action":"workspace","__proto__":{"poison":1}}'))).status,400)
  const hostileName='<img src=x onerror=alert(1)>',hostileSku="X' OR '1'='1"
  assert.equal((await call('product',{requestId:id(),revision:3,name:hostileName,sku:hostileSku,price:100,unitCost:40,stock:1,category:'Drinks',reorder:1})).status,200)
  const afterPayload=(await call('workspace')).body.data
  assert.equal(afterPayload.products.length,2);assert.ok(afterPayload.products.some(p=>p.name===hostileName&&p.sku===hostileSku))
  // No SQL command executed by crafted strings; previous sale retained.
  assert.equal(afterPayload.sales.length,1)
  // Starting a fresh provider sign-in revokes the previous browser session
  // before redirect. A stolen/replayed prior cookie cannot keep using it.
  const restart=await request('/auth/start',{action:'login',store:shop.shop,till:'Main'})
  assert.equal(restart.status,200)
  assert.equal((await request('/api',{action:'workspace',store:shop.shop,sessionTag:session.body.sessionTag},{cookie:'__Host-dui='+issuedCookie})).status,401)
  const nextUrl=new URL(restart.body.location);nonce=nextUrl.searchParams.get('nonce');challenge=nextUrl.searchParams.get('code_challenge')
  assert.equal((await request('/auth/callback?state='+nextUrl.searchParams.get('state')+'&code=test')).status,303)
  const nextSession=await request('/auth/session',{action:'resume'});assert.equal(nextSession.status,200)
  const newCookie=cookies.get('__Host-dui'),nextBody={store:shop.shop,sessionTag:nextSession.body.sessionTag}
  assert.equal((await request('/api',{...nextBody,action:'logout'})).status,200)
  assert.equal((await request('/api',{...nextBody,action:'workspace'},{cookie:'__Host-dui='+newCookie})).status,401)
})
test('Render adapter refuses absent review, fake transport and origin/identity overrides',()=>{
  assert.throws(()=>environment({}))
  assert.equal(renderTransport({headers:{}}),false)
  assert.equal(renderTransport({headers:{'x-forwarded-proto':'http'}}),false)
  assert.equal(renderTransport({headers:{'x-forwarded-proto':'https,http'}}),false)
  assert.equal(renderTransport({headers:{'x-forwarded-proto':'https','x-forwarded-user':'admin'}}),false)
  assert.equal(renderTransport({headers:{'x-forwarded-proto':'https'}}),true)
})
