'use strict'
// Private operator CLI, never part of the web server. Does not accept credentials via argv.
const tls=require('node:tls'),{Pool}=require('pg')
const {databaseOptions}=require('./gateway.cjs'),{operator}=require('./control.cjs'),{postgres}=require('./service.cjs')
async function main(){
 const e=process.env,host=e.DUI_STAGING_DB_HOST||'',database=e.DUI_STAGING_DB_NAME||''
 if(e.DUI_STAGING_ONLY!=='synthetic'||!/^dui_staging_[a-z0-9_]{1,35}$/.test(database)||!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.neon\.tech$/.test(host)||host.includes('-pooler.')||
    !e.DUI_OPERATOR_PASSWORD||e.DUI_OPERATOR_PASSWORD.length<20||!e.DUI_ISSUER?.startsWith('https://'))throw Error('Staging operator declined')
 const pool=new Pool({...databaseOptions({host,database,user:'dui_staging_operator',password:e.DUI_OPERATOR_PASSWORD,ca:tls.getCACertificates('default').join('\n')}),max:1})
 try{
   const c=await pool.connect()
   try{
     if(!c.connection.stream.encrypted||!c.connection.stream.authorized)throw Error('TLS declined')
     const {rows:[r]}=await c.query(`SELECT current_user AS "user",current_database() AS db,
       p.rolsuper OR p.rolcreaterole OR p.rolcreatedb OR p.rolbypassrls OR p.rolreplication OR p.rolinherit AS elevated,
       ARRAY(SELECT a.rolname FROM pg_auth_members m JOIN pg_roles a ON a.oid=m.roleid WHERE m.member=p.oid) AS members
       FROM pg_roles p WHERE p.rolname=current_user`)
     if(r.user!=='dui_staging_operator'||r.db!==database||r.elevated||r.members.length!==1||r.members[0]!=='dui_operator')throw Error('Operator role declined')
   }finally{c.release(true)}
   const control=operator(postgres(pool),e.DUI_ISSUER)
   const [action,...args]=process.argv.slice(2)
   if(!process.stdout.isTTY)throw Error('Invitation output requires a private interactive terminal')
   let result
   if(action==='provision'&&args.length===2&&args[0].startsWith('Synthetic '))result=await control.provision(args[0],args[1])
   else if(action==='invite'&&args.length===3)result={invitation:await control.invite(...args)}
   else if(action==='revoke'&&args.length===2)await control.revoke(...args)
   else if(action==='suspend'&&args.length===1)await control.suspend(args[0])
   else throw Error('Use provision, invite, revoke or suspend in an isolated staging project')
   // Invitation is displayed only to the local operator. Do not copy it to logs, chat or URL.
   if(result)console.log(JSON.stringify(result))
 }finally{await pool.end()}
}
if(require.main===module)main().catch(()=>{console.error('Staging operator request declined');process.exitCode=1})
