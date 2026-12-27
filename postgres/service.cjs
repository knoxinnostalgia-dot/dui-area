'use strict'
const crypto=require('node:crypto')
const commands=require('../commands.cjs'),records=require('./records.cjs')
const hash=value=>crypto.createHash('sha256').update(value).digest('hex')
const uuid=crypto.randomUUID
function check(valid,status=400){
  if(!valid)throw Object.assign(Error('Request declined'),{status})
}
// One connection per transaction. Never set tenant context on a pooled session.
function postgres(pool){
  return async work=>{
    const c=await pool.connect()
    let broken=false
    try{
      await c.query('BEGIN')
      const data=await work(c)
      await c.query('COMMIT')
      return data
    }catch(e){
      try{await c.query('ROLLBACK')}catch{broken=true}
      throw e
    }finally{c.release(broken)}
  }
}
function service(transaction,verify,accounts){
  const scope=(shop,work)=>transaction(async client=>{
    const query=async(sql,...args)=>(await client.query(sql,args)).rows
    await query('SET LOCAL ROLE dui_runtime')
    await query("SELECT set_config('dui.shop',$1,true)",shop)
    await query('SET LOCAL search_path=pg_catalog,dui')
    const [tenant]=await query('SELECT * FROM shops WHERE shop=$1 AND enabled FOR UPDATE',shop)
    check(tenant,403)
    return work(query,tenant)
  })
  // Commit rate counters independently so rejected transactions still consume budget.
  const limit=(shop,key,max)=>scope(shop,async q=>{
    const [row]=await q(`INSERT INTO limits VALUES($1,$2,date_trunc('minute',now()),1)
      ON CONFLICT(shop,bucket) DO UPDATE SET starts=excluded.starts,
      hits=CASE WHEN limits.starts=excluded.starts THEN limits.hits+1 ELSE 1 END RETURNING hits`,shop,hash(key))
    check(row.hits<=max,429)
  })
  async function signIn(shop,proof,till){
    check(typeof till==='string'&&/^[A-Za-z0-9._-]{1,48}$/.test(till))
    // Trusted server integration supplies a verified issuer-qualified subject only.
    const subject=await verify(proof,shop)
    check(typeof subject==='string'&&subject.length>0&&subject.length<=256,401)
    await limit(shop,'login:'+subject,12)
    return scope(shop,async q=>{
      const secret=crypto.randomBytes(32).toString('hex')
      const rows=await q(`INSERT INTO sessions SELECT shop,$2,subject,generation,$3,now()+interval '15 minutes',now()+interval '8 hours'
        FROM members WHERE shop=$1 AND subject=$4 AND enabled RETURNING subject`,shop,hash(secret),till,subject)
      check(rows.length,403)
      await q("INSERT INTO audit(shop,id,subject,action) VALUES($1,$2,$3,'login')",shop,uuid(),subject)
      return secret
    })
  }
  async function execute(shop,secret,d){
    check(typeof secret==='string'&&/^[0-9a-f]{64}$/.test(secret),401)
    const key=hash(secret)
    check(d.store===undefined||d.store===shop,403)
    const authorize=async q=>{
      const [actor]=await q(`SELECT m.access,m.subject,s.till FROM sessions s JOIN members m USING(shop,subject,generation)
        WHERE s.shop=$1 AND s.digest=$2 AND m.enabled AND least(s.expires,s.idle_until)>clock_timestamp() FOR UPDATE OF s`,shop,key)
      check(actor,401)
      return actor
    }
    const actor=await scope(shop,authorize)
    await limit(shop,'api:'+actor.subject,180)
    return scope(shop,async(q,tenant)=>{
      const {access,subject,till}=await authorize(q)
      if(d.action==='logout'){
        await q('DELETE FROM sessions WHERE shop=$1 AND digest=$2',shop,key)
        return {ok:true}
      }
      await q("UPDATE sessions SET idle_until=now()+interval '15 minutes' WHERE shop=$1 AND digest=$2",shop,key)
      const role=access,manage=role!=='cashier',owner=role==='owner'
      const actor={login:subject,till,role}
      const revision=Number(tenant.revision)
      if(d.action==='catalog'&&!('products' in d)){
        const rows=await q('SELECT id,sku,name,price,stock'+(manage?',cost':'')+' FROM products WHERE shop=$1 AND active ORDER BY sku',shop)
        return {revision,products:rows.map(({cost,price,...p})=>({...p,price:price/100,...manage&&{unitCost:cost==null?null:cost/100}}))}
      }
      if(d.action==='audit'){
        check(manage,403)
        return q("SELECT subject AS actor,action,revision,to_char(at_time AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS') AS at FROM audit WHERE shop=$1 ORDER BY at_time DESC LIMIT 100",shop)
      }
      if(['addUser','removeUser','password'].includes(d.action)){
        check(accounts&&(owner||d.action==='password'),403)
        check(d.action==='password'||d.revision===revision,409)
        await accounts(q,tenant,actor,d)
        await q('INSERT INTO audit(shop,id,subject,action,revision) VALUES($1,$2,$3,$4,$5)',shop,uuid(),subject,d.action+(d.action==='password'?'':' '+d.login),revision)
        return {ok:true}
      }
      if(['workspace','report','backup'].includes(d.action)){
        check(d.action==='workspace'||(d.action==='report'?manage:owner),403)
        const s=await records.load(q,tenant,actor)
        if(d.action==='report')return commands.report(s,d)
        if(d.action==='backup')return {format:'dui-pg-export-1',tenant:shop,revision,state:s}
        const data=commands.projection(s,actor)
        if(!manage)data.remoteCashier=true
        const users=owner?await q('SELECT subject AS login,access AS role FROM members WHERE shop=$1 AND enabled ORDER BY subject',shop):[]
        return {...actor,store:shop,plan:tenant.plan,data,users,revision,engine:'postgres'}
      }
      if(!manage)check(['openShift','cashMove','closeShift','sale','hold','resume','deleteHeld'].includes(d.action),403)
      check(typeof d.requestId==='string'&&d.requestId.length===36)
      const signature=hash(JSON.stringify({...d,sessionTag:undefined}))
      const [prior]=await q('SELECT * FROM requests WHERE shop=$1 AND subject=$2 AND till=$3 AND request_id=$4',shop,subject,till,d.requestId)
      if(prior){
        check(prior.signature===signature,409)
        return prior.response||{id:prior.event_id,revision:Number(prior.revision)}
      }
      check(d.revision===revision,409)
      const s=await records.load(q,tenant,actor)
      const before=structuredClone(s)
      const {result,detail}=commands.apply(s,actor,d,uuid())
      const event=await records.save(q,shop,before,s)
      const response={revision:revision+1,...event&&{id:event},...result!==undefined&&{result}}
      await q('UPDATE shops SET revision=$2 WHERE shop=$1',shop,response.revision)
      await q('INSERT INTO requests VALUES($1,$2,$3,$4,$5,$6,$7,$8)',shop,subject,till,d.requestId,signature,event,response.revision,JSON.stringify(response))
      await q('INSERT INTO audit(shop,id,subject,action,event_id,revision) VALUES($1,$2,$3,$4,$5,$6)',shop,uuid(),subject,d.action+detail,event,response.revision)
      return response
    })
  }
  return {signIn,execute}
}
module.exports={postgres,service}
