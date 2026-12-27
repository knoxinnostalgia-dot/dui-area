'use strict'
// Loopback-only pilot. Store records are versioned and committed with the audit event.
const {DatabaseSync}=require('node:sqlite')
const crypto=require('node:crypto')
const fs=require('node:fs'),path=require('node:path'),http=require('node:http')
const pos=require('./store'),ops=require('./operations'),ins=require('./insights')
const {repository,upgrade,dbSafeReset}=require('./repository.cjs')
const commands=require('./commands.cjs')
const token=()=>crypto.randomBytes(32).toString('hex')
const digest=v=>crypto.createHash('sha256').update(v).digest('hex')
function ensure(ok,status=400){if(!ok)throw Object.assign(Error('Request declined'),{status})}
function migrate(db){
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000')
  const version=db.prepare('PRAGMA user_version').get().user_version
  ensure(version<=3)
  if(version===0)db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE stores (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, snapshot TEXT NOT NULL);
    CREATE TABLE users (store TEXT REFERENCES stores(id), login TEXT, role TEXT NOT NULL CHECK(role IN ('owner','manager','cashier')), salt TEXT NOT NULL, verifier TEXT NOT NULL, PRIMARY KEY(store,login));
    CREATE TABLE audit (id INTEGER PRIMARY KEY, store TEXT REFERENCES stores(id), actor TEXT NOT NULL, action TEXT NOT NULL, revision INTEGER, at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE recovery (store TEXT REFERENCES stores(id), revision INTEGER, snapshot TEXT NOT NULL, PRIMARY KEY(store,revision));
    PRAGMA user_version=1; COMMIT;`)
  if(version<2)db.exec(`BEGIN IMMEDIATE;
    ALTER TABLE stores ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE stores ADD COLUMN plan TEXT NOT NULL DEFAULT 'pilot';
    ALTER TABLE stores ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
    CREATE TABLE platform(singleton INTEGER PRIMARY KEY CHECK(singleton=1),login TEXT UNIQUE,salt TEXT,verifier TEXT);
    CREATE TABLE platform_log(actor TEXT,action TEXT,tenant TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP);
    PRAGMA user_version=2; COMMIT;`)
  if(version<3)upgrade(db)
}
const derive=(password,salt)=>crypto.scryptSync(password,salt,64,{N:32768,r:8,p:1,maxmem:67108864})
const credentials=(store,login,password)=>{
  ensure([store,login].every(v=>typeof v==='string'&&/^[a-zA-Z0-9._-]{1,48}$/.test(v)))
  ensure(typeof password==='string'&&password.length>=12&&password.length<=128)
}
function createService(filename){
  const db=new DatabaseSync(filename)
  migrate(db)
  const repo=repository(db)
  // Staff names are durable identifiers on drawer history and held orders.
  db.exec(`CREATE TABLE IF NOT EXISTS retired_staff(
    store TEXT REFERENCES stores(id), login TEXT NOT NULL, PRIMARY KEY(store,login));
    INSERT OR IGNORE INTO retired_staff SELECT store,substr(action,9) FROM audit
      WHERE action LIKE 'removed %' AND store IS NOT NULL;`)
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  const one=(sql,...args)=>db.prepare(sql).get(...args)
  function atomic(work){
    db.exec('BEGIN IMMEDIATE')
    try{const result=work();db.exec('COMMIT');return result}
    catch(e){db.exec('ROLLBACK');throw e}
  }
  const log=(actor,action,revision)=>run('INSERT INTO audit(store,actor,action,revision) VALUES(?,?,?,?)',actor.store,actor.login,action,revision)
  function user(store,login,password,role){
    credentials(store,login,password)
    if(one('SELECT 1 FROM retired_staff WHERE store=? AND login=?',store,login))
      throw Object.assign(Error('Retired login'),{status:400,publicMessage:'This login was retired. Choose another login.'})
    const salt=token()
    run('INSERT INTO users VALUES(?,?,?,?,?)',store,login,role,salt,derive(password,salt).toString('hex'))
  }
  function platformInit(login,password){
    credentials('platform',login,password)
    const salt=token()
    run('INSERT INTO platform VALUES(1,?,?,?)',login,salt,derive(password,salt).toString('hex'))
  }
  function platform(login,password,action,d={}){
    credentials('platform',login,password)
    const account=one('SELECT * FROM platform WHERE singleton=1')
    ensure(account&&account.login===login&&crypto.timingSafeEqual(Buffer.from(account.verifier,'hex'),derive(password,account.salt)),403)
    if(action==='list')return db.prepare('SELECT id,plan,enabled FROM stores ORDER BY id').all()
    if(action==='provision')return initialize(d.store,d.owner,d.password,login)
    ensure(['suspend','resume','plan'].includes(action),403)
    return atomic(()=>{
      const row=one('SELECT plan,enabled FROM stores WHERE id=?',d.store)
      ensure(row)
      const plan=action==='plan'?d.plan:row.plan
      ensure(['pilot','retail'].includes(plan))
      run('UPDATE stores SET enabled=?,plan=?,generation=generation+1 WHERE id=?',action==='plan'?row.enabled:Number(action==='resume'),plan,d.store)
      run('INSERT INTO platform_log(actor,action,tenant) VALUES(?,?,?)',login,action+' '+plan,d.store)
    })
  }
  function initialize(store,login,password,operator='local'){
    atomic(()=>{
      const s=pos.read(null,false)
      s.settings.name=store
      s.settings.timeZone='Asia/Yangon'
      run('INSERT INTO stores(id,revision,snapshot) VALUES(?,0,?)',store,'{}')
      repo.save(store,s)
      user(store,login,password,'owner')
      log({store,login},'initialize',0)
      run('INSERT INTO platform_log(actor,action,tenant) VALUES(?,?,?)',operator,'provision',store)
    })
  }
  function login({store,login,password,till='Main'}){
    ensure(typeof till==='string'&&/^[a-zA-Z0-9_-]{1,24}$/.test(till))
    credentials(store,login,password)
    const row=one('SELECT role,salt,verifier FROM users WHERE store=? AND login=?',store,login)
    const actual=derive(password,row?.salt||token())
    ensure(row&&crypto.timingSafeEqual(Buffer.from(row.verifier,'hex'),actual),401)
    const tenant=one('SELECT generation,enabled FROM stores WHERE id=?',store)
    ensure(tenant.enabled,403)
    const actor={store,login,till,role:row.role,generation:tenant.generation}
    log(actor,'login',null)
    return actor
  }
  function execute(actor,d){
    const {store,role}=actor
    const owner=role==='owner',manage=owner||role==='manager'
    const action=d.action
    return atomic(()=>{
      ensure(d.store===undefined||d.store===store,403)
      const tenant=one('SELECT s.revision,s.plan FROM stores s JOIN users u ON u.store=s.id WHERE s.id=? AND u.login=? AND u.role=? AND s.enabled=1 AND s.generation=?',store,actor.login,role,actor.generation)
      ensure(tenant,403)
      const {revision,plan}=tenant
      let s=repo.load(store)
      s.settings.timeZone ||= Intl.DateTimeFormat().resolvedOptions().timeZone
      const snapshot=JSON.stringify(s)
      Object.defineProperty(s,'till',{value:actor.till})
      const active=ops.current(s)
      if(action==='workspace'){
        const data=commands.projection(s,actor)
        if(!manage)data.remoteCashier=true
        const users=owner?db.prepare('SELECT login,role FROM users WHERE store=? ORDER BY login').all(store):[]
        return {data,users,revision,plan,store,role,till:actor.till,login:actor.login}
      }
      if(action==='report'){ensure(manage,403);return commands.report(s,d)}
      const backup=()=>({format:'dui-backup-1',tenant:store,demo:false,state:s})
      if(action==='password'){
        credentials(store,actor.login,d.password)
        const old=one('SELECT salt,verifier FROM users WHERE store=? AND login=?',store,actor.login)
        credentials(store,actor.login,d.current)
        ensure(crypto.timingSafeEqual(Buffer.from(old.verifier,'hex'),derive(d.current,old.salt)),403)
        const salt=token()
        run('UPDATE users SET salt=?,verifier=? WHERE store=? AND login=?',salt,derive(d.password,salt).toString('hex'),store,actor.login)
        run('UPDATE stores SET generation=generation+1 WHERE id=?',store)
        log(actor,'password changed',revision)
        return {ok:true}
      }
      if(action==='status'){
        const result={store,role,plan,name:s.settings.name,drawer:active&&(manage||active.staff===actor.login)?ops.drawer(s):null,taxRate:s.settings.taxRate,login:actor.login,revision,shift:!!ops.current(s),
          products:s.products.filter(p=>!p.archived).map(({id,sku,name,price,stock})=>({id,sku,name,price,stock}))}
        if(manage){
          const {revenue,profit,expenses,net}=ins.summarize(s,ins.bounds('Today',ins.clock(s)))
          Object.assign(result,{revenue,profit,expenses,net,suppliers:s.suppliers,purchases:s.purchases.filter(x=>ops.outstanding(x)>0).map(x=>({...x,outstanding:ops.outstanding(x)})),orders:s.sales.slice(-20).map(o=>({id:o.id,total:o.total,remaining:ops.remaining(o)}))})
        }
        return result
      }
      if(action==='audit'){
        ensure(manage,403)
        return db.prepare('SELECT actor,action,revision,at FROM audit WHERE store=? ORDER BY id DESC LIMIT 100').all(store)
      }
      if(action==='backup'||action==='recovery'){
        ensure(owner,403)
        log(actor,action,revision)
        if(action==='recovery')s=pos.read(one('SELECT snapshot FROM recovery WHERE store=? AND revision=?',store,d.previous).snapshot,false)
        return backup()
      }
      if(action==='refund')ensure(manage,403)
      const retryable=['sale','refund','hold','resume','deleteHeld','openShift','closeShift','cashMove','expense','supplier','purchase','receivePO','product','stock','archive','catalog','settings'].includes(action)
      const key=retryable?d.requestId:null
      const signature=key?digest(JSON.stringify({...d,sessionTag:undefined})):null
      if(key){
        ensure(typeof key==='string'&&/^[a-zA-Z0-9_-]{16,80}$/.test(key))
        const prior=one('SELECT signature,response FROM requests WHERE store=? AND actor=? AND till=? AND request=?',store,actor.login,actor.till,key)
        if(prior){ensure(prior.signature===signature,409);return JSON.parse(prior.response)}
      }
      ensure(d.revision===revision,409)
      if(action==='removeUser'){
        ensure(owner,403)
        ensure(run("DELETE FROM users WHERE store=? AND login=? AND role!='owner'",store,d.login).changes===1)
        run('UPDATE stores SET generation=generation+1 WHERE id=?',store)
        run('INSERT OR IGNORE INTO retired_staff VALUES(?,?)',store,d.login)
        log(actor,'removed '+d.login,revision)
        return {ok:true}
      }
      if(action==='addUser'){
        ensure(owner&&['manager','cashier'].includes(d.role),403)
        ensure(one('SELECT count(*) AS n FROM users WHERE store=?',store).n<(plan==='pilot'?5:50),403)
        user(store,d.login,d.password,d.role)
        log(actor,'addUser '+d.login+' '+d.role,revision)
        return {revision}
      }
      let result,detail=''
      if(action==='preview'||action==='restore'){
        ensure(owner,403)
        ensure(d.backup&&(d.backup.tenant===undefined||d.backup.tenant===store),403)
        const data=JSON.stringify(d.backup)
        const verified=pos.restore(data,false)
        if(verified.settings.timeZone)ins.clock(verified)
        const fingerprint=digest(store+'|'+revision+'|'+data)
        if(action==='preview')return {fingerprint,products:verified.products.length,sales:verified.sales.length,name:verified.settings.name,revision}
        ensure(d.confirm===store&&d.fingerprint===fingerprint&&d.before===digest(JSON.stringify(backup())))
        run('INSERT INTO recovery VALUES(?,?,?)',store,revision,snapshot)
        s=verified
        dbSafeReset(db,store)
        detail=' '+fingerprint
      }else{
        ;({result,detail}=commands.apply(s,actor,d))
      }
      const next=JSON.stringify(s)
      ensure(Buffer.byteLength(next)<12000000)
      ensure(run('UPDATE stores SET revision=revision+1 WHERE id=? AND revision=?',store,revision).changes===1,409)
      repo.save(store,s)
      if(key)run('INSERT INTO requests VALUES(?,?,?,?,?,?)',store,actor.login,actor.till,key,signature,JSON.stringify({revision:revision+1,result}))
      log(actor,action+detail,revision+1)
      return {revision:revision+1,result}
    })
  }
  // Private, restart-safe session storage. Only token digests reach disk.
  db.exec(`CREATE TABLE IF NOT EXISTS web_sessions(
    digest TEXT PRIMARY KEY, actor TEXT NOT NULL, idle INTEGER NOT NULL, expiry INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS web_limits(bucket TEXT PRIMARY KEY, start INTEGER NOT NULL,hits INTEGER NOT NULL)`)
  const sessions={
    delete:key=>run('DELETE FROM web_sessions WHERE digest=?',key),
    set:(key,s)=>run('INSERT INTO web_sessions VALUES(?,?,?,?)',key,JSON.stringify(s.actor),s.until,s.expiry),
    get(key,now){
      const row=one('SELECT actor FROM web_sessions WHERE digest=? AND idle>? AND expiry>?',key,now,now)
      if(!row)return null
      return {actor:JSON.parse(row.actor)}
    },
    touch:(key,now)=>run('UPDATE web_sessions SET idle=? WHERE digest=?',now+900000,key),
    limit(scope,max,now){
      const start=now-now%60000
      run('DELETE FROM web_limits WHERE start<?',start)
      run('DELETE FROM web_sessions WHERE idle<=? OR expiry<=?',now,now)
      const {hits}=one(`INSERT INTO web_limits VALUES(?,?,1) ON CONFLICT(bucket)
        DO UPDATE SET hits=hits+1 RETURNING hits`,digest(JSON.stringify(scope)),start)
      ensure(hits<=max,429)
    }
  }
  return {sessions,initialize,platformInit,platform,login,execute,close:()=>db.close()}
}
function makeServer(service){
  const sessions=service.sessions
  return http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    try{
      const host='127.0.0.1:'+req.socket.localPort
      ensure(req.headers.host===host,403)
      if(req.method==='GET'){
        const route=req.url.split('?')[0]
        if(route==='/'||route==='/index.html'){
          const shell=fs.readFileSync(path.join(__dirname,'index.html'),'utf8')
            .replace('<html lang="en">','<html lang="en" data-server data-access>')
            .replace('connect-src https://open.er-api.com',"connect-src 'self'")
            .replace('</head>','<link rel="stylesheet" href="/terminal.css"></head>')
            .replace('<header id="top">','<template id="entry">'+fs.readFileSync(path.join(__dirname,'terminal.html'),'utf8')+'</template><aside id="connection" role="alert" hidden></aside><header id="top">')
            .replace('Use the business ID and login issued by your store owner.',service.http?'Disposable PostgreSQL test shop. Use the temporary login from your terminal and synthetic records only.':'Use the business ID and login issued by your store owner.')
            .replace('<script src="app.js">','<script src="/terminal.js"></script><script src="app.js">')
          res.setHeader('Content-Type','text/html; charset=utf-8')
          return res.end(shell)
        }
        const types={html:'text/html',js:'text/javascript',css:'text/css',woff2:'font/woff2',webp:'image/webp',svg:'image/svg+xml'}
        const allowed=['style.css','terminal.css','terminal.js','app.js','dui-i18n.js','store.js','operations.js','insights.js','privacy.html','terms.html','assets/catalog.webp','assets/dui.svg','assets/icons.js','assets/qr.js','assets/inter.woff2','assets/myanmar.woff2']
        const name=route.slice(1)
        ensure(allowed.includes(name),404)
        const file=[name,types[name.split('.').pop()]]
        ensure(file,404)
        res.setHeader('Content-Type',file[1]+'; charset=utf-8')
        return res.end(fs.readFileSync(path.join(__dirname,file[0])))
      }
      ensure(req.url==='/api'&&req.method==='POST'&&req.headers.origin==='http://'+host&&req.headers['content-type']==='application/json',403)
      const now=Date.now()
      if(service.http)service.beforeBody(req.socket.remoteAddress)
      else sessions.limit(['source',req.socket.remoteAddress],600,now)
      const data=await require('./http-input.cjs').readCommand(req)
      const key=digest((req.headers.cookie||'').match(/(?:^|; *)dui=([a-f0-9]{64})(?:;|$)/)?.[1]||'')
      const cookie=(value,ttl)=>res.setHeader('Set-Cookie','dui='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+ttl)
      let result
      if(service.http)result=await service.http(data,req.headers.cookie||'',cookie,req.socket.remoteAddress)
      else if(data.action==='login'){
        sessions.limit(['login',data.store,data.login],12,now)
        sessions.limit(['login-source',req.socket.remoteAddress],60,now)
        const actor=service.login(data),secret=token()
        actor.sessionTag=token()
        sessions.delete(key)
        sessions.set(digest(secret),{actor,until:now+900000,expiry:now+28800000})
        cookie(secret,28800)
        result={store:actor.store,sessionTag:actor.sessionTag}
      }else{
        const session=sessions.get(key,now)
        ensure(session,401)
        ensure(typeof data.sessionTag==='string'&&data.sessionTag===session.actor.sessionTag,401)
        ensure(data.store===session.actor.store,403)
        if(['sale','refund'].includes(data.action))ensure(data.requestId)
        sessions.limit(['user',session.actor.store,session.actor.login],180,now)
        if(data.action==='logout'){sessions.delete(key);cookie('',0);result={ok:true}}
        else {
          result=service.execute(session.actor,data)
          sessions.touch(key,now)
          if(data.action==='workspace')result.sessionTag=session.actor.sessionTag
          if(['password','removeUser'].includes(data.action)){sessions.delete(key);cookie('',0)}
        }
      }
      res.setHeader('Content-Type','application/json')
      res.end(JSON.stringify(result))
     }catch(e){res.statusCode=e.status||400;res.end(JSON.stringify({message:e.publicMessage}))}
  })
}
if(require.main===module){
  if(process.env.NODE_ENV==='production'||process.env.DUI_PUBLIC||process.env.DATABASE_URL)
    throw Error('Local pilot only. Public operation and production databases are disabled.')
  const dir=path.join(require('node:os').homedir(),'.dui-local')
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const service=createService(path.join(dir,'dui.sqlite'))
  const [action,admin,store,argument]=process.argv.slice(2)
  if(action){
    const pass=process.env.DUI_PLATFORM_PASSWORD
    if(action==='platform-init')service.platformInit(admin,pass)
    else console.log(service.platform(admin,pass,action,{store,plan:argument,owner:argument,password:process.env.DUI_INITIAL_PASSWORD})??'Updated')
    service.close()

  }else makeServer(service).listen(8787,'127.0.0.1',()=>console.log('Local pilot http://127.0.0.1:8787'))
}
module.exports={createService,makeServer,migrate}
