'use strict'
const DuiSession=(()=>{
  let identity=null
  const expired=()=>{identity=null}
  async function post(route,data){
    const res=await fetch(route,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(12000),body:JSON.stringify(data)})
    if(!res.ok)throw Object.assign(Error('Request declined. Check your sign-in and retry.'),{status:res.status,offline:res.status>=500})
    return res.json()
  }
  async function request(action,payload={}){
    if(action==='login'){
      const params=new URLSearchParams(location.search)
      const {location:next}=await post('/auth/start',{action,store:payload.store,till:payload.till,invitation:payload.invitation||undefined,sku:params.get('sku')||undefined})
      if(!next.startsWith('https://'))throw Error('Invalid sign-in URL')
      window.location.assign(next)
      return new Promise(()=>{})
    }
    if(!identity)throw Object.assign(Error('Sign in again'),{status:401})
    const data=await post('/api',{...payload,action,store:identity.store,sessionTag:identity.sessionTag})
    if(action==='workspace')identity=data
    if(action==='logout')expired()
    return data
  }
  async function resume(){
    try{identity=await post('/auth/session',{action:'resume'});return identity}
    catch(e){if(e.status===401)return null;throw e}
  }
  async function checksum(value){
    const b=new TextEncoder().encode(JSON.stringify(value))
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('')
  }
  return {request,resume,checksum,expired}
})()
