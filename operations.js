// Commands have no DOM or persistence dependencies. Callers commit a working copy.
const Operations=(()=>{
  const cents=v=>Math.round(v*100)
  const check=(ok,msg='Check the entered values')=>{if(!ok)throw Error(msg)}
  const amount=(v,zero=false)=>Number.isFinite(v)&&v>=(zero?0:.01)&&v<=1e12&&cents(v)/100===v
  const count=v=>Number.isSafeInteger(v)&&v>0&&v<=1000000
  const text=v=>typeof v==='string'&&v.trim()&&v.length<=160
  const stamp=s=>({id:crypto.randomUUID(),createdAt:new Date().toISOString(),staff:s.settings.staff})
  const current=s=>s.shifts.find(x=>!x.closedAt&&(x.till||'Main')===(s.till||'Main'))
  const low=p=>!p.archived&&p.stock<=(p.reorder??5)
  const remaining=o=>o.items.map((item,index)=>o.refundedAt?0:item.quantity-(o.refunds||[]).reduce((n,r)=>n+r.quantities[index],0))
  const returned=o=>o.refundedAt?o.total:(o.refunds||[]).reduce((n,r)=>n+cents(r.total),0)/100
  // Allocate by cumulative gross value. Rounding the endpoints makes split returns telescope.
  function quote(o,quantities=remaining(o)){
    check(!o.refundedAt,'Order already refunded')
    const left=remaining(o)
    check(Array.isArray(quantities)&&quantities.length===left.length&&quantities.some(q=>q>0))
    const basis=BigInt(cents(o.subtotal))
    const portion=(v,x)=>basis?Number((BigInt(cents(v))*BigInt(x)+basis/2n)/basis):0
    let offset=0,subtotal=0,discount=0,tax=0
    const items=[]
    o.items.forEach((item,i)=>{
      const q=quantities[i],price=cents(item.price)
      check(Number.isSafeInteger(q)&&q>=0&&q<=left[i],'Check refundable quantities')
      const start=offset+(item.quantity-left[i])*price,end=start+q*price
      offset+=price*item.quantity
      if(!q)return
      subtotal+=q*price
      const allocated=x=>x-portion(o.discount||0,x)
      const taxable=BigInt(cents(o.subtotal)-cents(o.discount||0))
      const taxAt=x=>taxable?Number((BigInt(cents(o.tax))*BigInt(allocated(x))+taxable/2n)/taxable):0
      discount+=portion(o.discount||0,end)-portion(o.discount||0,start)
      tax+=taxAt(end)-taxAt(start)
      items.push({...item,quantity:q})
    })
    check(BigInt(offset)===basis)
    return {quantities:[...quantities],items,subtotal:subtotal/100,discount:discount/100,tax:tax/100,total:(subtotal-discount+tax)/100}
  }
  function move(s,p,quantity,note){
    check(Number.isSafeInteger(p.stock+quantity)&&p.stock+quantity>=0)
    p.stock+=quantity
    s.stockMovements.unshift({...stamp(s),productId:p.id,productName:p.name,quantity,note})
  }
  function refund(s,id,quantities){
    const o=s.sales.find(x=>x.id===id)
    check(o,'Unknown order')
    const r={...stamp(s),...quote(o,quantities),shiftId:current(s)?.id??null}
    for(const i of r.items){
      const p=s.products.find(p=>p.id===i.id)
      if(p&&!i.scanOnly)move(s,p,i.quantity,'Refund '+o.id)
    }
    ;(o.refunds??=[]).push(r)
    if(remaining(o).every(q=>q===0))o.refundedAt=r.createdAt
    return r
  }
  function drawer(s,shift=current(s)){
    check(shift,'Open a shift first')
    if(s.remoteCashier&&shift.summary)return shift.summary
    let sales=0,refunds=0,changes=0
    for(const o of s.sales){
      if(o.paymentMethod!=='Cash')continue
      if(o.shiftId===shift.id)sales+=cents(o.total)
      for(const r of o.refunds||[])if(r.shiftId===shift.id)refunds+=cents(r.total)
    }
    for(const m of shift.moves)changes+=(m.direction==='In'?1:-1)*cents(m.amount)
    const expected=cents(shift.opening)+sales-refunds+changes
    check(Number.isSafeInteger(expected))
    return {sales:sales/100,refunds:refunds/100,changes:changes/100,expected:expected/100,
      discrepancy:shift.closedAt?(cents(shift.counted)-expected)/100:null}
  }
  const categories=['Rent','Payroll','Utilities','Transport','Supplies','Other']
  function command(s,type,d){
    const row=stamp(s),shift=current(s)
    switch(type){
      case 'openShift':
        check(!shift&&amount(d.amount,true))
        s.shifts.unshift({...row,till:s.till||'Main',opening:d.amount,moves:[]});break
      case 'cashMove':
        check(shift&&amount(d.amount)&&text(d.note)&&['In','Out'].includes(d.direction))
        shift.moves.push({...row,amount:d.amount,direction:d.direction,note:d.note});break
      case 'closeShift':
        check(shift&&amount(d.amount,true))
        drawer(s,shift)
        Object.assign(shift,{closedAt:row.createdAt,closedBy:row.staff,counted:d.amount});break
      case 'expense':
        check(amount(d.amount)&&categories.includes(d.category)&&text(d.note))
        s.expenses.unshift({...row,amount:d.amount,category:d.category,note:d.note});break
      case 'supplier':
        check(text(d.name)&&(!d.contact||text(d.contact))&&!s.suppliers.some(x=>x.name.toLowerCase()===d.name.toLowerCase()))
        s.suppliers.push({...row,name:d.name,contact:d.contact||''});break
      case 'purchase':{
        const p=s.products.find(p=>p.id===d.productId&&!p.archived)
        check(p&&s.suppliers.some(x=>x.id===d.supplierId)&&count(d.quantity)&&amount(d.cost,true)&&Number.isSafeInteger(cents(d.cost)*d.quantity))
        s.purchases.unshift({...row,supplierId:d.supplierId,productId:p.id,quantity:d.quantity,cost:d.cost,receipts:[]});break
      }
      case 'receivePO':{
        const po=s.purchases.find(x=>x.id===d.id)
        check(po&&count(d.quantity)&&d.quantity<=outstanding(po),'Check outstanding quantity')
        const p=s.products.find(x=>x.id===po.productId&&!x.archived)
        check(p,'Restore the product first')
        move(s,p,d.quantity,'PO '+po.id.slice(0,8))
        po.receipts.push({...row,quantity:d.quantity})
        p.unitCost=po.cost;break
      }
      default: throw Error('Unknown operation')
    }
    return row.id
  }
  const outstanding=po=>po.quantity-po.receipts.reduce((n,r)=>n+r.quantity,0)
  function importProducts(s,rows){
    check(Array.isArray(rows)&&rows.length&&rows.length<=1000)
    const seen=new Set(s.products.map(p=>p.sku.toLowerCase()))
    const additions=rows.map(p=>{
      check(p&&[p.name,p.sku,p.category].every(text)&&p.sku.length<=48&&p.name.length<=70&&p.category.length<=32)
      const sku=p.sku.trim().toLowerCase()
      check(!seen.has(sku)&&amount(p.price,true)&&(p.unitCost==null||amount(p.unitCost,true)),'Check duplicate SKUs and prices')
      seen.add(sku)
      check((p.stock===0||count(p.stock))&&(p.reorder==null||p.reorder===0||count(p.reorder))&&(!p.variant||text(p.variant)))
      return {id:crypto.randomUUID(),sku:p.sku.trim(),name:p.name.trim(),category:p.category.trim(),price:p.price,
        variant:p.variant||'',unitCost:p.unitCost??null,reorder:p.reorder??5,stock:p.stock}
    })
    s.products.push(...additions)
    for(const p of additions)if(p.stock)s.stockMovements.unshift({...stamp(s),productId:p.id,productName:p.name,quantity:p.stock,note:'Catalog import'})
  }
  function validate(s){
    const record=r=>text(r.id)&&text(r.staff)&&Number.isFinite(Date.parse(r.createdAt))
    for(const rows of [s.expenses,s.shifts,s.purchases,s.suppliers]){
      check(Array.isArray(rows)&&rows.every(record)&&new Set(rows.map(x=>x.id)).size===rows.length)
    }
    const open=s.shifts.filter(x=>!x.closedAt)
    check(open.length===new Set(open.map(x=>x.till||'Main')).size)
    for(const x of s.shifts){
      check(amount(x.opening,true)&&Array.isArray(x.moves)&&x.moves.every(m=>record(m)&&amount(m.amount)&&text(m.note)&&['In','Out'].includes(m.direction)))
      if(x.closedAt)check(amount(x.counted,true)&&Number.isFinite(Date.parse(x.closedAt)))
    }
    check(s.expenses.every(e=>amount(e.amount)&&text(e.note)&&categories.includes(e.category)))
    check(s.suppliers.every(x=>text(x.name)&&(!x.contact||text(x.contact))))
    for(const po of s.purchases)check(count(po.quantity)&&amount(po.cost,true)&&Array.isArray(po.receipts)&&po.receipts.every(r=>record(r)&&count(r.quantity))&&outstanding(po)>=0&&s.products.some(p=>p.id===po.productId)&&s.suppliers.some(x=>x.id===po.supplierId))
    for(const p of s.products)check(p.reorder==null||p.reorder===0||count(p.reorder))
    for(const o of s.sales){
      if(o.refunds==null)continue
      check(Array.isArray(o.refunds))
      const replay={...o,refundedAt:null,refunds:[]}
      for(const r of o.refunds){
        check(record(r))
        const expected=quote(replay,r.quantities)
        check(['subtotal','discount','tax','total'].every(k=>r[k]===expected[k]))
        r.items=expected.items
        replay.refunds.push(r)
      }
      check(!!o.refundedAt===remaining(replay).every(q=>q===0))
    }
    return s
  }
  return {command,drawer,current,refund,quote,returned,remaining,low,outstanding,importProducts,categories,validate,move}
})()
if(typeof module!=='undefined')module.exports=Operations
