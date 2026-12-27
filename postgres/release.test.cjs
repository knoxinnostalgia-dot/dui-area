'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {randomUUID:id}=require('node:crypto'),{execFileSync}=require('node:child_process')
const https=require('node:https'),fs=require('node:fs'),path=require('node:path')
const {generateKeyPair,exportJWK,SignJWT}=require('jose')
const {operator}=require('./control.cjs'),{postgres}=require('./service.cjs')
const {handler,config,databaseOptions}=require('./gateway.cjs')
test('isolated HTTPS exchange, durable membership and multi-shop register workload',async t=>{
  const ddl=['001','002','003'].map(n=>fs.readFileSync(path.join(__dirname,n+'.sql'),'utf8')).join('\n')
  let db,transaction
  if(process.env.DUI_TEST_NATIVE==='1'){
    const {Pool}=require('pg')
    db=new Pool({host:'127.0.0.1',port:55439,user:'postgres',database:'dui_disposable',password:process.env.DUI_TEST_PASSWORD,ssl:false})
    t.after(()=>db.end())
    assert.equal((await db.query("SELECT to_regnamespace('dui') AS n")).rows[0].n,null)
    await db.query(ddl)
    transaction=postgres(db)
  }else{
    const {PGlite}=require('@electric-sql/pglite')
    db=new PGlite()
    t.after(()=>db.close())
    await db.exec(ddl)
    transaction=work=>db.transaction(work)
  }
  const pem=execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
    '-addext','subjectAltName=IP:127.0.0.1','-keyout','-','-out','-'],{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','ignore']})
  const cert=pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)[0]
  const key=pem.match(/-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----/)[0]
  const server=https.createServer({cert,key,minVersion:'TLSv1.2'})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  const origin='https://127.0.0.1:'+server.address().port
  const {privateKey,publicKey}=await generateKeyPair('ES256')
  const issuer='https://issuer.invalid',audience='urn:dui:fixture',clientId='fixture'
  const settings={origin,issuer,audience,clientId,jwks:{keys:[{...await exportJWK(publicKey),kid:'fixture'}]}}
  assert.throws(()=>config({...settings,origin:'http://localhost'}))
  assert.throws(()=>databaseOptions({host:'localhost'}))
  assert.equal(databaseOptions({host:'db.invalid',database:'dui',user:'web',password:id(),ca:cert}).ssl.rejectUnauthorized,true)
  server.on('request',handler(settings,transaction,transaction))
  const mint=(sub,aud=audience,ttl=120)=>new SignJWT({scope:'dui:session',client_id:clientId})
    .setProtectedHeader({alg:'ES256',typ:'at+jwt',kid:'fixture'}).setIssuer(issuer).setAudience(aud).setSubject(sub)
    .setIssuedAt().setExpirationTime(Math.floor(Date.now()/1000)+ttl).setJti(id()).sign(privateKey)
  const agent=new https.Agent({keepAlive:true,ca:cert,maxSockets:20})
  t.after(()=>agent.destroy())
  function post(session,d,jwt,from=origin){
    return new Promise((resolve,reject)=>{
      const headers={'content-type':'application/json',origin:from,cookie:session.cookie||''}
      if(jwt)headers.authorization='Bearer '+jwt
      const req=https.request(origin+'/api',{agent,method:'POST',headers},res=>{
        let body=''
        res.on('data',x=>body+=x)
        res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(body),cookie:res.headers['set-cookie']?.[0]}))
      })
      req.on('error',reject)
      req.end(JSON.stringify({store:session.store,sessionTag:session.sessionTag,...d}))
    })
  }
  const control=operator(transaction,issuer)
  const request=(shop,sub,invitation,till='Main')=>mint(sub).then(jwt=>post({store:shop},{action:'login',invitation,till},jwt))
  async function enter(shop,sub,invitation,till){
    const r=await request(shop,sub,invitation,till)
    assert.equal(r.status,200)
    assert.match(r.cookie,/^__Host-dui=.*; Path=\/; Secure; HttpOnly; SameSite=Strict/)
    return {...r.body,cookie:r.cookie.split(';')[0]}
  }
  const shopA=await control.provision('North','lead')
  const login={action:'login',till:'Main',invitation:shopA.invitation}
  assert.equal((await post({store:shopA.shop},login,await mint('lead','other'))).status,401)
  assert.equal((await request(shopA.shop,'other',shopA.invitation)).status,403)
  const invalid=await post({store:shopA.shop},login,await mint('lead',audience,-60))
  assert.equal(invalid.status,401)
  assert.deepEqual(invalid.body,{message:'Request declined'})
  assert.equal(invalid.cookie,undefined)
  const signed=await mint('lead')
  const first=await post({store:shopA.shop},login,signed)
  assert.equal(first.status,200)
  assert.equal((await post({store:shopA.shop},{action:'login',till:'Main'},signed)).status,401)
  assert.equal((await request(shopA.shop,'lead',shopA.invitation)).status,403)
  const session={...first.body,cookie:first.cookie.split(';')[0]}
  assert.equal((await post(session,{action:'workspace'},null,'https://other.invalid')).status,403)
  const expired=await control.invite(shopA.shop,'lapsed','manager')
  await db.query("UPDATE dui.invitations SET expires=now()-interval '1 minute' WHERE shop=$1",[shopA.shop])
  assert.equal((await request(shopA.shop,'lapsed',expired)).status,403)
  const invite=await control.invite(shopA.shop,'employee','cashier')
  const desk=await enter(shopA.shop,'employee',invite)
  assert.equal((await post(desk,{action:'backup'})).status,403)
  await operator(transaction,issuer).revoke(shopA.shop,'employee')
  assert.equal((await post(desk,{action:'workspace'})).status,401)
  await transaction(async c=>{
    await c.query('SET LOCAL ROLE dui_operator')
    const rights=await c.query("SELECT has_table_privilege('dui.events','SELECT') AS sales, has_table_privilege('dui.products','SELECT') AS stock")
    assert.deepEqual(rights.rows,[{sales:false,stock:false}])
  })
  const shops=[shopA,await control.provision('East','lead'),await control.provision('South','lead')]
  const registers=[]
  const read=async s=>{
    const r=await post(s,{action:'workspace'})
    assert.equal(r.status,200)
    return r.body
  }
  for(const {shop,invitation} of shops){
    const lead=shop===shopA.shop?session:await enter(shop,'lead',invitation)
    const add=await post(lead,{action:'product',revision:0,requestId:id(),name:'Tea',sku:'T',price:100,unitCost:40,stock:12,category:'Drinks',reorder:1})
    assert.equal(add.status,200)
    const product=(await read(lead)).data.products[0].id
    for(let n=0;n<3;n++){
      const staff='desk'+n
      const cashier=await enter(shop,staff,await control.invite(shop,staff,'cashier'),'Till'+n)
      const opened=await post(cashier,{action:'openShift',amount:0,revision:n+1,requestId:id()})
      assert.equal(opened.status,200)
      registers.push({cashier,product,lead})
    }
  }
  assert.equal((await post(session,{action:'workspace',store:shops[1].shop})).status,401)
  const started=performance.now()
  let conflicts=0
  for(let wave=0;wave<4;wave++){
    await Promise.all(registers.map(async({cashier,product})=>{
      const order={action:'sale',requestId:id(),method:'Card',items:[{id:product,quantity:1}],revision:4+wave*3}
      for(let attempt=0;attempt<5;attempt++){
        const r=await post(cashier,order)
        if(r.status===409){conflicts++;order.revision=(await read(cashier)).revision;continue}
        assert.equal(r.status,200)
        const retry=await post(cashier,order)
        assert.equal(retry.status,200)
        assert.deepEqual(retry.body,r.body)
        return
      }
      assert.fail('Unexpected contention')
    }))
  }
  t.diagnostic('3 shops, 9 tills, 36 sales + 36 exact retries, '+conflicts+' revision conflicts, '+Math.round(performance.now()-started)+' ms')
  assert.ok(conflicts>=24)
  for(const {lead} of registers.filter((_,i)=>i%3===0)){
    const {data}=await read(lead)
    assert.equal(data.products[0].stock,0)
    assert.equal(data.sales.length,12)
    assert.equal(data.sales.reduce((n,r)=>n+r.total,0),1200)
  }
  await control.suspend(shopA.shop)
  assert.equal((await post(session,{action:'workspace'})).status,403)
  await control.suspend(shopA.shop,false)
  assert.equal((await post(session,{action:'workspace'})).status,401)
  await read(registers[3].lead)
  // Final fixture cleanup doubles as a check of the version-aware recovery assertions.
  await db.query('DELETE FROM dui.sessions')
  await db.query(fs.readFileSync(path.join(__dirname,'verify.sql'),'utf8'))
})
