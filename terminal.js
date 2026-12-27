'use strict'
// Only served by the authenticated entry point. No business records or credentials in web storage.
const DuiSession=(()=>{
  let identity=null
  const expired=()=>{identity=null}
  async function request(action,payload={}){
    const data={...payload,action}
    if(identity&&action!=='login'){
      data.store=identity.store
      data.sessionTag=identity.sessionTag
    }
    let res
    try{
      res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
        credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(12000),body:JSON.stringify(data)})
    }catch{throw Object.assign(Error('Connection interrupted'),{offline:true})}
    if(!res.ok){
      const messages={400:'Review the submitted details.',401:action==='login'?'Check the business, login and password.':'Your session has expired. Sign in again.',403:'Access denied. Check your role or store access.',409:'The store changed. Review the latest records before submitting again.',429:'Too many requests. Wait one minute and try again.'}
      const error=await res.json().catch(()=>({}))
      throw Object.assign(Error(error.message||messages[res.status]||'Request failed'),{status:res.status,offline:res.status>=500})
    }
    let result
    try{result=await res.json()}catch{throw Object.assign(Error('Response interrupted'),{offline:true})}
    if(action==='login'||action==='workspace')identity=result
    if(action==='logout')expired()
    return result
  }
  async function checksum(value){
    const bytes=new TextEncoder().encode(JSON.stringify(value))
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
  }
  return {request,checksum,expired}
})()
