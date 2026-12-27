'use strict'
// Table identifiers and JSON field names are private constants. All record values use bindings.
const pos=require('./store')
const collections=['products','suppliers','shifts','expenses','purchases','held','stockMovements','sales']
const children=[
  ['sales','items','sale_lines'],['sales','refunds','refund_records'],
  ['shifts','moves','cash_entries'],['purchases','receipts','deliveries'],['held','items','held_lines']
]
const fields={
  products:"sku TEXT GENERATED ALWAYS AS (lower(json_extract(body,'$.sku'))) STORED, stock INTEGER GENERATED ALWAYS AS (json_extract(body,'$.stock')) STORED CHECK(stock>=0), UNIQUE(store,sku),",
  sales:"total_cents INTEGER GENERATED ALWAYS AS (round(json_extract(body,'$.total')*100)) STORED CHECK(total_cents>=0),",
  shifts:"till TEXT GENERATED ALWAYS AS (coalesce(json_extract(body,'$.till'),'Main')) STORED,"
}
function repository(db){
  function load(store){
    const row=db.prepare('SELECT body FROM shop_settings WHERE store=?').get(store)
    if(!row)throw Error('Missing tenant')
    const data=JSON.parse(row.body)
    for(const name of collections){
      const records=db.prepare('SELECT id,body FROM '+name+' WHERE store=? ORDER BY position').all(store)
      const byId=new Map(records.map(r=>[r.id,JSON.parse(r.body)]))
      for(const [,field,table] of children.filter(([parent])=>parent===name)){
        for(const r of db.prepare('SELECT parent,body FROM '+table+' WHERE store=? ORDER BY parent,position').all(store)){
          byId.get(r.parent)[field].push(JSON.parse(r.body))
        }
      }
      data[name]=[...byId.values()]
    }
    return pos.read(JSON.stringify(data),false)
  }
  function save(store,data){
    const root={...data}
    for(const name of collections){
      delete root[name]
      const records=data[name]
      const tables=children.filter(([parent])=>parent===name)
      const bodies=new Map(db.prepare('SELECT id,position,body FROM '+name+' WHERE store=?').all(store).map(r=>[r.id,r]))
      const upsert=db.prepare('INSERT INTO '+name+'(store,id,position,body) VALUES(?,?,?,?) ON CONFLICT(store,id) DO UPDATE SET position=excluded.position,body=excluded.body')
      const drop=db.prepare('DELETE FROM '+name+' WHERE store=? AND id=?')
      const seen=new Set()
      records.forEach((record,position)=>{
        const id=record.id||('legacy-'+position)
        if(seen.has(id))throw Error('Duplicate record')
        seen.add(id)
        const value={...record}
        for(const [,field] of tables)if(value[field])value[field]=[]
        const body=JSON.stringify(value),old=bodies.get(id)
        if(old?.body!==body||old.position!==position)upsert.run(store,id,position,body)
        bodies.delete(id)
        for(const [,field,table] of tables){
          const rows=record[field]||[]
          const previous=db.prepare('SELECT body FROM '+table+' WHERE store=? AND parent=? ORDER BY position').all(store,id)
          if(previous.length===rows.length&&previous.every((r,i)=>r.body===JSON.stringify(rows[i])))continue
          db.prepare('DELETE FROM '+table+' WHERE store=? AND parent=?').run(store,id)
          const insert=db.prepare('INSERT INTO '+table+' VALUES(?,?,?,?)')
          rows.forEach((r,i)=>insert.run(store,id,i,JSON.stringify(r)))
        }
      })
      for(const id of bodies.keys())drop.run(store,id)
    }
    db.prepare('INSERT INTO shop_settings VALUES(?,?) ON CONFLICT(store) DO UPDATE SET body=excluded.body').run(store,JSON.stringify(root))
  }
  return {load,save}
}
function upgrade(db){
  db.exec('BEGIN IMMEDIATE')
  try{
    db.exec(`CREATE TABLE shop_settings(store TEXT PRIMARY KEY REFERENCES stores(id),body TEXT CHECK(json_valid(body)));
      CREATE TABLE requests(store TEXT REFERENCES stores(id),actor TEXT,till TEXT,request TEXT,signature TEXT,response TEXT,PRIMARY KEY(store,actor,till,request));`)
    for(const name of collections)db.exec('CREATE TABLE '+name+'(store TEXT NOT NULL REFERENCES stores(id),id TEXT NOT NULL,position INTEGER NOT NULL,body TEXT NOT NULL CHECK(json_valid(body)),'+(fields[name]||'')+'PRIMARY KEY(store,id))')
    for(const [parent,,name] of children)db.exec('CREATE TABLE '+name+'(store TEXT,parent TEXT,position INTEGER,body TEXT NOT NULL CHECK(json_valid(body)),PRIMARY KEY(store,parent,position), FOREIGN KEY(store,parent) REFERENCES '+parent+'(store,id) ON DELETE CASCADE)')
    db.exec("CREATE UNIQUE INDEX open_till ON shifts(store,till) WHERE json_extract(body,'$.closedAt') IS NULL")
    const repo=repository(db)
    for(const row of db.prepare('SELECT id,snapshot FROM stores').all()){
      const state=pos.read(row.snapshot,false)
      repo.save(row.id,state)
      require('node:assert/strict').deepEqual(repo.load(row.id),state)
      db.prepare("UPDATE stores SET snapshot='{}' WHERE id=?").run(row.id)
    }
    db.exec('PRAGMA user_version=3; COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
}
function dbSafeReset(db,store){
  // Only during an explicitly verified replacement, in the enclosing write transaction.
  for(const name of collections)db.prepare('DELETE FROM '+name+' WHERE store=?').run(store)
  db.prepare('DELETE FROM requests WHERE store=?').run(store)
}
module.exports={repository,upgrade,dbSafeReset}
