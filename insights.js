// Local civil dates, half-open intervals. Never add 24 hours across DST.
const Insights = (() => {
  const periods=['Today','Yesterday','Last 7 days','Last 30 days','This week','Last week','This month','Last month','All time']
  function bounds(period, now=new Date(), previous=false){
    const date=(offset,month=0,day=now.getDate())=>new Date(now.getFullYear(),now.getMonth()+month,day+offset)
    const monday=-(now.getDay()+6)%7
    const back=Number(previous)
    switch(period){
      case 'All time': return [-Infinity,date(1)]
      case 'This month': case 'Last month': {
        const m=-(period==='Last month'?1:0)-back
        return [date(0,m,1),m===0?date(1):date(0,m+1,1)]
      }
      case 'This week': case 'Last week': {
        const w=(period==='Last week'?1:0)+back
        return [date(monday-7*w),date(w?monday-7*w+7:1)]
      }
      default:{
        const days=period==='Last 7 days'?7:period==='Last 30 days'?30:1
        const end=(period==='Yesterday'?0:1)-days*back
        return [date(end-days),date(end)]
      }
    }
  }
  const zones=new Map()
  function clock(s,input=new Date()){
    const zone=s.settings?.timeZone
    if(!zone)return new Date(input)
    if(!zones.has(zone))zones.set(zone,new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'numeric',day:'numeric',timeZone:zone}))
    const parts=Object.fromEntries(zones.get(zone).formatToParts(new Date(input)).map(p=>[p.type,p.value]))
    return new Date(+parts.year,+parts.month-1,+parts.day,12)
  }
  function summarize(store,range){
    const includes=value=>{
      if(!value||!Number.isFinite(Date.parse(value)))return false
      const time=+clock(store,value)
      return time>=range[0]&&time<range[1]
    }
    const cents=n=>Math.round(n*100)
    const paid=[], counts=new Map()
    let revenue=0,cost=0,units=0,missing=0,refunds=0,returns=0,returnedUnits=0
    function book(event,sign){
      revenue+=sign*(cents(event.total)-cents(event.tax))
      for(const item of event.items){
        if(sign===1){
          units+=item.quantity
          const row=counts.get(item.id)||{id:item.id,name:item.name,sku:item.sku,count:0}
          row.count+=item.quantity
          counts.set(item.id,row)
        }else returnedUnits+=item.quantity
        if(Number.isFinite(item.unitCost)&&item.unitCost>=0)cost+=sign*cents(item.unitCost)*item.quantity
        else missing+=item.quantity
      }
    }
    for(const sale of store.sales){
      if(includes(sale.createdAt)){paid.push(sale);book(sale,1)}
      const events=sale.refundedAt&&sale.refunds?.length===1?[{...sale.refunds[0],createdAt:sale.refundedAt}]:sale.refunds?.length?sale.refunds:sale.refundedAt?[{...sale,createdAt:sale.refundedAt}]:[]
      for(const r of events)if(includes(r.createdAt)){
        refunds+=cents(r.total);returns++;book(r,-1)
      }
    }
    const ledger=(store.expenses||[]).filter(e=>includes(e.createdAt))
    const expenses=ledger.reduce((n,e)=>n+cents(e.amount),0)
    const movement=(store.stockMovements||[]).filter(m=>includes(m.createdAt)).reduce((n,m)=>n+m.quantity,0)
    const shifts=(store.shifts||[]).filter(x=>includes(x.createdAt))
    return {paid,orders:paid.length,units,revenue:revenue/100,profit:missing?null:(revenue-cost)/100,
      cogs:missing?null:cost/100,expenses:expenses/100,expenseCount:ledger.length,net:missing||!ledger.length?null:(revenue-cost-expenses)/100,
      shifts,movement,returnedUnits,missing,refunds:refunds/100,returns,best:[...counts.values()].sort((a,b)=>b.count-a.count)}
  }
  function trend(store,now=clock(store)){
    return Array.from({length:7},(_,i)=>{
      const start=new Date(now.getFullYear(),now.getMonth(),now.getDate()-6+i)
      const end=new Date(start);end.setDate(end.getDate()+1)
      const {revenue,movement,orders}=summarize(store,[start,end])
      return {start,revenue,movement,orders}
    })
  }
  // Unknown qualifiers can change the scope (e.g. a product name or a payment method).
  const words=new Set(`what whats which where how much many is are was were has have had does do did it
    the our your my we i me this a an of for to in on over within during and or please can you tell show give
    get see list check report about look up total totals store shop business made make money earn earned
    revenue sales sale income turnover sell sold selling sellers seller gross profit profits net orders order
    transactions transaction items item unit units products product best top most popular refunds refund refunded
    returns return returned current currently low stock out restock running needs need should be reordered
    compare comparison compared comparing change changed growth difference vs versus with against between
    today yesterday last past previous days day one week month weekly monthly all time ever so far now period
    expenses expense spent spend cogs goods cost costs of operating estimated shift shifts summary drawer movement inventory trend trends stock change recorded opening closed
    s dui 1 7 30 a an were doing perform performed performance us vs give got sold sells sell restocking available`.split(/\s+/))
  function query(question,fallback='Last 7 days'){
    const q=question.toLowerCase().trim().replace(/-/g,' ')
    if((q.match(/[a-z0-9]+/g)||[]).some(word=>!words.has(word)))return null
    if(/\b(?:7|30)\b(?!\s*days?\b)|\b1\b(?!\s*(week|month)\b)|\bnet (sales|income)\b|\bgross sales\b/.test(q))return null
    if(/trend/.test(q)){
      if(/month|today|yesterday|30|this week|last week/.test(q))return null
      if(/stock|inventory/.test(q))return {trend:'movement'}
      if(/sales|revenue/.test(q))return {trend:'revenue'}
      return null
    }
    if(/low[- ]?stock|out of stock|restock|running low|လက်ကျန်နည်း/.test(q))return {stock:true,empty:q.includes('out of stock')}
    const compare=/compar|versus|\bvs\b|change|difference|growth|နှိုင်း/.test(q)
    const time=[
      [/today|ယနေ့/,'Today'],[/yesterday|မနေ့/,'Yesterday'],
      [/this week|ဒီအပတ်/,'This week'],[/(last|previous) week\b|ပြီးခဲ့သည့်အပတ်/,'Last week'],
      [/this month|ဒီလ/,'This month'],[/(last|previous) month\b|ပြီးခဲ့သည့်လ/,'Last month'],
      [/30\s*days?|one month|past month|1 month|monthly|ရက် ၃၀/,'Last 30 days'],
      [/7\s*days?|one week|past week|1 week|weekly|ရက် ၇/,'Last 7 days'],[/all time|ever\b/,'All time']
    ].filter(([pattern])=>pattern.test(q)).sort(([a],[b])=>q.search(a)-q.search(b)).map(([,p])=>p)
    const metrics=[]
    if(/revenue|income|sales?\b|sells?\b|sold|turnover|ဝင်ငွေ|ရောင်းအား/.test(q))metrics.push('revenue')
    if(/expense|spent|spend/.test(q))metrics.push('expenses')
    if(/cogs|cost of goods/.test(q))metrics.push('cogs')
    if(/shift|drawer/.test(q))metrics.push('shifts')
    if(/stock movement|inventory movement/.test(q))metrics.push('movement')
    if(/(net |estimated )?(operating )profit|net profit|အသားတင်အမြတ်/.test(q))metrics.push('net')
    else if(/profit|အမြတ်/.test(q))metrics.push('profit')
    if(/\borders?\b|transactions?|အော်ဒါ/.test(q))metrics.push('orders')
    if(/units?|items?|how many.*(sell|sold)|အရေအတွက်/.test(q))metrics.push('units')
    if(/best (?:sell|product|item)|top (?:sell|product|item)|most sold|sold.*most|popular|အရောင်းရဆုံး/.test(q))metrics.push('best')
    if(/refund|returns?|ပြန်အမ်း/.test(q))metrics.push('refunds')
    if(metrics.includes('best')&&!/revenue|sales?\b|turnover|income/.test(q)&&metrics.includes('revenue'))metrics.splice(metrics.indexOf('revenue'),1)
    if(!metrics.length||time.length>2)return null
    const selected=time.length?time:[/\bweek\b/.test(q)?'Last 7 days':/\bmonth\b/.test(q)?'Last 30 days':fallback]
    if(compare&&selected.includes('All time'))return null
    return {metrics,selected,compare}
  }
  return {periods,bounds,summarize,query,trend,clock}
})()
if(typeof module!=='undefined')module.exports=Insights
