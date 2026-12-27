'use strict'
const pos=require('../store'),ops=require('../operations')
const iso=x=>x==null?null:new Date(x).toISOString()
const money=x=>x==null?null:Number(x)/100
const cents=x=>x==null?null:pos.cents(x)
const stamp=r=>({id:r.id,createdAt:iso(r.created),staff:r.subject})
const index=rows=>new Map(rows.map(x=>[x.id,x]))
async function load(q,t,actor){
  const s=pos.read(null,false)
  const rows=(table,order='created DESC')=>q('SELECT * FROM '+table+' WHERE shop=$1 ORDER BY '+order,t.shop)
  Object.defineProperty(s,'till',{value:actor.till})
  Object.assign(s.settings,{name:t.name,staff:actor.login,timeZone:t.zone,taxRate:money(t.tax_bps),qrBaseUrl:t.qr,manualRate:t.manual_rate==null?null:Number(t.manual_rate)})
  s.products=(await rows('products','sku')).map(p=>({id:p.id,name:p.name,sku:p.sku,variant:p.variant,category:p.category,
    image:p.image,price:money(p.price),unitCost:money(p.cost),stock:p.stock,reorder:p.reorder,archived:!p.active}))
  s.shifts=(await rows('shifts','opened DESC')).map(x=>({id:x.id,createdAt:iso(x.opened),staff:x.subject,till:x.till,opening:money(x.opening),
    closedAt:iso(x.closed),closedBy:x.closed_by,counted:money(x.counted),moves:[]}))
  const shifts=index(s.shifts)
  for(const x of await rows('cash_entries','created'))shifts.get(x.shift_id).moves.push({...stamp(x),amount:money(x.amount),note:x.note,direction:x.direction})
  s.stockMovements=(await rows('movements')).map(x=>({...stamp(x),productId:x.product,productName:x.label,quantity:x.quantity,note:x.note}))
  s.expenses=(await rows('expenses')).map(x=>({...stamp(x),category:x.category,amount:money(x.amount),note:x.note}))
  s.suppliers=(await rows('suppliers','name')).map(x=>({...stamp(x),name:x.name,contact:x.contact}))
  s.purchases=(await rows('purchases')).map(x=>({...stamp(x),productId:x.product,supplierId:x.supplier,cost:money(x.cost),quantity:x.quantity,receipts:[]}))
  const orders=index(s.purchases)
  for(const x of await rows('deliveries','created'))orders.get(x.purchase).receipts.push({...stamp(x),quantity:x.quantity})
  s.held=(await rows('tickets')).map(x=>({id:x.id,createdAt:iso(x.created),operator:x.subject,till:x.till,customer:x.customer,note:x.note,unit:x.unit,discount:money(x.discount),items:[]}))
  const tickets=index(s.held)
  for(const x of await rows('ticket_lines','position'))tickets.get(x.ticket).items.push({id:x.product,quantity:x.quantity})
  const items=new Map()
  for(const x of await rows('lines','position')){
    if(!items.has(x.event_id))items.set(x.event_id,[])
    items.get(x.event_id).push({id:x.product,name:x.name,sku:x.sku,variant:x.variant||'',price:money(x.price),unitCost:money(x.cost),quantity:x.quantity})
  }
  const sales=new Map()
  for(const x of await rows('events',"kind DESC,created,id")){
    const row={...stamp(x),shiftId:x.shift_id,items:items.get(x.id),subtotal:money(x.subtotal),discount:money(x.discount),tax:money(x.tax),total:money(x.total)}
    if(x.kind==='sale'){
      const sale={...row,till:shifts.get(x.shift_id).till,store:x.shop_name||t.name,customer:x.customer,note:x.note,
        paymentMethod:x.method,received:money(x.tender),change:money(Number(x.tender)-Number(x.total)),exchangeRate:x.rate==null?null:Number(x.rate),
        taxRate:money(x.tax_bps),refunds:[]}
      sales.set(x.id,sale)
      s.sales.push(sale)
    }else{
      const sale=sales.get(x.original)
      row.quantities=sale.items.map(p=>row.items.find(r=>r.id===p.id)?.quantity||0)
      sale.refunds.push(row)
      if(ops.remaining(sale).every(n=>n===0))sale.refundedAt=row.createdAt
    }
  }
  return s
}

// Only internal constant table names are interpolated. Each write runs under the shop row lock.
async function save(q,shop,before,s){
  const insert=(table,...values)=>q('INSERT INTO '+table+' VALUES('+[shop,...values].map((_,i)=>'$'+(i+1)).join(',')+')',shop,...values)
  const append=async(table,old,next,fields)=>{
    const known=index(old)
    for(const x of next)if(!known.has(x.id))await insert(table,x.id,x.staff,x.createdAt,...fields(x))
  }
  const cfg=s.settings
  if(JSON.stringify(before.settings)!==JSON.stringify(cfg))await q('UPDATE shops SET name=$2,zone=$3,tax_bps=$4,qr=$5,manual_rate=$6 WHERE shop=$1',shop,cfg.name,cfg.timeZone,cents(cfg.taxRate),cfg.qrBaseUrl,cfg.manualRate)
  const products=index(before.products)
  for(const p of s.products){
    const old=products.get(p.id)
    if(JSON.stringify(old)===JSON.stringify(p))continue
    const values=[p.id,p.sku,p.name,cents(p.price),cents(p.unitCost),p.stock,!p.archived,p.category,p.variant||'',p.image||null,p.reorder??5]
    if(!old)await insert('products',...values)
    else{
      const changed=await q(`UPDATE products SET sku=$3,name=$4,price=$5,cost=$6,stock=$7,active=$8,category=$9,variant=$10,image=$11,reorder=$12
        WHERE shop=$1 AND id=$2 AND stock=$13 RETURNING id`,shop,...values,old.stock)
      if(!changed.length)throw Object.assign(Error('Stock changed'),{status:409})
    }
  }
  const shifts=index(before.shifts)
  for(const x of s.shifts){
    const old=shifts.get(x.id)
    if(!old)await insert('shifts',x.id,x.till,x.staff,x.createdAt,cents(x.opening),null,null,null)
    else if(!old.closedAt&&x.closedAt)await q('UPDATE shifts SET closed=$3,counted=$4,closed_by=$5 WHERE shop=$1 AND id=$2',shop,x.id,x.closedAt,cents(x.counted),x.closedBy)
    await append('cash_entries',old?.moves||[],x.moves,m=>[x.id,m.direction,cents(m.amount),m.note])
  }
  await append('movements',before.stockMovements,s.stockMovements,x=>[x.productId,x.productName,x.quantity,x.note])
  await append('expenses',before.expenses,s.expenses,x=>[x.category,cents(x.amount),x.note])
  await append('suppliers',before.suppliers,s.suppliers,x=>[x.name,x.contact])
  await append('purchases',before.purchases,s.purchases,x=>[x.supplierId,x.productId,x.quantity,cents(x.cost)])
  const orders=index(before.purchases)
  for(const x of s.purchases)await append('deliveries',orders.get(x.id)?.receipts||[],x.receipts,r=>[x.id,r.quantity])
  const tickets=index(before.held)
  for(const x of s.held){
    if(tickets.delete(x.id))continue
    await insert('tickets',x.id,x.operator,x.createdAt,x.till,x.customer,x.note,x.unit,cents(x.discount))
    for(const [i,p] of x.items.entries())await insert('ticket_lines',x.id,p.id,i,p.quantity)
  }
  for(const id of tickets.keys())await q('DELETE FROM tickets WHERE shop=$1 AND id=$2',shop,id)
  const ordersBefore=index(before.sales)
  let event=null
  for(const sale of s.sales){
    const old=ordersBefore.get(sale.id)
    const records=old?(sale.refunds||[]).slice(old.refunds.length):[sale]
    for(const r of records){
      event=r.id
      await q(`INSERT INTO events VALUES($1,$2,$3,$4,$5,$6,$7,$8,($8::timestamptz AT TIME ZONE $9)::date,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
        shop,r.id,r.staff,r.shiftId,old?sale.id:null,old?'refund':'sale',sale.paymentMethod,r.createdAt,cfg.timeZone,
        cents(r.subtotal),cents(r.discount),cents(r.tax),cents(r.total),cents(r.received??r.total),r.customer||'',r.note||'',sale.store,sale.exchangeRate,cents(sale.taxRate??cfg.taxRate))
      for(const [i,p] of r.items.entries())await insert('lines',r.id,i,p.id,p.sku,p.name,p.quantity,cents(p.price),cents(p.unitCost),p.variant||'')
    }
  }
  return event
}
module.exports={load,save}
