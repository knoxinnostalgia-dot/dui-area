'use strict'
const {randomBytes,randomUUID,createHash}=require('node:crypto')
const digest=s=>createHash('sha256').update(s).digest('hex')
const principal=(issuer,sub)=>digest(JSON.stringify([issuer,sub]))
function requireValue(ok,status=400){
  if(!ok)throw Object.assign(Error('Request declined'),{status})
}
function scoped(transaction,role){
  const sql=role==='operator'?'SET LOCAL ROLE dui_operator':'SET LOCAL ROLE dui_identity'
  return (shop,work)=>transaction(async c=>{
    const q=async(text,...params)=>(await c.query(text,params)).rows
    await q(sql)
    await q("SELECT set_config('dui.shop',$1,true)",shop)
    await q('SET LOCAL search_path=pg_catalog,dui')
    // Serialize invitation, acceptance, suspension and removal in one tenant.
    await q('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',shop)
    const log=(action,subject=null)=>q('INSERT INTO lifecycle(shop,id,action,subject) VALUES($1,$2,$3,$4)',shop,randomUUID(),action,subject)
    return work(q,log)
  })
}
// Trusted operator process only. Never attach this interface to the workspace router.
function operator(transaction,issuer){
  const run=scoped(transaction,'operator')
  async function issue(q,log,shop,sub,role){
    requireValue(typeof sub==='string'&&sub.trim()&&sub.length<=255)
    const subject=principal(issuer,sub),token=randomBytes(32).toString('hex')
    const [tenant]=await q('SELECT enabled FROM shops WHERE shop=$1',shop)
    requireValue(tenant?.enabled,403)
    const [existing]=await q('SELECT access,enabled FROM members WHERE shop=$1 AND subject=$2',shop,subject)
    requireValue(!existing?.enabled&&(!existing||existing.access===role),409)
    await q('DELETE FROM invitations WHERE shop=$1 AND subject=$2',shop,subject)
    await q("INSERT INTO invitations VALUES($1,$2,$3,$4,now()+interval '24 hours')",shop,subject,digest(token),role)
    await log('invite '+role,subject)
    return token
  }
  return {
    provision(name,sub,zone='Asia/Yangon',plan='pilot'){
      requireValue(typeof name==='string'&&name.trim()&&name.length<=48&&['pilot','retail'].includes(plan))
      new Intl.DateTimeFormat('en',{timeZone:zone})
      const shop=randomUUID()
      return run(shop,async(q,log)=>{
        await q('INSERT INTO shops(shop,name,enabled,plan,zone) VALUES($1,$2,true,$3,$4)',shop,name,plan,zone)
        return {shop,invitation:await issue(q,log,shop,sub,'owner')}
      })
    },
    invite(shop,sub,role){
      requireValue(['manager','cashier'].includes(role))
      return run(shop,(q,log)=>issue(q,log,shop,sub,role))
    },
    reissueOwner(shop,sub){
      return run(shop,async(q,log)=>{
        const [row]=await q("SELECT subject FROM invitations WHERE shop=$1 AND access='owner'",shop)
        requireValue(row?.subject===principal(issuer,sub),403)
        return issue(q,log,shop,sub,'owner')
      })
    },
    revoke(shop,sub){
      const subject=principal(issuer,sub)
      return run(shop,async(q,log)=>{
        requireValue(!(await q("SELECT 1 FROM members WHERE shop=$1 AND subject=$2 AND access='owner'",shop,subject)).length,403)
        await q("DELETE FROM invitations WHERE shop=$1 AND subject=$2 AND access!='owner'",shop,subject)
        await q("UPDATE members SET enabled=false,generation=generation+1 WHERE shop=$1 AND subject=$2 AND access!='owner'",shop,subject)
        await log('revoke',subject)
      })
    },
    suspend(shop,disabled=true){
      requireValue(typeof disabled==='boolean')
      return run(shop,async(q,log)=>{
        requireValue((await q('UPDATE shops SET enabled=$2 WHERE shop=$1 RETURNING shop',shop,!disabled)).length)
        await q('DELETE FROM sessions WHERE shop=$1',shop)
        await log(disabled?'suspend':'resume')
      })
    }
  }
}
function identity(transaction){
  const run=scoped(transaction,'identity')
  return (shop,claims,invitation)=>run(shop,async(q,log)=>{
    const subject=principal(claims.iss,claims.sub)
    const [tenant]=await q('SELECT enabled,plan FROM shops WHERE shop=$1',shop)
    requireValue(tenant?.enabled,403)
    try{
      await q('INSERT INTO assertion_uses VALUES($1,to_timestamp($2))',digest(JSON.stringify([claims.iss,claims.jti])),claims.exp)
    }catch(e){if(e.code==='23505')requireValue(false,401);throw e}
    if(invitation!==undefined){
      requireValue(typeof invitation==='string'&&invitation.length===64)
      const [row]=await q('DELETE FROM invitations WHERE shop=$1 AND subject=$2 AND digest=$3 AND expires>clock_timestamp() RETURNING access',shop,subject,digest(invitation))
      requireValue(row,403)
      const [seats]=await q('SELECT count(*) AS n FROM members WHERE shop=$1 AND enabled',shop)
      requireValue(+seats.n<(tenant.plan==='retail'?50:5),403)
      if(row.access!=='owner')requireValue((await q("SELECT 1 FROM members WHERE shop=$1 AND enabled AND access='owner'",shop)).length,403)
      await q(`INSERT INTO members(shop,subject,access,enabled) VALUES($1,$2,$3,true)
        ON CONFLICT(shop,subject) DO UPDATE SET enabled=true,generation=members.generation+1
        WHERE NOT members.enabled AND members.access=excluded.access`,shop,subject,row.access)
      await log('accept '+row.access,subject)
    }
    requireValue((await q('SELECT 1 FROM members WHERE shop=$1 AND subject=$2 AND enabled',shop,subject)).length,403)
    return subject
  })
}
module.exports={operator,identity,requireValue,digest}
