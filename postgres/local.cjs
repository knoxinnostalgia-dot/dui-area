'use strict'
// Local disposable fixtures only. Never accepts a connection string or existing shop.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path')
const {service,postgres}=require('./service.cjs')
const {makeServer}=require('../server.cjs')
const id=crypto.randomUUID
const derive=(password,salt)=>crypto.scryptSync(password,salt,64,{N:32768,r:8,p:1,maxmem:67108864})
function check(value,status=400){if(!value)throw Object.assign(Error('Request declined'),{status})}
function valid(login,password){
  check(typeof login==='string'&&/^[a-zA-Z0-9_-]{1,48}$/.test(login))
  check(typeof password==='string'&&password.length>=12&&password.length<=128)
}
function matches(row,password){
  const actual=derive(password,row?.salt||id())
  return !!row&&crypto.timingSafeEqual(actual,Buffer.from(row.verifier,'hex'))
}
const localAuth=`
  ALTER TABLE dui.members ADD COLUMN salt text, ADD COLUMN verifier text;
  GRANT INSERT ON dui.members TO dui_runtime;
  GRANT UPDATE(enabled,generation,salt,verifier) ON dui.members TO dui_runtime;`
async function accounts(q,t,a,d){
  if(d.action==='addUser'){
    valid(d.login,d.password)
    check(['cashier','manager'].includes(d.role))
    const [seats]=await q('SELECT count(*) AS n FROM members WHERE shop=$1 AND enabled',t.shop)
    check(Number(seats.n)<(t.plan==='retail'?50:5),403)
    const salt=id()
    await q('INSERT INTO members(shop,subject,access,enabled,salt,verifier) VALUES($1,$2,$3,true,$4,$5)',t.shop,d.login,d.role,salt,derive(d.password,salt).toString('hex'))
  }else{
    if(d.action==='removeUser'){
      const rows=await q("UPDATE members SET enabled=false,generation=generation+1 WHERE shop=$1 AND subject=$2 AND access!='owner' AND enabled RETURNING subject",t.shop,d.login)
      check(rows.length)
    }else{
      valid(a.login,d.current);valid(a.login,d.password)
      const [row]=await q('SELECT salt,verifier FROM members WHERE shop=$1 AND subject=$2',t.shop,a.login)
      check(matches(row,d.current),401)
      const salt=id()
      await q('UPDATE members SET generation=generation+1,salt=$3,verifier=$4 WHERE shop=$1 AND subject=$2',t.shop,a.login,salt,derive(d.password,salt).toString('hex'))
    }
    await q('DELETE FROM sessions WHERE shop=$1',t.shop)
  }
}
async function local(){
  check(process.env.NODE_ENV!=='production'&&!process.env.DUI_PUBLIC&&!process.env.DATABASE_URL)
  const ddl=['001.sql','002.sql'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8')).join('\n')+localAuth
  let db,transaction,close
  if(process.env.DUI_TEST_NATIVE==='1'){
    const {Pool}=require('pg')
    db=new Pool({host:'127.0.0.1',port:55439,user:'postgres',database:'dui_workspace',password:process.env.DUI_TEST_PASSWORD,ssl:false})
    check(!(await db.query("SELECT to_regnamespace('dui') AS existing")).rows[0].existing)
    await db.query(ddl)
    transaction=postgres(db)
    close=()=>db.end()
  }else{
    const {PGlite}=require('@electric-sql/pglite')
    db=new PGlite()
    await db.exec(ddl)
    transaction=work=>db.transaction(work)
    close=()=>db.close()
  }
  const shops=new Map()
  async function initialize(name,login,password){
    valid(login,password)
    check(/^[A-Za-z0-9_-]{1,48}$/.test(name)&&!shops.has(name))
    const shop=id(),salt=id()
    await transaction(async c=>{
      await c.query('INSERT INTO dui.shops(shop,name,enabled) VALUES($1,$2,true)',[shop,name])
      await c.query("INSERT INTO dui.members(shop,subject,access,enabled,salt,verifier) VALUES($1,$2,'owner',true,$3,$4)",[shop,login,salt,derive(password,salt).toString('hex')])
      await c.query("INSERT INTO dui.audit(shop,id,subject,action) VALUES($1,$2,$3,'provision')",[shop,id(),login])
    })
    shops.set(name,shop)
    return shop
  }
  // Fixture control plane is never exposed through the HTTP dispatcher.
  async function suspend(name,disabled=true){
    const shop=shops.get(name)
    check(shop&&typeof disabled==='boolean')
    await transaction(async c=>{
      await c.query('UPDATE dui.shops SET enabled=$2 WHERE shop=$1',[shop,!disabled])
      await c.query('DELETE FROM dui.sessions WHERE shop=$1',[shop])
    })
  }
  const api=service(transaction,async({login,password},shop)=>{
    valid(login,password)
    const {rows}=await db.query('SELECT salt,verifier FROM dui.members WHERE shop=$1 AND subject=$2 AND enabled',[shop,login])
    return matches(rows[0],password)?login:null
  },accounts)
  const buckets=new Map()
  function budget(key,max){
    const minute=Math.floor(Date.now()/60000)
    for(const [k,v] of buckets)if(v.minute!==minute)buckets.delete(k)
    const entry=buckets.get(key)||{minute,hits:0}
    buckets.set(key,entry)
    check(++entry.hits<=max,429)
  }
  const tag=secret=>crypto.createHash('sha256').update('workspace:'+secret).digest('hex')
  async function http(d,header,cookie,address){
    const [,name,secret]=header.match(/(?:^|; *)dui=([A-Za-z0-9_-]{1,48})\.([a-f0-9]{64})(?:;|$)/)||[]
    if(d.action==='login'){
      budget('login:'+address,60)
      valid(d.login,d.password)
      check(shops.has(d.store),401)
      budget(JSON.stringify([d.store,d.login]),12)
      const next=await api.signIn(shops.get(d.store),d,d.till||'Main')
      if(secret&&shops.has(name)){
        try{await api.execute(shops.get(name),secret,{action:'logout'})}
        catch(e){if(![401,403].includes(e.status))throw e}
      }
      cookie(d.store+'.'+next,28800)
      return {store:d.store,sessionTag:tag(next)}
    }
    check(secret&&shops.has(name)&&tag(secret)===d.sessionTag,401)
    check(name===d.store,403)
    const result=await api.execute(shops.get(name),secret,{...d,store:shops.get(name)})
    if(['password','removeUser','logout'].includes(d.action))cookie('',0)
    if(d.action==='workspace')return {...result,store:name,sessionTag:tag(secret)}
    return result
  }
  return {initialize,suspend,http,close,beforeBody:address=>budget(address,600)}
}
module.exports={local}
if(require.main===module)(async()=>{
  const app=await local()
  for(const name of ['Workshop','Harbor']){
    const password=id()
    await app.initialize(name,'lead',password)
    console.log('Temporary account',name,'lead',password)
  }
  const server=makeServer(app)
  server.listen(8790,'127.0.0.1',()=>console.log('Disposable PostgreSQL workspace http://127.0.0.1:8790/'))
  process.once('SIGINT',()=>server.close(()=>app.close()))
})().catch(e=>{console.error(e.message);process.exitCode=1})
