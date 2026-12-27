'use strict'
// Synthetic catalog migration rehearsal only. No caller-supplied snapshots or files.
const pos=require('../store'),commands=require('../commands.cjs'),records=require('./records.cjs')
const {createHash}=require('node:crypto')
async function rehearse(transaction,shop,login,confirm){
  const actor={role:'owner',login,till:'Main'}
  const products=pos.read(null,true).products.map(({name,sku,category,variant,price,stock})=>({name,sku,category,variant,price,stock}))
  return transaction(async c=>{
    const q=async(sql,...args)=>(await c.query(sql,args)).rows
    await q('SET LOCAL ROLE dui_runtime')
    await q("SELECT set_config('dui.shop',$1,true)",shop)
    await q('SET LOCAL search_path=pg_catalog,dui')
    const [tenant]=await q('SELECT * FROM shops WHERE shop=$1 AND enabled FOR UPDATE',shop)
    if(!tenant||!(await q("SELECT subject FROM members WHERE shop=$1 AND subject=$2 AND access='owner' AND enabled",shop,login)).length)throw Error('Fixture unavailable')
    const s=await records.load(q,tenant,actor)
    const before=structuredClone(s)
    commands.apply(s,actor,{action:'catalog',products})
    const fingerprint=createHash('sha256').update(JSON.stringify([shop,tenant.revision,products])).digest('hex')
    const preview={fingerprint,added:products.length,units:products.reduce((n,p)=>n+p.stock,0)}
    if(!confirm)return preview
    if(confirm!==fingerprint)throw Error('Preview changed')
    await q('SAVEPOINT rehearsal')
    await records.save(q,shop,before,s)
    const loaded=await records.load(q,tenant,actor)
    if(loaded.products.length!==s.products.length||loaded.stockMovements.length!==s.stockMovements.length)throw Error('Count mismatch')
    await q('ROLLBACK TO SAVEPOINT rehearsal')
    const after=await records.load(q,tenant,actor)
    require('node:assert/strict').deepEqual(structuredClone(after),before)
    return {...preview,rolledBack:true}
  })
}
module.exports={rehearse}
