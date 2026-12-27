'use strict'
;(() => {
const $=q=>document.querySelector(q), topbar=$('#top'), app=$('#app'), modal=$('#modal')
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icon=(name,size=19)=>`<svg width="${size}" height="${size}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round">${icons[name]||''}</svg>`
const T=s=>DuiI18n.t(s)
const num=n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:2})
const money=n=>num(n)+' Ks'
const yuan=(n,r)=>r?`<small>¥${(n/r).toFixed(2)}</small>`:''
const sumQty=c=>c.items.reduce((a,b)=>a+Number(b.quantity),0)
const stamp=date=>new Date(date).toLocaleString(DuiI18n.language==='my'?'my-MM':'en-GB',{timeZone:state?.settings.timeZone,month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit'})
const keyAttr=id=>`data-id="${esc(id)}"`
const btn=(act,label,ico='',cls='btn',attrs='')=>`<button type="button" data-act="${act}" class="${cls}" ${attrs}>${ico?icon(ico):''}${label?`<span>${label}</span>`:''}</button>`
const ib=(act,label,ico,id='',cls='icon-btn')=>btn(act,'',ico,cls,`aria-label="${esc(label)}" title="${esc(label)}" ${keyAttr(id)}`)
const empty=(ico,title,extra='')=>`<div class="empty">${icon(ico,34)}<strong>${title}</strong>${extra}</div>`
const options=(choices,selected)=>choices.map(c=>`<option value="${esc(c)}" ${c===selected?'selected':''}>${esc(c)}</option>`).join('')
const field=(label,name,value='',attr='',wide=false)=>`<label class="field ${wide?'wide':''}"><span>${label}</span><input name="${name}" value="${esc(value)}" ${attr}></label>`
const formEnd=(text,ico='',cls='primary')=>`<div class="form-end wide">${btn('close','Cancel')}<button class="btn ${cls}" type="submit">${ico?icon(ico):''}<span>${text}</span></button></div>`
const categories=['Tops','Bottoms','Footwear','Bags','Accessories']
const allCats=()=>[...new Set([...categories,...activeProducts().map(p=>p.category)])]
const categoryIcons=Object.assign(Object.create(null),{'All items':'LayoutGrid',Tops:'Shirt',Bottoms:'Bottoms',Footwear:'Footprints',Bags:'ShoppingBag',Accessories:'Watch',Clothing:'Shirt'})
icons.Bottoms='<path d="M6 3h12l2.3 17-6.1 1L12 9 9.8 21l-6.1-1L6 3Zm0 3h12M9 6l-.6 3-3 1M15 6l.6 3 3 1"/>'
icons.Footprints='<path d="M3 6v9.5A1.5 1.5 0 0 0 4.5 17H21v-3c0-1.5-1-2-3-2.5-3.5-.8-5.8-2.5-8-6C8 8 5 8 3 6ZM3 14h18M11.5 8 10 10m4-1-1.4 2"/>'
let state, raw, demo, db, view='Register', cat='All items', search='', stock='All stock', period='Today'
let orderStatus='All orders', slide=false, pop='', toastTimer, photoDraft, capture, stream, payment='Cash'
const activeProducts=()=>state.products.filter(p=>!p.archived)
const low=()=>activeProducts().filter(p=>Operations.low(p))
function toast(message) {
  const el=$('#toast')
  el.textContent=T(message)
  el.className='show'
  clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>el.className='',2800)
}
function close() {
  stopCamera()
  modal.close()
  modal.innerHTML=''
  modal.className=''
}
function dialog(title,content,cls='') {
  stopCamera()
  modal.className=cls
  modal.innerHTML=`<div class="dialog-head"><h2 id="dialogTitle">${title}</h2>${ib('close','Close','X')}</div><div class="dialog-body">${content}<div id="problem" role="alert"></div></div>`
  modal.setAttribute('aria-labelledby','dialogTitle')
  DuiI18n.apply(modal)
  if(!modal.open) modal.showModal()
  modal.scrollTop=0
  modal.querySelector('[autofocus]')?.focus()
}
function fail(err) {
  const msg=T(err.message||err)
  if(modal.open){$('#problem').textContent=msg;$('#problem').scrollIntoView({block:'nearest'})}
  else toast(msg)
}
function confirmBox(title,description,action,label,id='',danger=false) {
  dialog(title,`<p>${description}</p><div class="form-end">${btn('close','Cancel')}${btn(action,label,'','btn '+(danger?'danger':'primary'),keyAttr(id))}</div>`)
}
// Server sessions use the same views. Only draft cart edits are synchronous.
const connected=document.documentElement.hasAttribute('data-server')
let account=null,working=false,retry=null,exportHash=null,incoming=null,expiryTimer
const cashier=()=>connected&&account?.role==='cashier'
const owner=()=>connected&&account?.role==='owner'
const allowedPage=name=>!cashier()||['Register','Operations','Settings'].includes(name)
const remote=(action,data)=>DuiSession.request(action,data)
function signIn(message=''){
  clearTimeout(expiryTimer)
  clearTimeout(toastTimer)
  $('#toast').replaceChildren()
  $('#toast').className=''
  close()
  account=state=retry=incoming=exportHash=pendingCatalog=photoDraft=null
  $('#paper').replaceChildren()
  DuiSession.expired()
  resetFilters()
  document.documentElement.setAttribute('data-access','')
  topbar.replaceChildren()
  $('#connection').hidden=true
  app.className=''
  app.replaceChildren($('#entry').content.cloneNode(true))
  $('.auth-error').textContent=message
  $('#login input').focus()
}
function notice(message,canRetry=false){
  const bar=$('#connection')
  bar.hidden=!message
  bar.textContent=message
  if(!message)return
  const button=document.createElement('button')
  button.dataset.act=canRetry?'retryRequest':'refresh'
  button.textContent=canRetry?'Retry same request':'Refresh'
  bar.append(button)
}
async function hydrate(draft){
  const next=await remote('workspace')
  account=next
  state=next.data
  db=next.store
  raw=next.revision
  demo=false
  const cart=draft||POS.emptyCart()
  const valid=cart.items.every(i=>state.products.some(p=>p.id===i.id&&!p.archived&&p.stock>=i.quantity))
  if(valid)state.cart=cart
  else toast('Stock changed. Rebuild the draft order before checkout.')
  document.documentElement.removeAttribute('data-access')
  if(!allowedPage(view))view='Register'
  notice('')
  render()
}
function lockUI(flag){
  working=flag
  for(const el of [app,modal,topbar])el.inert=flag||!!retry
  document.body.toggleAttribute('aria-busy',flag)
}
async function online(task,repeatable=false){
  if(working)return
  lockUI(true)
  try{
    await task()
    retry=null
    clearTimeout(expiryTimer)
    expiryTimer=setTimeout(()=>signIn('Session expired. Sign in and review recent activity.'),15*60*1000)
  }catch(e){
    if(!account){signIn(e.message);return}
    if(e.status===401||e.status===403){
      signIn(e.message+' Sign in and review recent activity before repeating a payment.')
      return
    }
    if(e.offline&&repeatable){
      retry=task
      close()
      notice('Connection interrupted. The last write may have completed. Do not collect payment again.',true)
    }else if(e.status===409){
      retry=null
      close()
      const draft=state.cart
      try{await hydrate(draft);notice('Records changed. Review the current order, prices and stock before confirming.')}
      catch{notice('Disconnected. Refresh to check the latest order.')}
    }else{
      retry=null
      if(e.offline)notice('Disconnected. Check the last action before retrying.')
      fail(e)
    }
  }finally{lockUI(false)}
}
function write(action,args={},after=null){
  const body={...args,requestId:crypto.randomUUID(),revision:raw}
  const oldCart=state.cart
  return online(async()=>{
    const response=await remote(action,body)
    const draft=action==='resume'?response.result:['sale','hold','restore'].includes(action)?null:oldCart
    close();pop=''
    if(action==='sale'||action==='hold'){slide=false;search='';cat='All items'}
    await hydrate(draft)
    if(after)after(response.result)
  },true)
}
function connectedForm(k,form,id,data){
  if(k==='login'){
    online(async()=>{
      await remote('login',data)
      view='Register'
      await hydrate()
      if(!cashier()&&!state.products.length)go('Overview')
      if(new URLSearchParams(location.search).has('sku')){
        const link=location.href;history.replaceState(null,'',location.pathname)
        try{scan(link)}catch(e){fail(e)}
      }
    })
    return true
  }
  if(!account)return true
  if(['ask','scan','note','discount','customer'].includes(k))return false
  if(k==='pay'){
    if(!op.current(state))throw Error('Open a shift in Operations first.')
    write('sale',{...state.cart,method:payment,received:data.cash},sale=>receipt(sale,true))
  }else if(k==='return'){
    const quantities=state.sales.find(x=>x.id===id).items.map((_,i)=>Number(data['q'+i]))
    write('refund',{id,quantities},()=>receipt(state.sales.find(x=>x.id===id)))
  }else if(k==='operation'){
    const kind=form.dataset.kind
    for(const key of ['quantity','cost','amount'])if(key in data)data[key]=Number(data[key])
    write(kind,{...data,id},result=>{
      if(['purchase','supplier','receivePO'].includes(kind))purchasing()
      if(kind==='closeShift')shiftReceipt(state.shifts.find(x=>(x.till||'Main')===account.till))
    })
  }else if(k==='product'){
    write('product',{...data,id,price:Number(data.price),stock:Number(data.stock),unitCost:data.unitCost===''?null:Number(data.unitCost),reorder:Number(data.reorder),image:photoDraft.image||null},()=>toast('Product saved'))
  }else if(k==='receive')write('stock',{id,quantity:Number(data.quantity),note:data.note})
  else if(k==='settings')write('settings',{...data,taxRate:Number(data.taxRate),manualRate:data.manualRate?Number(data.manualRate):null},()=>toast('Changes saved'))
  else if(k==='addUser')online(async()=>{await remote('addUser',{...data,revision:raw});close();await hydrate(state.cart);toast('Employee created')})
  else if(k==='password')online(async()=>{await remote('password',data);signIn('Password changed. Sign in again.')})
  else if(k==='recovery')online(async()=>saveServerFile(await remote('recovery',{previous:Number(data.previous)})))
  else if(k==='restoreShop'){
    if(!exportHash||!incoming)throw Error('Download your current backup and preview a file first.')
    online(async()=>{
      await remote('restore',{...incoming,before:exportHash,confirm:data.confirm,revision:raw})
      close();incoming=exportHash=null
      await hydrate();toast('Backup restored')
    })
  }
  return true
}
function saveServerFile(value){
  download('dui-'+account.store+'-'+Date.now()+'.json',JSON.stringify(value),'application/json')
}
function connectedAction(a,id,el){
  if(working)return true
  if(a==='retryRequest'&&retry){const task=retry;retry=null;online(task,true);return true}
  if(retry||!account)return true
  if(a==='page'&&!allowedPage(id))return true
  if(a==='pay'&&!op.current(state)){go('Operations');toast('Open a shift before checkout');return true}
  if(a==='refresh')online(async()=>{close();await hydrate(state.cart)})
  else if(a==='logout')online(async()=>{await remote('logout');signIn()})
  else if(a==='hold')write('hold',state.cart,()=>go('Register'))
  else if(a==='resume')write('resume',{...state.cart,id},()=>{go('Register');slide=true;app.classList.add('opened')})
  else if(a==='deleteHeld')write(a,{id},()=>cartDetail('held'))
  else if(a==='archiveNow'||a==='restore')write('archive',{id,archived:a==='archiveNow'})
  else if(a==='applyCatalog'){
    if(!pendingCatalog||pendingCatalog.target!==db||pendingCatalog.version!==raw)throw Error('Review and retry')
    write('catalog',{products:pendingCatalog.rows},()=>{pendingCatalog=null})
  }else if(a==='newEmployee')dialog('Add employee',`<form class="staff-form" data-form="addUser">
    ${field('Login','login','','required maxlength="48" autocomplete="off"')}
    ${choose('Access','role',[['cashier','Cashier · register and own drawer'],['manager','Manager · inventory, refunds and reports']])}
    ${field('Initial password','password','','type="password" required minlength="12" maxlength="128" autocomplete="new-password"')}
    <p>Give each employee a unique password privately. Ask them to change it on first sign-in.</p>${formEnd('Add employee')}</form>`)
  else if(a==='removeEmployee')confirmBox('Remove employee?',esc(id)+' · This ends all store sessions and retires the login.','removeEmployeeNow','Remove',id,true)
  else if(a==='removeEmployeeNow')online(async()=>{await remote('removeUser',{login:id,revision:raw});signIn('Employee removed. Sign in again.')})
  else if(a==='changePassword')dialog('Change password',`<form data-form="password" class="staff-form">
    ${field('Current password','current','','type="password" required autocomplete="current-password"')}
    ${field('New password','password','','type="password" required minlength="12" maxlength="128" autocomplete="new-password"')}
    <p>Changing a password ends all store sessions.</p>${formEnd('Change password')}</form>`)
  else if(a==='audit')online(async()=>{
    const rows=await remote('audit')
    dialog('Recent activity',rows.map(r=>`<div class="list-row"><span class="grow">${esc(r.action)}<small>${esc(r.actor)} · ${esc(r.at)} UTC</small></span>${esc(r.revision)}</div>`).join(''))
  })
  else if(a==='backup')online(async()=>{
    const data=await remote('backup')
    exportHash=await DuiSession.checksum(data)
    saveServerFile(data)
  })
  else if(['start','switch','replace','rate'].includes(a))return true
  else return false
  return true
}
function accountSettings(){
  const cfg=state.settings
  app.innerHTML=`<div class="wrap server-tools">${heading('Settings',btn('lang',DuiI18n.language==='en'?'မြန်မာ':'English','Languages'))}
  <div class="columns"><div class="stack">
    <section class="box"><h2>Workspace</h2>${pair('Business',esc(account.store))}${pair('Login',esc(account.login))}${pair('Role',esc(account.role))}${pair('Till',esc(account.till))}${pair('Time zone',esc(cfg.timeZone||'Server local'))}
    <div class="actions">${btn('changePassword','Change password')}${btn('logout','Sign out')}${!cashier()?btn('audit','Recent activity'):''}</div></section>
    ${owner()?`<section class="box"><h2>Store settings</h2><form data-form="settings" class="fields">
      ${field('Store name','name',cfg.name,'required maxlength="48"',true)}
      ${field('Tax rate (%)','taxRate',cfg.taxRate,'required type="number" min="0" max="100" step=".01"')}
      ${field('Time zone','timeZone',cfg.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone,'required maxlength="80"')}
      ${field('Public POS address for QR labels','qrBaseUrl',cfg.qrBaseUrl,'type="url" maxlength="600"',true)}
      <p class="wide">Leave blank for SKU labels. Links require your public HTTPS address and matching store login.</p>
      ${field('Manual exchange rate (Ks per CNY)','manualRate',cfg.manualRate,'type="number" min=".0001" step=".0001"',true)}
      <button class="btn primary wide">Save changes</button></form></section>`:''}
  </div><div class="stack">
  ${owner()?`<section class="box"><h2>Team</h2><p>${account.users.length} / ${account.plan==='retail'?50:5} seats · ${esc(account.plan)}</p>
    ${account.users.map(u=>`<div class="list-row"><span class="grow">${esc(u.login)}<small>${esc(u.role)}</small></span>${u.role==='owner'?'':btn('removeEmployee','Remove','','btn',keyAttr(u.login))}</div>`).join('')}
    ${btn('newEmployee','Add employee','Plus','btn primary')}</section>
    ${account.engine==='postgres'?'<section class="box"><h2>Disposable PostgreSQL shop</h2><p>Use synthetic data only. This session is for testing. Exported records are for review. Live imports are disabled.</p>'+btn('backup','Export records','Download')+'</section>':`<section class="box"><h2>Backups & migration</h2><p>Save the current server records first. Verify your file before replacing this shop. Only trusted, non-demo backups are accepted.</p>
    <div class="actions">${btn('backup','Back up','Download')}<label class="file btn">Preview import<input id="serverImport" type="file" accept=".json"></label></div>
    <details><summary>Earlier recovery copy</summary><form data-form="recovery">${field('Revision before a restore','previous','','required type="number" min="0"')}<button class="btn">Download</button></form></details></section>`}`:
    '<section class="box"><h2>Store access</h2><p>Ask your business owner for changes to team access, tax, currency or backups.</p></section>'}
  </div></div></div>`
}
function previewShop(file){
  if(!file)return
  online(async()=>{
    if(!exportHash)throw Error('Download a current backup first.')
    if(file.size>16000000)throw Error('File too large')
    const backup=JSON.parse(await file.text())
    const preview=await remote('preview',{backup,revision:raw})
    incoming={backup,fingerprint:preview.fingerprint}
    dialog('Review migration',`<p>Replace ${esc(account.store)} at revision ${raw} with the following records. Keep your earlier backup.</p>
      ${pair('Shop',esc(preview.name))}${pair('Products',preview.products)}${pair('Orders',preview.sales)}
      <small style="overflow-wrap:anywhere">SHA-256 · ${esc(preview.fingerprint)}</small>
      <form data-form="restoreShop">${field('Type the target business ID','confirm','','required autocomplete="off"')}${formEnd('Replace records','','danger')}</form>`)
  })
}
function personalDrawer(){
  const shift=op.current(state)
  app.innerHTML=`<div class="wrap">${heading('Operations',btn('page','Register','Till','btn',keyAttr('Register')))}
    <div class="columns"><section class="box"><h2>Cash drawer</h2><p>${esc(account.till)} · ${esc(account.login)}</p>
    ${shift?cashSummary(shift)+'<div class="actions">'+operation('cashMove','Cash in / out')+operation('closeShift','Close shift')+'</div>':state.occupied?'<p>This till is in use. Sign in to your assigned till.</p>':operation('openShift','Open shift')}</section>
    <section class="box"><h2>Shift history</h2>${state.shifts.map(x=>`<div class="list-row"><span class="grow">${stamp(x.createdAt)}</span>${btn('shiftReceipt','Summary','','btn',keyAttr(x.id))}</div>`).join('')||'<p>No shifts yet</p>'}</section></div></div>`
}
const walkthrough=typeof sampleShop==='function'&&!connected
const sampleValues=new Map()
function storeStorage(){
  if(walkthrough)return {getItem:k=>sampleValues.get(k)??null,setItem:(k,v)=>sampleValues.set(k,v)}
  return window.localStorage
}
function load(isDemo) {
  if(connected)throw Error('Server session required')
  try {
    demo=isDemo
    db=demo?POS.demoKey:POS.key
    raw=storeStorage().getItem(db)
    state=walkthrough&&raw===null?sampleShop():POS.read(raw,demo)
    storeStorage().setItem('dui-active',demo?'demo':'store')
    view='Register'; resetFilters(); render()
  } catch {
    topbar.innerHTML=''
    app.innerHTML=empty('TriangleAlert','Store data unavailable','<p>Allow browser storage or check your saved data. No records have been overwritten.</p>'+btn('retry','Try again'))
  }
}
// Keep a sale and its stock reduction together. Only show success once the write succeeds.
function change(mutator,refresh=true) {
  const copy=structuredClone(state)
  const result=mutator(copy)
  POS.totals(copy)
  if(connected){
    // Draft-only edits never replace the fetched workspace or write to localStorage.
    state.cart=copy.cart
    if(refresh)render()
    return result
  }
  const serialized=JSON.stringify(copy)
  if(storeStorage().getItem(db)!==raw) {
    close(); load(demo)
    throw Error('The store changed in another tab. Review and retry.')
  }
  try{ storeStorage().setItem(db,serialized) }
  catch{throw Error('Could not save changes to this browser.')}
  raw=serialized;state=copy
  if(refresh) render()
  return result
}
function resetFilters(){search='';cat='All items';stock='All stock';orderStatus='All orders';slide=false;pop=''}
function go(page) {close();view=page;resetFilters();render();app.scrollTop=0}
function photo(p) {
  let content=p.name?'<b class="initials">'+esc(p.name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]).join('').toUpperCase())+'</b>':icon('Package',28)
  if(typeof p.image==='string' && /^data:image\/(jpeg|webp|png|gif);base64,/.test(p.image))
    content=`<img src="${esc(p.image)}" alt="">`
  else if(Number.isInteger(p.photo)&&p.photo>=0&&p.photo<16)
    content=`<i class="sample" style="background-position:${p.photo%4*100/3}% ${Math.floor(p.photo/4)*100/3}%"></i>`
  return `<span class="photo" aria-hidden="true">${content}</span>`
}
Object.assign(icons,{
  Overview:'<path d="M3 4h8v9H3zM15 4h6v4h-6zM3 17h8v3H3zM15 12h6v8h-6z"/>',
  Till:'<path d="M6 11 5 4h14l-1 7M3 15l3-4h12l3 4v5H3zM10 17h4M8 7h5"/>',
  Sales:'<path d="M5 3h14v18l-3-2-4 2-4-2-3 2zM9 8h6M9 12h3"/>',
  Goods:'<path d="M3 7l9-4 9 4v11l-9 4-9-4zM3 7l9 5 9-5M12 12v10M8 5l9 5v4"/>',
  Finance:'<path d="M3 20V5M3 20h18M8 15l4-5 3 2 6-8M17 4h4v4"/>',
  Drawer:'<path d="M3 5h18v14H3zM3 12h18M9 8h6M10 15h4"/>'
})
function restock(p){
  const inbound=state.purchases.filter(x=>x.productId===p.id).reduce((n,x)=>n+Operations.outstanding(x),0)
  return {inbound,needed:Math.max(0,(p.reorder??5)+1-p.stock-inbound)}
}
let plotKey='revenue',plotDay=6,compactCatalog=false
function weekly(){
  const now=Insights.clock(state)
  const prior=new Date(now.getFullYear(),now.getMonth(),now.getDate()-7)
  const current=Insights.trend(state,now),previous=Insights.trend(state,prior)
  const total=rows=>rows.reduce((n,r)=>n+POS.cents(r[plotKey]),0)/100
  const format=plotKey==='revenue'?money:num
  const date=p=>p.start.toLocaleDateString(DuiI18n.language==='my'?'my-MM':'en-GB',{day:'numeric',month:'short'})
  const values=current.concat(previous).map(r=>r[plotKey])
  const high=Math.max(0,...values),low=Math.min(0,...values)
  const span=high-low||1,zero=high||low?100*high/span:100
  const bar=(v,cls)=>`<i class="${cls}${v<0?' loss':''}" style="top:${zero-100*Math.max(v,0)/span}%;height:${100*Math.abs(v)/span}%"></i>`
  const delta=total(current)-total(previous)
  const selection=current[plotDay]
  return `<section class="week" aria-label="Weekly comparison">
    <div class="week-switch">${[['revenue','Revenue'],['movement','Stock change']].map(([key,title])=>btn('plotMetric',title,'','segment',keyAttr(key)+' aria-pressed="'+(plotKey===key)+'"')).join('')}</div>
    <div class="week-total"><strong>${format(total(current))}</strong><span>${delta>0?'+':''}${format(delta)} <span>vs previous 7 days</span></span></div>
    <div class="legend"><span>${date(current[0])} – ${date(current[6])}</span><span>${date(previous[0])} – ${date(previous[6])}</span></div>
    <div class="bars" style="--baseline:${zero}%">${current.map((p,i)=>{
      const v=p[plotKey],other=previous[i][plotKey]
      return `<button data-act="plotDay" data-id="${i}" aria-pressed="${plotDay===i}" aria-label="${date(p)}, ${format(v)}. ${date(previous[i])}, ${format(other)}">
        ${bar(other,'prior')}${bar(v,'present')}<span>${date(p)}</span></button>`
    }).join('')}</div>
    <div class="day-detail" aria-live="polite"><span>${date(selection)} <b>${format(selection[plotKey])}</b></span><span>${date(previous[plotDay])} <b>${format(previous[plotDay][plotKey])}</b></span></div>
    <p>${plotKey==='movement'?'Net units from recorded inventory movements only.':'Revenue excludes tax. Returns count on the refund date.'}</p>
  </section>`
}
function overview(){
  const day=Insights.summarize(state,Insights.bounds('Today',Insights.clock(state)))
  const open=Operations.current(state),pending=state.purchases.filter(x=>Operations.outstanding(x))
  const watch=low().sort((a,b)=>a.stock-b.stock)
  const display=v=>v==null?T('Incomplete'):money(v)
  const setup=connected&&!state.products.length
  app.innerHTML=`<div class="wrap overview">${heading('Overview',btn('page','New sale','Plus','btn primary',keyAttr('Register')))}
  ${setup?`<section class="starter"><div><small>${esc(state.settings.name)}</small><h2>Set up your register</h2><p>Enter a price, stock count and unit cost to track profit from the first sale.</p></div><div class="actions">${btn('edit','Add product','Plus','btn primary')}${owner()?btn('page','Set up team','UserRound','btn',keyAttr('Settings')):''}</div></section>`:''}
  <div class="desk">
    <div class="daily"><div class="kicker">${T('Today')} / ${T('Revenue')}</div>
    <strong>${money(day.revenue)}</strong>
    <div class="facts">${pair('Orders',num(day.orders))}${pair('Items sold',num(day.units))}${pair('Refunds',money(day.refunds))}</div>
    <div class="earnings">${pair('Gross profit',display(day.profit))}${pair('Recorded expenses',money(day.expenses))}${pair('Estimated operating profit',display(day.net))}</div>
    <small>${day.missing?'Missing sale costs. Add unit costs in Inventory for future sales.':!day.expenseCount?'No expenses recorded':'Estimate uses recorded expenses only.'}</small>
    ${btn('page','Reports','Finance','drill',keyAttr('Reports'))}</div>
    <div id="weekly">${!state.sales.length&&!state.stockMovements.length?`<div class="first-week"><div class="kicker">First day</div><h2>Track your first week</h2><p>Sales and recorded stock changes will appear here. Each day is compared with the same weekday one week earlier.</p>${btn('page','Inventory','Goods','btn',keyAttr('Inventory'))}</div>`:weekly()}</div>
  </div>
  <div class="overview-grid"><section class="desk-section"><div class="row"><h2 class="grow">Reorder list</h2>${btn('purchasing','Purchasing','Goods','btn')}</div>
    ${watch.slice(0,5).map(p=>`<button class="watch" data-act="edit" ${keyAttr(p.id)}>${photo(p)}<span class="grow">${esc(p.name)}<small>${num(p.stock)} ${T('in stock')} · ${num(restock(p).inbound)} ${T('on order')}</small></span><b>+${num(restock(p).needed)}</b></button>`).join('')||'<p>No items need reordering.</p>'}
    <p>Suggested units bring stock just above the threshold after pending deliveries.</p>
    ${pair('Open purchases',num(pending.length))}</section>
    <section class="desk-section"><div class="row"><h2 class="grow">Cash drawer</h2>${btn('page',open?'Operations':'Open shift','Drawer','btn',keyAttr('Operations'))}</div>
    ${open?pair(esc(open.staff),stamp(open.createdAt))+pair('Expected cash',money(Operations.drawer(state).expected)):'<p>Open a shift before trading to reconcile cash. Earlier transactions stay outside the shift.</p>'}
    </section></div></div>`
}
function renderHeader() {
  const entries=[['Overview','Overview'],['Register','Till'],['Orders','Sales'],['Inventory','Goods'],['Reports','Finance'],['Operations','Drawer']]
  const menu=(action,label,ico,id='')=>btn(action,label,ico,'menu-item',keyAttr(id))
  const initials=state.settings.staff.trim().split(/\s+/).map(n=>[...n][0]).slice(0,2).join('').toUpperCase()
  const switcher=walkthrough?`<div class="menu-title">Sample records · Reload to reset</div>${menu('page','Settings','Settings','Settings')}`:connected?`<div class="menu-title">${esc(account.store)} · ${esc(account.till)}</div>${menu('refresh','Refresh records','History')}${menu('page','Settings','Settings','Settings')}${menu('logout','Sign out','UserRound')}`:`<div class="menu-title">Switch store</div>${['demo','store'].map((mode,i)=>`<button class="menu-item" data-act="switch" data-id="${mode}">${icon(i?'Store':'ShoppingBag')}<span>${i?'My store':'Demo store'}</span>${demo===!i?icon('Check',17):''}</button>`).join('')}<hr>${menu('page','Store settings','Settings','Settings')}`
  const profile=`${connected?menu('logout','Sign out','UserRound'):''}<div class="menu-title">${esc(state.settings.staff)}</div>${menu('page','Settings','Settings','Settings')}${menu('lang',DuiI18n.language==='en'?'မြန်မာ':'English','Languages')}`
  topbar.innerHTML=`<div class="rail"><button class="brand" data-act="page" data-id="Register"><img src="assets/dui.svg" width="34" height="36" alt=""><span>Dui</span></button>
    <nav aria-label="Main navigation">${entries.filter(([name])=>allowedPage(name)).map(([name,ico])=>btn('page',name,ico,view===name?'nav active':'nav',keyAttr(name)+(view===name?' aria-current="page"':''))).join('')}</nav>
    ${btn('page','Settings','Settings',view==='Settings'?'nav prefs active':'nav prefs',keyAttr('Settings'))}</div>
    <div class="utility"><span class="location">${walkthrough?'Sample shop · Reload to reset':esc(state.settings.staff)}<time>${Insights.clock(state).toLocaleDateString(DuiI18n.language==='my'?'my-MM':'en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric'})}</time></span>
    ${connected?'<span class="till-name">'+esc(account.till)+' / '+esc(account.role)+'</span>':''}
    <div class="head-spacer"></div>
    ${btn('page',Operations.current(state)?'Shift open':'Open shift','Wallet','shift-link',keyAttr('Operations'))}
    <div class="anchor"><button class="store" data-act="pop" data-id="store">${icon('Store',19)}<span>${demo?'Demo store':esc(state.settings.name)}</span>${icon('ChevronDown',15)}</button>${pop==='store'?`<div class="menu">${switcher}</div>`:''}</div>
    <div class="divider small"></div>
    <button class="icon-btn notify" aria-label="Stock alerts" title="Stock alerts" data-act="alerts">${icon('Bell',21)}${low().length?'<i></i>':''}</button>
    <div class="anchor"><button class="avatar" data-act="pop" data-id="profile" aria-label="Profile and settings">${esc(initials)}</button>${pop==='profile'?`<div class="menu">${profile}</div>`:''}</div></div>`
  if(cashier())topbar.querySelector('.notify')?.remove()
  DuiI18n.apply(topbar)
}
function render(){
  const scroll=$('.catalog')?.scrollTop||0,cartScroll=$('.cart-list')?.scrollTop||0
  renderHeader()
  app.dataset.view=view
  app.className=view==='Register'?'register'+(slide?' opened':''):'secondary'
  if(view==='Register') register()
  else if(view==='Inventory') inventory()
  else if(view==='Orders') orders()
  else if(view==='Reports') reports()
  else if(view==='Overview')overview()
  else if(view==='Operations')cashier()?personalDrawer():operationsPage()
  else if(connected)accountSettings()
  else settings()
  DuiI18n.apply(app)
  if($('.catalog')) $('.catalog').scrollTop=scroll
  if($('.cart-list')) $('.cart-list').scrollTop=cartScroll
}
function searchBox(placeholder) {
  return `<div class="search">${icon('Search',19)}<input type="search" id="search" aria-label="${placeholder}" placeholder="${placeholder}" value="${esc(search)}" autocomplete="off"><kbd>/</kbd></div>`
}
function register() {
  const cats=['All items',...allCats().filter(c=>activeProducts().some(p=>p.category===c))]
  app.innerHTML=`<section class="catalog"><div class="filters">
    <div class="row"><h1>Products</h1><span class="count" id="hits"></span><div class="grow"></div>
    <div class="search-area">${searchBox('Search name or SKU')}${ib('scan','Scan barcode','ScanBarcode','','btn scan')}</div></div>
    <div class="chips">${cats.map(c=>btn('category',esc(c),categoryIcons[c]||'Tag','chip'+(cat===c?' on':''),keyAttr(c)+` aria-pressed="${cat===c}"`)).join('')}<button class="catalog-mode" data-act="layout" aria-label="Compact list" title="Compact list" aria-pressed="${compactCatalog}"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 4h3m2 0h11M2 10h3m2 0h11M2 16h3m2 0h11"/></svg></button></div></div>
    <div id="products" class="products${compactCatalog?' compact':''}"></div></section>
    <aside class="order" aria-label="Current order"></aside><div id="mobile"></div>`
  products(); cartPanel()
}
const filteredProducts=()=>activeProducts().filter(p=>(cat==='All items'||cat===p.category)&&[p.name,p.sku,p.variant,p.category].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
function addMark(id){
  const qty=state.cart.items.find(row=>row.id===id)?.quantity
  return `<span class="add${qty?' chosen':''}">${qty?'×'+num(qty):icon('Plus',17)}</span>`
}
function products() {
  const found=filteredProducts()
  $('#hits').textContent=found.length
  $('#products').innerHTML=found.map(p=>`<button class="product" data-act="add" ${keyAttr(p.id)} ${p.stock?'':'disabled'} aria-label="Add ${esc(p.name)}, ${money(p.price)}" title="${esc(p.name)} · ${esc(p.sku)} · ${esc(p.stock)} ${T('in stock')}">
    <span class="shot">${photo(p)}<span class="sku-code">${esc(p.sku)}</span>${Operations.low(p)?`<span class="stock-flag ${p.stock?'':'out'}">${p.stock?DuiI18n.format('{count} left',{count:num(p.stock)}):'Out of stock'}</span>`:''}</span>
    <span class="caption"><span class="product-copy"><strong>${esc(p.name)}</strong><small>${esc(p.variant||p.category)}</small><span class="price">${money(p.price)}${yuan(p.price,POS.rate(state))}</span></span>${addMark(p.id)}</span>
    </button>`).join('')||empty('PackageOpen',activeProducts().length?'No matching products':'Your inventory is empty',activeProducts().length?btn('reset','Clear filters'):btn('edit','Add a product','Plus','btn primary'))
  if(cashier())$('#products [data-act=edit]')?.remove()
  DuiI18n.apply($('#products'))
}
const pair=(label,val,cls='')=>`<div class="pair ${cls}"><span>${label}</span><span>${val}</span></div>`
function bill(t,qty) {
  return `${pair(qty?`<span>Subtotal</span> <span class="qty-label">(${qty} ${T(qty===1?'item':'items')})</span>`:'Subtotal',money(t.subtotal))}
    ${t.discount?pair('Discount','−'+money(t.discount),'saving'):''}
    ${pair(`<span>Tax</span> (${esc(t.taxRate)}%)`,money(t.tax))}
    ${pair('Total',money(t.total),'total')}`
}
function cartPanel() {
  const c=state.cart, t=POS.totals(state), n=sumQty(c), holdCount=state.held.length
  $('.order').innerHTML=`<div class="cart-head"><div class="row">
    ${ib('back','Products','ChevronLeft','','icon-btn mobile-back')}<h2>Current order</h2>
    <div class="grow"></div>
    ${btn(holdCount?`held`:'hold',holdCount?`${T('Held')} (${holdCount})`:'Hold',holdCount?'Clock':'CirclePause','btn hold',!n&&!holdCount?'disabled':'')}
    <div class="anchor">${ib('pop','Order options','Ellipsis','more','btn more')}${pop==='more'?`<div class="menu">${btn('hold','Hold order','CirclePause','menu-item',n?'':'disabled')}${btn('held','Held orders','Clock','menu-item')}${btn('clear','Clear order','Trash2','menu-item red')}</div>`:''}</div>
    </div>
    <button class="customer" data-act="customer">${icon('UserRound',18)}<span>${esc(c.customer)||'Walk-in customer'}</span>${icon(c.customer?'Pencil':'UserRoundPlus',18)}</button></div>
    <div class="cart-list">${POS.lines(state).map(p=>`<div class="line">${photo(p)}<div class="line-body">
      <div class="row"><strong>${esc(p.name)}</strong><b>${money(POS.cents(p.price)*p.quantity/100)}</b></div>
      <div class="row line-info"><small>${esc(p.variant||p.sku)}</small></div>
      <div class="row line-controls"><div class="stepper">
      ${ib('minus','Decrease quantity','Minus',p.id)}<span>${esc(p.quantity)}</span>${ib('add','Increase quantity','Plus',p.id)}</div>
      ${ib('remove','Remove item','Trash2',p.id,'icon-btn remove')}</div></div></div>`).join('')||empty('ShoppingBag','Your order is empty','<p>Choose a product or scan a barcode.</p>')}</div>
    <div class="tools">
    ${btn('discount',t.discount?'Edit discount':'Discount','BadgePercent','btn'+(t.discount?' marked':''),n?'':'disabled')}
    ${btn('note',c.note?'Edit note':'Add note','StickyNote','btn'+(c.note?' marked':''))}
    </div>
    <div class="summary">${bill(t,n)}${POS.rate(state)?pair('CNY',yuan(t.total,POS.rate(state)),'cny'):''}
    <button data-act="pay" class="charge" ${n?'':'disabled'}>${icon('CreditCard',22)}<span>Charge</span><kbd>F2</kbd><span class="charge-value">${money(t.total)}</span></button></div>`
  $('#mobile').innerHTML=`<button data-act="cart" class="charge">${icon('ShoppingBag')}<span>View order</span><span class="bubble">${n}</span><span class="grow"></span>${money(t.total)}</button>`
  DuiI18n.apply($('.order'));DuiI18n.apply($('#mobile'))
}
function adjust(id,by){
  const focused=document.activeElement
  const retain=focused?.closest('.cart-list')&&focused.dataset.act
  const priorScroll=$('.cart-list').scrollTop
  const had=state.cart.items.some(i=>i.id===id)
  change(s=>POS.adjust(s,id,by),false)
  cartPanel()
  $('.cart-list').scrollTop=had?priorScroll:$('.cart-list').scrollHeight
  const card=[...document.querySelectorAll('.product')].find(b=>b.dataset.id===id)
  if(retain){
    const target=[...document.querySelectorAll('.cart-list [data-act]')].find(b=>b.dataset.act===retain&&b.dataset.id===id)
    ;(target||card||$('#search')).focus({preventScroll:true})
  }
  if(card)card.querySelector('.add').outerHTML=addMark(id)
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return
  if(card&&by>0)card.animate?.([{boxShadow:'0 0 0 2px var(--accent)'},{boxShadow:'0 0 0 2px transparent'}],{duration:400})
  const count=$('.bubble')
  if(count) count.animate?.([{transform:'scale(1.25)'},{transform:'scale(1)'}],{duration:220})
}
function cartDetail(kind) {
  const c=state.cart
  if(kind==='held'){
    const held=state.held.map(h=>`<div class="list-row"><div class="grow"><strong>${esc(h.customer)||'Walk-in customer'} · ${money(POS.totals(state,h).total)}</strong><small>${stamp(h.createdAt)} · ${sumQty(h)} ${T('items')}</small></div>${btn('resume','Resume','Play','btn',keyAttr(h.id))}${ib('drop','Delete held order','Trash2',h.id)}</div>`).join('')
    dialog('Held orders',held?(c.items.length?'<p>Your current order will be put on hold when you resume another.</p>':'')+held:empty('Clock','No held orders'))
    return
  }
  const names=[...new Set(state.sales.map(s=>s.customer).filter(n=>n&&n!=='Walk-in customer'))]
  const views={
    customer:['Customer',field('Customer name','customer',c.customer,'list="names" maxlength="80" placeholder="Walk-in customer" autofocus',true)+`<datalist id="names">${options(names)}</datalist>`],
    note:['Order note',`<label class="field wide"><span>Note on receipt</span><textarea name="note" rows="4" maxlength="400" autofocus>${esc(c.note)}</textarea></label>`],
    discount:['Order discount',field('Discount','discount',c.discount||'','type="number" min="0" step=".01" placeholder="0" autofocus')+`<label class="field"><span>Type</span><select name="unit">${options(['%','Ks'],c.unit)}</select></label>`]
  }
  dialog(views[kind][0],`<form class="fields" data-form="${kind}">${views[kind][1]}${formEnd('Save')}</form>`)
}
function payDialog(method='Cash') {
  payment=method
  const total=POS.totals(state).total
  const values=[...new Set([total, ...[1000,5000,10000,50000,100000].map(d=>(Math.floor(total/d)+1)*d)])].slice(0,4)
  const methods=[['Cash','Banknote'],['Card','CreditCard'],['Mobile wallet','Smartphone'],['Other','Wallet']]
  dialog('Checkout',`<form data-form="pay">
    <div class="due"><div class="tape">${icon('Till',23)}<span>${sumQty(state.cart)} ${T('Items')} · ${esc(state.settings.staff)}</span></div><span>Total due</span><strong>${money(total)}</strong>${yuan(total,POS.rate(state))}</div>
    <div class="methods">${methods.map(([n,ico])=>btn('method',n,ico,'btn '+(payment===n?'marked':''),keyAttr(n))).join('')}</div>
    ${method==='Cash'?`${field('Cash received (Ks)','cash',total,'type="number" autofocus min="0" step="0.01" required inputmode="decimal"')}
      <div class="quick">${values.map((v,i)=>btn('tender',i?num(v):'Exact','','btn',keyAttr(v))).join('')}</div>
      <div id="change"></div>`:'<p>Collect payment on your terminal or wallet first. Dui only records the payment.</p>'}
    ${demo?'<p class="demo-tip">Demo sale · Saved only in the demo store.</p>':''}
    ${formEnd('Complete sale','Check')}</form>`)
  if(method==='Cash'){updateCash();modal.querySelector('input').select()}
}
function updateCash() {
  const input=modal.querySelector('[name=cash]'), back=POS.cents(input.value)-POS.cents(POS.totals(state).total)
  $('#change').innerHTML=pair(back<0?'Remaining':'Change',money(Math.abs(back)/100),back<0?'red':'')
  modal.querySelector('[type=submit]').disabled=back<0||!input.validity.valid
  DuiI18n.apply($('#change'))
}
function receipt(s,done=false) {
  const details=`<div class="receipt"><h2>${esc(s.store||state.settings.name)}</h2><p class="reference"><span>${esc(s.id)}</span>${stamp(s.createdAt)}</p>
    ${s.refundedAt?`<p class="red">${T('Refunded')} · ${stamp(s.refundedAt)}</p>`:''}
    ${pair('Customer',esc(s.customer))}${s.staff?pair('Cashier',esc(s.staff)):''}${pair('Payment',esc(s.paymentMethod||'Not recorded'))}
    <hr>${s.items.map(p=>pair(`<strong>${esc(p.name)}</strong><small>${esc(p.quantity)} × ${money(p.price)}</small>`,money(p.quantity*p.price))).join('')}<hr>
    ${bill(s)}
    ${(s.refunds||[]).map(r=>pair(T('Refund')+' · '+stamp(r.createdAt),money(r.total))+'<small>'+r.items.map(i=>esc(i.name)+' × '+num(i.quantity)).join(', ')+' · '+esc(r.staff)+'</small>').join('')}
    ${s.refunds?.length?pair('Remaining refundable',money((POS.cents(s.total)-POS.cents(op.returned(s)))/100)):''}${s.exchangeRate?pair('CNY',yuan(s.total,s.exchangeRate)):''}
    ${s.paymentMethod==='Cash'&&s.received!=null?pair('Cash received',money(s.received))+pair('Change',money(s.change)):''}
    ${s.note?`<p class="note">${esc(s.note)}</p>`:''}</div>`
  dialog(done?'Sale complete':'Receipt',`${done?'<div class="success">'+icon('CircleCheckBig',34)+'</div>':''}${details}
    <div class="form-end">${!s.refundedAt&&!done?btn('refund','Refund','Undo2','btn red',keyAttr(s.id)):''}
      ${btn('print','Print receipt','Printer')}${btn('close',done?'New sale':'Done','','btn primary')}</div>`)
}
function printDocument(){
  const paper=$('#paper')
  paper.innerHTML=modal.querySelector('.receipt,.labels').outerHTML
  window.addEventListener('afterprint',()=>{paper.innerHTML=''},{once:true})
  window.print()
}
function heading(title,actions=''){
  return `<div class="section-title"><h1>${title}</h1><div class="grow"></div><div class="actions">${actions}</div></div>`
}
function inventory(){
  const list=activeProducts()
  const choices=['All stock','Low stock','Out of stock','Archived']
  app.innerHTML=`<div class="wrap">${heading('Inventory',btn('purchasing','Purchasing','Package')+btn('catalogTools','Catalog tools','History')+btn('edit','Add product','Plus','btn primary'))}
  <div class="ledger-counts">${[['All stock','Products',list.length],['Low stock','Low stock',low().length],['Out of stock','Out of stock',list.filter(p=>!p.stock).length]].map(([key,label,count])=>`<button class="stock-tab" data-act="stockTab" ${keyAttr(key)} aria-pressed="${key===stock}">${pair(label,num(count))}</button>`).join('')}</div>
  <div class="table-card"><div class="table-tools">${searchBox('Search name or SKU')}
  <select aria-label="Filter stock" id="stockFilter">${options(choices,stock)}</select>
  <div class="grow"></div>${btn('labels','QR labels','QrCode','btn',list.length?'':'disabled')}</div>
  <div class="table-scroll" id="results"></div></div></div>`
  inventoryTable()
}
function table(head,rows,msg='No results') {
  return rows.length?`<table><thead><tr>${head.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`:empty('PackageOpen',msg)
}
function inventoryTable() {
  for(const tab of document.querySelectorAll('.stock-tab'))tab.setAttribute('aria-pressed',String(tab.dataset.id===stock))
  const rows=state.products.filter(p=>(
    stock==='Archived'?p.archived:!p.archived&&(stock==='All stock'||(stock==='Low stock'?Operations.low(p):p.stock===0))
  )&&[p.name,p.sku,p.variant,p.category].join(' ').toLowerCase().includes(search.trim().toLowerCase())).map(p=>`
    <tr><td><button class="inline-product" data-act="edit" ${keyAttr(p.id)}>${photo(p)}<span><strong>${esc(p.name)}</strong><small>${esc(p.sku)}</small></span></button></td>
    <td>${esc(p.category)}</td><td><span class="mobile-label">Price</span>${money(p.price)}${yuan(p.price,POS.rate(state))}</td><td><span class="mobile-label">Unit cost</span>${p.unitCost==null?'—':money(p.unitCost)}</td>
    <td><span class="status ${Operations.low(p)?(p.stock?'warn':'bad'):''}">${esc(p.stock)} ${T('in stock')}</span></td>
    <td><div class="actions">${p.archived?btn('restore','Restore','ArchiveRestore','btn',keyAttr(p.id)):
        ib('receive','Receive stock','PackagePlus',p.id)+ib('labels','QR label','QrCode',p.id)+ib('edit','Edit product','Pencil',p.id)}</div></td></tr>`)
  $('#results').innerHTML=table(['Product','Category','Price','Unit cost','Stock','Actions'],rows,state.products.length?'No matching products':'Add your first product to start selling.')
  DuiI18n.apply($('#results'))
}
function productDialog(p) {
  photoDraft={image:p?.image,photo:p?.photo}
  dialog(p?'Edit product':'Add a product',`<form class="fields" data-form="product" ${keyAttr(p?.id||'')}>
    <div class="wide field-photo"><span id="draft">${photo(photoDraft)}</span><label class="btn file">${icon('ImagePlus')}<span>Choose photo</span><input aria-label="Choose photo" id="upload" type="file" accept="image/*"></label>${ib('removePhoto','Remove photo','Trash2')}</div>
    ${field('Product name','name',p?.name,'autofocus required maxlength="70"',true)}
    ${field('SKU','sku',p?.sku,'required maxlength="48"')}${field('Category','category',p?.category,'list="categories" required maxlength="32"')}
    <datalist id="categories">${options(allCats())}</datalist>
    ${field('Price (Ks)','price',p?.price,'type="number" min="0" step="0.01" max="1000000000" required')}
    ${field('Unit cost (Ks, optional)','unitCost',p?.unitCost,'type="number" min="0" step="0.01" max="1000000000"')}
    ${field('Quantity in stock','stock',p?.stock,'type="number" min="0" max="1000000" step="1" required')}
    ${field('Reorder at','reorder',p?.reorder??5,'required type="number" min="0" step="1" max="1000000"')}
    ${field('Variant (optional)','variant',p?.variant,'maxlength="48" placeholder="Color or size"',true)}
    ${p&&!p.archived?btn('archive','Archive','Archive','text-button red',keyAttr(p.id)):''}
    ${formEnd('Save product')}</form>`)
}
async function upload(file) {
  if(!file)return
  const draft=photoDraft
  const submit=modal.querySelector('[type=submit]')
  submit.disabled=true
  try{
    if(!file.type.startsWith('image/')||file.size>12*1024*1024) throw Error()
    const img=await createImageBitmap(file)
    const canvas=document.createElement('canvas'), scale=Math.min(1,480/Math.max(img.width,img.height))
    canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale))
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);img.close()
    if(draft!==photoDraft||!$('#draft'))return
    draft.photo=null;draft.image=canvas.toDataURL('image/jpeg',.79)
    $('#draft').innerHTML=photo(draft)
  }catch{fail('Choose a valid image under 12 MB.')}
  finally{submit.disabled=false}
}
function stockDialog(p) {
  dialog('Receive stock',`<form class="fields" data-form="receive" ${keyAttr(p.id)}>
  <div class="wide inline-product">${photo(p)}<div><strong>${esc(p.name)}</strong><small>${esc(p.stock)} ${T('in stock')}</small></div></div>
  ${field('Quantity','quantity','','autofocus type="number" min="1" max="1000000" step="1" required',true)}
  ${field('Note','note','','maxlength="120"',true)}${formEnd('Receive stock','PackagePlus')}</form>`)
}
function stockLog(){
  dialog('Stock history',state.stockMovements.map(m=>`<div class="list-row"><div class="grow"><strong>${esc(m.productName)}</strong><small>${stamp(m.createdAt)} · ${esc(m.note||'')} · ${esc(m.staff||'')}</small></div><b>${m.quantity>0?'+':''}${esc(m.quantity)}</b></div>`).join('')||empty('History','No stock adjustments yet'))
}
function alerts() {
  dialog('Stock alerts',low().map(p=>`<div class="list-row">${photo(p)}<div class="grow"><strong>${esc(p.name)}</strong><small>${esc(p.stock)} ${T('in stock')}</small></div>${btn('receive','Receive stock','','btn',keyAttr(p.id))}</div>`).join('')||empty('CircleCheck','All stock levels look good'))
}
function orders(){
  app.innerHTML=`<div class="wrap">${heading('Orders',btn('held','Held orders','Clock')+btn('export','Export CSV','Download')+btn('page','New sale','Plus','btn primary',keyAttr('Register')))}
    <div class="ledger-counts">${pair('All orders',state.sales.length)}${pair('Refunded',state.sales.filter(s=>s.refundedAt).length)}${pair('Held orders',state.held.length)}</div>
    <div class="table-card"><div class="table-tools">${searchBox('Search order or customer')}
    <select id="orderStatus" aria-label="Order status">${options(['All orders','Paid','Partial refund','Refunded'],orderStatus)}</select></div>
    <div class="table-scroll" id="results"></div></div></div>`
  orderTable()
}
function orderTable(){
  const rows=state.sales.slice().reverse().filter(s=>(orderStatus==='All orders'||(orderStatus==='Paid'?!s.refundedAt&&!s.refunds?.length:orderStatus==='Partial refund'?!s.refundedAt&&s.refunds?.length:s.refundedAt))&&
    [s.id,s.customer,s.note,...s.items.map(i=>i.name)].join(' ').toLowerCase().includes(search.trim().toLowerCase())).map(s=>`
    <tr><td><strong title="${esc(s.id)}">${esc(s.id.length>20?s.id.slice(0,8)+'…'+s.id.slice(-4):s.id)}</strong><small>${stamp(s.createdAt)}</small></td><td>${esc(s.customer)}</td>
    <td><span class="mobile-label">Items</span>${sumQty(s)}</td><td>${esc(s.paymentMethod)}</td><td><span class="status ${s.refundedAt?'warn':''}">${s.refundedAt?'Refunded':s.refunds?.length?'Partial refund':'Paid'}</span></td>
    <td><strong>${money(s.total)}</strong>${s.refunds?.length?'<small>'+T('Refunded')+' '+money(op.returned(s))+'</small>':''}${yuan(s.total,s.exchangeRate)}</td><td>${btn('receipt','Receipt','ReceiptText','btn',keyAttr(s.id))}</td></tr>`)
  $('#results').innerHTML=table(['Order','Customer','Items','Payment','Status','Total',''],rows,state.sales.length?'No matching orders':'Complete a sale in Register to see receipts and refunds here.')
  DuiI18n.apply($('#results'))
}
const insightLabels={revenue:'Revenue',profit:'Gross profit',orders:'Orders',units:'Items sold',refunds:'Refunds',best:'Best sellers',net:'Estimated operating profit',expenses:'Recorded expenses',cogs:'Cost of goods sold',shifts:'Shifts opened',movement:'Recorded stock change'}
const prompts=['Compare revenue this week vs last week','Gross profit this month','Best sellers last 30 days','Low stock','Estimated operating profit this month','Shift summary today','Sales trend','Inventory trend']
function askPanel(){
  return `<section class="insight" aria-labelledby="ask-title">
    <h2 id="ask-title">Ask Dui</h2><p>Offline · Uses this shop’s records and supported questions in English. Choose a shortcut or type a question.</p>
    <form data-form="ask"><input required maxlength="180" name="question" aria-label="Business question" placeholder="How much did we sell in one week or one month?"><button class="btn primary"><span>Ask</span>${icon("ChevronRight",17)}</button></form>
    <div id="answer" role="status" aria-live="polite" aria-atomic="true"></div><div class="examples">${prompts.map((q,i)=>btn('prompt',q,'','example',keyAttr(i))).join('')}</div>
    </section>`
}
function answer(question){
  const preset=prompts.find(q=>T(q)===question)
  const intent=Insights.query(preset||question,period), now=Insights.clock(state)
  const output=$('#answer')
  if(!intent){
    output.textContent=T('Try storewide revenue, profit, orders, units, best sellers, refunds or low stock. Use a period above.')
    return
  }
  if(intent.trend){
    output.innerHTML=activityPlot(Insights.trend(state),intent.trend,T(insightLabels[intent.trend]))
    return
  }
  if(intent.stock){
    const items=low().filter(p=>!intent.empty||!p.stock)
    output.innerHTML='<div><p>'+T('Suggested units bring stock just above the threshold after pending deliveries.')+'</p><strong>'+T('Current stock')+' · '+items.length+'</strong>'+items.map(p=>pair(esc(p.name)+' ('+esc(p.sku)+')',num(p.stock)+' · +'+num(restock(p).needed))).join('')+'</div>'
    return
  }
  const ranges=intent.selected.map(p=>[p,Insights.bounds(p,now)])
  if(intent.compare&&ranges.length===1)ranges.push(['Previous period',Insights.bounds(intent.selected[0],now,true)])
  const date=d=>new Date(d).toLocaleDateString(DuiI18n.language==='my'?'my-MM':'en-GB',{day:'numeric',month:'short',year:'numeric'})
  output.innerHTML=ranges.map(([label,range])=>{
    const s=Insights.summarize(state,range)
    const values={revenue:money(s.revenue),orders:s.orders,units:s.units,
      refunds:s.returns+' · '+money(s.refunds),profit:s.missing?T('Incomplete · missing unit costs'):money(s.profit),
      net:s.net==null?T(s.missing?'Incomplete · missing unit costs':'No expenses recorded'):money(s.net),expenses:money(s.expenses),cogs:s.cogs==null?T('Incomplete'):money(s.cogs),
      shifts:s.shifts.map(x=>x.staff+' · '+stamp(x.createdAt)+' · '+T('Expected cash')+' '+money(op.drawer(state,x).expected)+(x.closedAt?' · '+T('Difference')+' '+money(op.drawer(state,x).discrepancy):'')).join(' / ')||'0',
      movement:num(s.movement),
      best:s.best.slice(0,5).map(p=>p.name+' × '+p.count).join(', ')||T('No sales in this period')}
    return `<div><strong>${T(label)}${Number.isFinite(+range[0])?' · '+date(range[0])+' – '+date(+range[1]-1):''}</strong>
      ${intent.metrics.map(k=>pair(T(insightLabels[k]),esc(values[k]))).join('')}</div>`
  }).join('')
}
function revenueBreakdown(summary){
  const sales=summary.paid.reduce((a,s)=>a+POS.cents(s.total)-POS.cents(s.tax),0)/100
  const refunds=(POS.cents(sales)-POS.cents(summary.revenue))/100
  const max=Math.max(sales,refunds,1)
  const bars=[['Sales excluding tax',sales],['Refunds excluding tax',refunds],['Revenue',summary.revenue]]
  return `<section class="breakdown"><h2>Revenue breakdown</h2>
    ${bars.map(([label,amount])=>`<div class="track ${amount<0?'negative':''}">${pair(label,money(amount))}<div><i style="width:${Math.abs(amount)/max*100}%"></i></div></div>`).join('')}
    ${pair('Cost of goods sold',summary.cogs==null?T('Incomplete'):money(summary.cogs))}
    ${pair('Recorded expenses',money(summary.expenses))}
    ${pair('Estimated operating profit',summary.net==null?T('Incomplete'):money(summary.net))}
    ${!summary.expenseCount?'<p>No expenses recorded</p>':''}
    <p>Estimate uses recorded expenses only. Missing expenses overstate profit.</p>
    ${!summary.orders&&!summary.returns?'<p>No sales in this period</p>':''}</section>`
}
function reports(){
  const summary=Insights.summarize(state,Insights.bounds(period,Insights.clock(state)))
  const {paid}=summary
  const total=list=>list.reduce((sum,s)=>sum+POS.cents(s.total),0)/100
  const method=new Map()
  for(const s of paid)method.set(s.paymentMethod,(method.get(s.paymentMethod)||0)+s.total)
  const stats=[['Revenue',money(summary.revenue),'Banknote'],['Gross profit',summary.missing?T('Incomplete'):money(summary.profit),'ChartColumn'],['Orders',num(summary.orders),'ReceiptText'],['Items sold',num(summary.units),'ShoppingBag'],['Refunds',money(summary.refunds),'Undo2']]
  app.innerHTML=`<div class="wrap">${heading('Reports',`<select id="period" aria-label="Reporting period">${options(Insights.periods,period)}</select>`)}
    ${connected?'<p>Reporting zone · '+esc(state.settings.timeZone||'Server local')+'</p>':''}
    <div class="metrics">${stats.map(([title,value,ico])=>`<div class="box"><div class="row">${icon(ico)}<span>${title}</span></div><strong>${value}</strong></div>`).join('')}</div>
    <p class="basis">Revenue excludes tax and deducts discounts and refunds. Gross profit subtracts unit costs. Orders and units are before returns. Refunds include tax on the return date.</p>
    ${summary.missing?'<p class="cost-note">Missing sale costs. Add unit costs in Inventory for future sales.</p>':''}
    <div class="analysis-grid">${revenueBreakdown(summary)}${askPanel()}</div>
    <div class="columns"><section class="box"><h2>Best sellers</h2>${summary.best.slice(0,8).map(p=>`<div class="list-row">${photo(state.products.find(i=>i.id===p.id)||{})}<strong class="grow">${esc(p.name)}</strong>${num(p.count)} ${T('sold')}</div>`).join('')||empty('ChartColumn','No sales in this period')}</section>
    <div class="stack"><section class="box"><h2>Payments collected</h2>${[...method].map(([n,v])=>`<div class="bar">${pair(esc(n),money(v))}<div><i style="width:${100*v/(total(paid)||1)}%"></i></div></div>`).join('')||empty('Wallet','No payments in this period')}</section>
    <section class="box"><h2>Inventory</h2>${pair('Products',activeProducts().length)}${pair('Total units in stock',num(activeProducts().reduce((a,p)=>a+p.stock,0)))}
    ${pair('Low stock items',low().length)}${btn('alerts','Stock alerts','Bell')}</section></div></div></div>`
}
function settings(){
  const s=state.settings
  app.innerHTML=`<div class="wrap">${heading('Settings',btn('lang',DuiI18n.language==='en'?'မြန်မာ':'English','Languages'))}
  <div class="columns"><section class="box"><h2>Store settings</h2>
    <form class="fields" data-form="settings">
      ${field('Store name','name',s.name,'required maxlength="48"')}${field('Cashier','staff',s.staff,'required maxlength="36"')}
      ${field('Tax rate (%)','taxRate',s.taxRate,'type="number" step=".01" min="0" max="100" required',true)}
      <h3 class="wide">QR labels</h3>
      ${field('Public POS address for QR labels','qrBaseUrl',s.qrBaseUrl,`type="url" maxlength="600" placeholder="Optional: https://your-store.example/"`,true)}
      <p class="wide">Blank prints a plain SKU. For phone links, use your own public HTTPS store address. Devices need matching catalogs and do not share sales.</p>
      <h3 class="wide">Currency conversion</h3>
      ${field('Manual exchange rate (Ks per CNY)','manualRate',s.manualRate,'type="number" min=".0001" step=".0001" placeholder="Optional"',true)}
      <p class="wide">Leave blank to use the last fetched rate. Prices and payments are recorded in kyat.</p>
      <button type="submit" class="btn primary wide">Save changes</button></form></section>
  <div class="stack"><section class="box"><h2>Currency conversion</h2>
    ${pair(s.manualRate?'Manual rate active':'CNY / MMK',POS.rate(state)?'1 CNY = '+num(POS.rate(state))+' Ks':'Rate unavailable')}
    ${s.liveUpdatedAt?`<p>ExchangeRate-API · ${stamp(s.liveUpdatedAt)}</p>`:''}${walkthrough?'':btn('rate','Refresh rate','RefreshCw')}</section>
    ${walkthrough?'<section class="box"><h2>Sample shop</h2><p>This practice session uses sample transactions. Reload to reset. Changes stay in this tab.</p></section>':`<section class="box"><h2>Store data</h2><p>Records stay in this browser. Save a backup before clearing browser data or changing devices.</p>
    <p>${demo?'Demo and store data are kept separate.':'You are using your own store.'}</p>
    <div class="actions">${btn('switch',demo?'Open my store':'Open demo store','Store','btn',keyAttr(demo?'store':'demo'))}
    ${btn('backup','Back up','Download')}<label class="file btn">${icon('Upload')}<span>Restore</span><input id="restore" type="file" accept=".json,application/json" aria-label="Restore"></label></div></section>`}
    <div class="legal"><a href="privacy.html">Privacy Policy</a><a href="terms.html">Terms &amp; Conditions</a></div>
  </div></div></div>`
}
async function refreshRate(button) {
  const original=db
  button.disabled=true
  try{
    const res=await fetch('https://open.er-api.com/v6/latest/CNY',{cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(9000)})
    const rate=Number((await res.json()).rates?.MMK)
    if(!(rate>0&&Number.isFinite(rate)))throw Error()
    if(db!==original||view!=='Settings') return
    change(s=>{s.settings.liveRate=rate;s.settings.liveUpdatedAt=POS.now()},false)
    toast('1 CNY = '+num(rate)+' Ks')
    button.previousElementSibling?.closest('.box')?.querySelector('.pair span:last-child')?.replaceChildren('1 CNY = '+num(POS.rate(state))+' Ks')
  }catch{toast('Rate unavailable. Enter a manual rate.')}
  finally{button.disabled=false}
}
function download(filename,text,type){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([text],{type}))
  link.download='dui-'+(demo?'demo-':'')+filename
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),3000)
}
function exportCsv() {
  const rows=view==='Inventory'?[['SKU','Product','Category','Variant','Price MMK','Price CNY','Stock','Archived'],
    ...state.products.map(p=>[p.sku,p.name,p.category,p.variant,p.price,POS.rate(state)?(p.price/POS.rate(state)).toFixed(2):'',p.stock,!!p.archived])]:
    [['Order','Date','Customer','Items','Payment','Subtotal MMK','Discount','Tax','Total MMK','Refunded at','Refunded MMK','Note'],
    ...state.sales.map(s=>[s.id,s.createdAt,s.customer,sumQty(s),s.paymentMethod,s.subtotal,s.discount||0,s.tax,s.total,s.refundedAt,op.returned(s),s.note])]
  const quote=v=>'"'+String(v??'').replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"'
  download(view+'.csv','\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n'),'text/csv;charset=utf-8')
}
let backup
async function restoreBackup(file){
  if(!file)return
  try{
    const target=db, version=raw
    if(file.size>16*1024*1024)throw Error()
    const contents=await file.text()
    if(db!==target||raw!==version)return
    const s=POS.restore(contents,demo)
    backup={state:s,target,version}
    confirmBox('Restore backup?',esc(s.settings.name)+' · '+s.products.length+' '+T('Products')+' · '+s.sales.length+' '+T('Orders')+'. '+T('This replaces the current store records in this browser.'),'replace','Restore','',true)
  }catch{fail('Choose a valid Dui backup from this store.')}
}
function qrLabels(p){
  const items=p?[p]:activeProducts()
  const tags=items.map(item=>{
    const qr=new QRCode(0,0)
    qr.addData(POS.qrPayload(item,state.settings.qrBaseUrl));qr.make()
    const n=qr.getModuleCount(),path=[]
    for(let y=0;y<n;y++) for(let x=0;x<n;x++) if(qr.isDark(y,x))path.push('M'+x+' '+y+'h1v1h-1z')
    return `<div class="qr"><svg viewBox="-4 -4 ${n+8} ${n+8}" shape-rendering="crispEdges"><path d="${path.join('')}"/></svg><strong>${esc(item.name)}</strong><small>${esc(item.sku)} · ${money(item.price)}</small></div>`
  })
  dialog('QR labels',`<p class="qr-explainer">Scan these labels in Dui POS or with a compatible QR scanner. No ChatGPT account is needed. Leave the public POS address blank for portable SKU labels.</p><div class="labels">${tags.join('')}</div><div class="form-end">${btn('print','Print','Printer','btn primary')}</div>`,p?'':'large')
}
function scan(value){
  const p=POS.scanProduct(state.products,value)
  if(!p) throw Error('No matching products')
  adjust(p.id,1);close();toast(p.name+' · '+T('Added to order'))
}
function stopCamera(){
  capture=null
  stream?.getTracks().forEach(t=>t.stop())
  stream=null
}
async function camera(){
  if(!window.BarcodeDetector||!navigator.mediaDevices?.getUserMedia) return fail('Camera scanning is unavailable. Enter the SKU instead.')
  stopCamera()
  const token=capture={}
  try {
    const detector=new BarcodeDetector()
    const feed=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}})
    if(capture!==token){feed.getTracks().forEach(t=>t.stop());return}
    stream=feed
    const video=$('#video')
    video.hidden=false;video.srcObject=feed;await video.play()
    while(capture===token) {
      const codes=await detector.detect(video)
      if(capture!==token) return
      if(codes.length){stopCamera();video.hidden=true;scan(codes[0].rawValue);return}
      await new Promise(resolve=>setTimeout(resolve,150))
    }
  }catch(e){ if(capture===token){stopCamera();fail('Camera scanning is unavailable. Enter the SKU instead.')}else if(modal.open)fail(e) }
}
function scanDialog(){
  dialog('Scan barcode',`<video id="video" autoplay playsinline muted hidden></video><form data-form="scan">
    ${field('SKU or QR link','code','','autofocus required autocomplete="off"')}
    <div class="form-end">${btn('camera','Use camera','Camera')}<button class="btn primary" type="submit">Add to order</button></div></form>`)
}
function saveProduct(data,id){
  const {name,category,sku,variant}=data
  if(!name||!category||!sku)throw Error('Enter a product name, SKU and category.')
  if(state.products.some(p=>p.id!==id&&p.sku.toLowerCase()===sku.toLowerCase()))throw Error('That SKU is already in use.')
  change(s=>{
    const product={name,category,sku,variant,reorder:Number(data.reorder),unitCost:data.unitCost===''?null:Number(data.unitCost),price:Number(data.price),stock:Number(data.stock),id:id||POS.uid(),...photoDraft}
    POS.validateProduct(product)
    const prev=s.products.find(p=>p.id===id)
    if(prev) {
      const diff=product.stock-prev.stock
      if(diff) s.stockMovements.unshift({staff:s.settings.staff,id:POS.uid(),productName:name,productId:id,quantity:diff,note:'Stock adjustment',createdAt:POS.now()})
      Object.assign(prev,product)
    }else {
      s.products.unshift(product)
      if(product.stock)s.stockMovements.unshift({staff:s.settings.staff,id:POS.uid(),productId:product.id,productName:name,quantity:product.stock,note:'Opening stock',createdAt:POS.now()})
    }
  })
  close()
  if(view==='Register' || search || stock!=='All stock'){resetFilters();render()}
  toast(id?'Product updated.':'Product added to inventory.')
}
const op=Operations
const amountField=(label,name='amount',min=0)=>field(label,name,'',`required type="number" min="${min}" step=".01" max="1000000000000"`,true)
const choose=(label,name,rows)=>`<label class="field wide"><span>${label}</span><select required name="${name}">${rows.map(([id,label])=>`<option value="${esc(id)}">${esc(label)}</option>`).join('')}</select></label>`
const operation=(kind,label,id='')=>btn('operate',label,'','btn',`data-kind="${kind}" ${keyAttr(id)}`)
const cashSummary=x=>{
  const d=op.drawer(state,x)
  return pair('Opening cash',money(x.opening))+pair('Cash sales',money(d.sales))+pair('Cash refunds',money(d.refunds))+pair('Cash movements',money(d.changes))+pair('Expected cash',money(d.expected))+
    (x.closedAt?pair('Counted cash',money(x.counted))+pair('Difference',money(d.discrepancy)):'')
}
function shiftReceipt(x){
  dialog('Shift summary',`<div class="receipt"><h2>${esc(x.staff)}</h2><p>${stamp(x.createdAt)} — ${x.closedAt?stamp(x.closedAt):T('Open')}</p>
    ${cashSummary(x)}<hr>${x.moves.map(m=>pair(esc(m.note)+' · '+stamp(m.createdAt),esc(m.direction)+' '+money(m.amount))).join('')}</div>
    <div class="form-end">${btn('print','Print','Printer','btn primary')}</div>`)
}
function operationsPage(){
  const shift=op.current(state)
  app.innerHTML=`<div class="wrap">${heading('Operations',btn('page','Register','LayoutGrid','btn',keyAttr('Register')))}
  <div class="columns"><div class="stack">
    <section class="box"><h2>Cash drawer</h2>
      ${shift?`<p>${esc(shift.staff)} · ${stamp(shift.createdAt)}</p>${cashSummary(shift)}
        <div class="actions">${operation('cashMove','Cash in / out')}${operation('closeShift','Close shift')}</div>`:
        '<p>Open a shift before trading to reconcile cash. Earlier transactions stay outside the shift.</p>'+operation('openShift','Open shift')}
    </section>
    <section class="box"><h2>Shift history</h2>${state.shifts.map(x=>`<div class="list-row"><span class="grow">${esc(x.staff)}<small>${stamp(x.createdAt)}</small></span>${x.closedAt?money(op.drawer(state,x).discrepancy):T('Open')}${btn('shiftReceipt','Summary','','btn',keyAttr(x.id))}</div>`).join('')||'<p>No shifts yet</p>'}</section>
  </div><div class="stack">
    <section class="box"><h2>Operating expenses</h2><p>Record expenses once. If you pay from the drawer, also record cash out for reconciliation.</p>
    ${operation('expense','Add expense')}
    ${state.expenses.map(e=>`<div class="list-row"><span class="grow">${esc(e.category)} · ${esc(e.note)}<small>${stamp(e.createdAt)} · ${esc(e.staff)}</small></span>${money(e.amount)}</div>`).join('')}</section>
    <section class="box"><h2>Purchasing</h2>${btn('purchasing','Suppliers & purchases','Package')}</section>
  </div></div></div>`
}
function purchasing(){
  const content=state.purchases.map(p=>{
    const item=state.products.find(x=>x.id===p.productId),supplier=state.suppliers.find(x=>x.id===p.supplierId)
    const received=p.quantity-op.outstanding(p)
    return `<div class="purchase-line"><div class="row">${photo(item)}<div class="grow"><strong>${esc(item.name)} · ${esc(item.sku)}</strong><small>${esc(supplier.name)}</small></div>
    ${op.outstanding(p)?operation('receivePO','Receive',p.id):T('Received')}</div>
    <div class="delivery-progress">${pair('Received',num(received)+' / '+num(p.quantity))}<progress aria-label="Received" value="${received}" max="${p.quantity}"></progress></div>
    ${pair(money(p.cost)+' × '+num(p.quantity),money(p.cost*p.quantity))}
    <small>PO ${esc(p.id.slice(0,8))} · ${stamp(p.createdAt)}</small>
    ${p.receipts.map(r=>`<small>+${r.quantity} · ${stamp(r.createdAt)} · ${esc(r.staff)}</small>`).join('')}</div>`
  }).join('')
  dialog('Suppliers & purchases',`<div class="actions">${operation('supplier','Add supplier')}${state.suppliers.length&&activeProducts().length?operation('purchase','New purchase'):''}</div>
    <p>Choose a supplier and product to order stock. Receiving updates unit cost for future sales.</p>
    ${content}<hr><h2>Suppliers</h2>${state.suppliers.map(x=>pair(esc(x.name),esc(x.contact))).join('')||'<p>Add a supplier to create your first purchase order.</p>'}`,'purchase-book')
}
function operationForm(kind,id){
  const note=field('Reason','note','','required maxlength="160"',true)
  const qty=max=>field('Quantity','quantity',max||1,'required type="number" min="1" step="1" max="'+(max||1000000)+'"',true)
  const choices=list=>list.map(x=>[x,x])
  const forms={
    openShift:()=>['Open shift',amountField('Opening cash')],
    closeShift:()=>['Close shift','<div class="wide">'+cashSummary(op.current(state))+'</div>'+amountField('Counted cash')],
    cashMove:()=>['Cash in / out',choose('Direction','direction',choices(['In','Out']))+amountField('Amount (Ks)','amount',.01)+note],
    expense:()=>['Add expense',choose('Category','category',choices(op.categories))+amountField('Amount (Ks)','amount',.01)+note],
    supplier:()=>['Add supplier',field('Supplier','name','','required maxlength="160"',true)+field('Contact','contact','','maxlength="160"',true)],
    purchase:()=>['New purchase',choose('Supplier','supplierId',state.suppliers.map(x=>[x.id,x.name]))+choose('Product','productId',activeProducts().map(x=>[x.id,x.sku+' · '+x.name]))+qty()+amountField('Unit cost','cost')],
    receivePO:()=>['Receive stock',qty(op.outstanding(state.purchases.find(x=>x.id===id)))+'<p class="wide">This updates the product unit cost.</p>']
  }
  const [title,content]=forms[kind]()
  dialog(title,`<form data-form="operation" class="fields" data-kind="${kind}" ${keyAttr(id)}>${content}${formEnd('Save')}</form>`)
}
function refundForm(o){
  const left=op.remaining(o)
  dialog('Refund',`<form data-form="return" ${keyAttr(o.id)}>
    <p>Choose units to restock. Return payment separately using the original method.</p>
    ${o.items.map((i,n)=>`<label class="list-row"><span class="grow">${esc(i.name)}<small>${left[n]} / ${i.quantity} · ${money(i.price)}</small></span>
    <input class="return-qty" name="q${n}" type="number" min="0" max="${left[n]}" step="1" required value="${left[n]}"></label>`).join('')}
    <div id="returnTotal" role="status"></div>${formEnd('Record refund','','danger')}</form>`)
  refundPreview()
}
function refundPreview(){
  const form=$('[data-form=return]')
  try{
    const q=op.quote(state.sales.find(x=>x.id===form.dataset.id),Array.from(form.querySelectorAll('input'),i=>i.valueAsNumber))
    $('#returnTotal').innerHTML=pair('Discount',money(q.discount))+pair('Tax',money(q.tax))+pair('Refund',money(q.total),'total')
    form.querySelector('[type=submit]').disabled=false
  }catch{$('#returnTotal').textContent=T('Check refundable quantities');form.querySelector('[type=submit]').disabled=true}
}
async function importCatalog(file){
  if(!file)return
  const target=db,version=raw
  try{
    if(file.size>1024*1024)throw Error('Catalog exceeds 1 MiB')
    const rows=JSON.parse(await file.text())
    if(target!==db||version!==raw)return
    op.importProducts(structuredClone(state),rows)
    pendingCatalog={rows,target,version}
    confirmBox('Import products?',num(rows.length)+' · '+T('Products'),'applyCatalog','Import')
  }catch(e){fail('Check the JSON catalog, SKUs and amounts.')}
}
let pendingCatalog
function submit(e){
  e.preventDefault()
  const form=e.target, id=form.dataset.id, k=form.dataset.form
  const data=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,['password','current'].includes(k)?String(v):String(v).trim()]))
  try {
    if(connected&&connectedForm(k,form,id,data))return
    if(k==='operation'){
      const kind=form.dataset.kind
      for(const key of ['cost','amount','quantity'])if(key in data)data[key]=Number(data[key])
      change(s=>op.command(s,kind,{...data,id}))
      close()
      if(['purchase','supplier','receivePO'].includes(kind))purchasing()
      if(kind==='closeShift')shiftReceipt(state.shifts[0])
      return
    }
    if(k==='return'){
      const q=state.sales.find(x=>x.id===id).items.map((_,i)=>Number(data['q'+i]))
      change(s=>POS.refund(s,id,q))
      receipt(state.sales.find(x=>x.id===id));return
    }
    if(k==='ask')return answer(data.question)
    if(k==='product')return saveProduct(data,id)
    if(k==='scan')return scan(data.code)
    if(k==='pay'){
      const sale=change(s=>POS.checkout(s,payment,data.cash))
      slide=false;search='';cat='All items';render();receipt(sale,true);return
    }
    if(k==='settings'){
      if(!data.name||!data.staff)throw Error('Enter a store name and cashier.')
      if(data.qrBaseUrl)POS.qrPayload({sku:'check',id:'check'},data.qrBaseUrl)
      change(s=>Object.assign(s.settings,{name:data.name,staff:data.staff,qrBaseUrl:data.qrBaseUrl,taxRate:Number(data.taxRate),manualRate:data.manualRate?Number(data.manualRate):null}))
      toast('Changes saved');return
    }
    if(k==='receive'){
      change(s=>{
        const p=s.products.find(p=>p.id===id)
        const quantity=Number(data.quantity)
        if(!Number.isSafeInteger(quantity)||quantity<1||quantity>1000000)throw Error('Invalid quantity')
        p.stock+=quantity
        POS.validateProduct(p)
        s.stockMovements.unshift({staff:s.settings.staff,productId:id,productName:p.name,quantity:Number(data.quantity),note:data.note,createdAt:POS.now(),id:POS.uid()})
      })
      toast('Stock updated')
    }else if(k==='customer'||k==='note')change(s=>{s.cart[k]=data[k]})
    else if(k==='discount'){
      if(Number(data.discount)>(data.unit==='%'?100:POS.totals(state).subtotal))throw Error('Discount exceeds the order amount.')
      change(s=>{s.cart.unit=data.unit;s.cart.discount=Number(data.discount)})
    }
    close()
  }catch(err){fail(err)}
}
document.addEventListener('submit',submit)
function act(a,id,el){
  if(walkthrough&&['start','replace','rate'].includes(a)){toast('Unavailable in the sample shop');return}
  if(connected&&connectedAction(a,id,el))return
  const p=state.products.find(p=>p.id===id)
  switch(a){
    case 'stockTab':stock=id;$('#stockFilter').value=id;inventoryTable();break
    case 'layout':
      compactCatalog=!compactCatalog
      $('#products').classList.toggle('compact',compactCatalog)
      el.setAttribute('aria-pressed',String(compactCatalog))
      break
    case 'plotMetric':case 'plotDay':{
      if(a==='plotMetric')plotKey=id
      else plotDay=Number(id)
      const panel=$('#weekly')
      panel.innerHTML=weekly()
      DuiI18n.apply(panel)
      panel.querySelector('[data-act="'+a+'"][aria-pressed=true]').focus({preventScroll:true})
      break
    }
    case 'prompt':
      $('[name=question]').value=T(prompts[id])
      answer(prompts[id]);break
    case 'retry':location.reload();break
    case 'page':go(id);break
    case 'switch':
      if(walkthrough)return
      if(id==='store'&&!storeStorage().getItem(POS.key)&&demo) {
        confirmBox('Open my store','Start with an empty catalog and your own store settings. The demo stays separate.','start','Open my store')
      }else load(id==='demo')
      break
    case 'start':close();load(false);go('Settings');break
    case 'lang':DuiI18n.setLanguage(DuiI18n.language==='my'?'en':'my');render();break
    case 'close':close();break
    case 'reset':resetFilters();render();break
    case 'category':cat=id;render();$('.catalog').scrollTop=0;$('.chip.on').scrollIntoView({block:'nearest',inline:'nearest'});break
    case 'add':adjust(id,1);break
    case 'minus':adjust(id,-1);break
    case 'remove':adjust(id,-Infinity);break
    case 'cart':slide=true;app.classList.add('opened');break
    case 'back':slide=false;app.classList.remove('opened');break
    case 'hold':change(s=>POS.hold(s));go('Register');toast('Order held');break
    case 'resume':change(s=>POS.resume(s,id));go('Register');slide=true;app.classList.add('opened');break
    case 'drop':confirmBox('Delete held order?','This removes the held order.','deleteHeld','Delete',id,true);break
    case 'deleteHeld':change(s=>{s.held=s.held.filter(h=>h.id!==id)});cartDetail('held');break
    case 'clear':confirmBox('Clear order?','This removes the items, customer and discount.','clearNow','Clear order','',true);break
    case 'clearNow':change(s=>{s.cart=POS.emptyCart()});close();break
    case 'held':case 'discount':case 'customer':case 'note':cartDetail(a);break
    case 'pay':payDialog();break
    case 'method':payDialog(id);break
    case 'tender':modal.querySelector('[name=cash]').value=id;updateCash();break
    case 'receipt':receipt(state.sales.find(s=>s.id===id));break
    case 'print':printDocument();break
    case 'refund':refundForm(state.sales.find(x=>x.id===id));break
    case 'operate':operationForm(el.dataset.kind,id);break
    case 'shiftReceipt':shiftReceipt(state.shifts.find(x=>x.id===id));break
    case 'purchasing':purchasing();break
    case 'catalogTools':
      dialog('Catalog tools',`<div class="actions">${btn('stocklog','Stock history','History')}${btn('export','Export CSV','Download')}</div>
        <hr><p>JSON adds new products only. Use unique SKUs and an array of up to 1,000 products (1 MiB). Download the catalog for a template.</p>
        <div class="actions">${btn('catalogExport','Export JSON','Download')}<label class="btn file"><span>Import JSON</span><input type="file" id="catalogFile" accept=".json"></label></div>`)
      break
    case 'catalogExport':download('products.json',JSON.stringify(activeProducts().map(({sku,name,category,price,unitCost,stock,variant,reorder})=>({sku,name,category,price,unitCost,stock,variant,reorder})),null,2),'application/json');break
    case 'applyCatalog':
      if(!pendingCatalog||pendingCatalog.target!==db||pendingCatalog.version!==raw)throw Error('Review and retry')
      change(s=>op.importProducts(s,pendingCatalog.rows));pendingCatalog=null;close();break
    case 'edit':productDialog(p);break
    case 'removePhoto':photoDraft={image:null,photo:null};$('#draft').innerHTML=photo(photoDraft);$('#upload').value='';break
    case 'archive':
      if([state.cart,...state.held].some(c=>c.items.some(i=>i.id===id)))throw Error('Remove this product from open and held orders first.')
      confirmBox('Archive product?',esc(p.name)+' · '+T('You can restore it in Inventory.'),'archiveNow','Archive',id,true);break
    case 'archiveNow':case 'restore':change(s=>{s.products.find(i=>i.id===id).archived=a==='archiveNow'});close();toast(a==='restore'?'Product restored':'Product archived');break
    case 'alerts':alerts();break
    case 'receive':stockDialog(p);break
    case 'stocklog':stockLog();break
    case 'labels':qrLabels(p);break
    case 'export':exportCsv();break
    case 'backup':download('backup.json',JSON.stringify({format:'dui-backup-1',demo,state}),'application/json');break
    case 'replace':
      if(!backup||backup.target!==db||backup.version!==raw)throw Error('The store changed in another tab. Review and retry.')
      change(s=>Object.assign(s,backup.state));backup=null;close();toast('Backup restored');break
    case 'scan':scanDialog();break
    case 'camera':camera();break
    case 'rate':refreshRate(el);break
  }
}
function dismiss(){
  if(!pop)return
  pop=''
  document.querySelectorAll('.menu').forEach(m=>m.remove())
}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-act]'), a=b?.dataset.act,id=b?.dataset.id||''
  if(a==='pop'){
    const same=pop===id
    dismiss()
    if(!same){
      pop=id
      if(id==='more')cartPanel()
      else renderHeader()
      document.querySelector('.menu button:not(:disabled)')?.focus()
    }
    return
  }
  dismiss()
  if(e.target===modal){
    const r=modal.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
  }
  if(b&&!b.disabled)try{act(a,id,b)}catch(err){fail(err)}
})
document.addEventListener('input',e=>{
  if(e.target.id==='search'){
    search=e.target.value
    if(view==='Register'){products();$('.catalog').scrollTop=0}
    else if(view==='Orders')orderTable()
    else inventoryTable()
  }
  if(e.target.classList.contains('return-qty'))refundPreview()
  if(e.target.name==='cash')updateCash()
})
document.addEventListener('change',e=>{
  const el=e.target
  if(connected&&el.id==='serverImport'){previewShop(el.files[0]);el.value=''}
  if(el.id==='catalogFile'){importCatalog(el.files[0]);el.value=''}
  if(el.id==='upload')upload(el.files[0])
  if(el.id==='restore'){restoreBackup(el.files[0]);el.value=''}
  if(el.id==='period'){period=el.value;render()}
  if(el.id==='stockFilter'){stock=el.value;inventoryTable()}
  if(el.id==='orderStatus'){orderStatus=el.value;orderTable()}
})
document.addEventListener('keydown',e=>{
  if(modal.open||connected&&(!account||working||retry))return
  if(e.key==='Escape'){if(pop)dismiss();else if(slide)act('back');return}
  if(e.target.id==='search'&&e.key==='Enter'&&view==='Register'&&search.trim()){
    try{
      const matches=filteredProducts()
      if(activeProducts().some(p=>p.sku.toLowerCase()===search.trim().toLowerCase()))scan(search)
      else if(matches.length===1)adjust(matches[0].id,1)
      else scan(search)
      search='';e.target.value='';products()
    }catch(err){fail(err)}
    return
  }
  if(e.target.matches('input,textarea,select'))return
  if(e.key==='F2'&&view==='Register'&&state.cart.items.length){e.preventDefault();act('pay','');return}
  if(e.key==='/'&&$('#search')){e.preventDefault();$('#search').focus()}
})
modal.addEventListener('cancel',stopCamera)
window.addEventListener('pagehide',()=>{stopCamera();if(connected)signIn()})
window.addEventListener('storage',e=>{
  if(e.key===db&&e.newValue!==raw){
    close();load(demo);toast('Updated from another tab')
  }
})
function boot(){
  if(connected){
    signIn()
    if(document.documentElement.hasAttribute('data-hosted-stage')){
      DuiSession.resume().then(async session=>{
        if(!session)return
        await online(async()=>{
          view='Register';await hydrate()
          if(!cashier()&&!state.products.length)go('Overview')
          if(session.sku){try{scan(session.sku)}catch(e){fail(e)}}
        })
      }).catch(()=>signIn('Sign-in expired. Please sign in again.'))
    }
    window.addEventListener('offline',()=>{if(account&&!retry)notice('Offline. Your draft is in memory. Reconnect to save changes.')})
    return
  }
  try{load(storeStorage().getItem('dui-active')==='demo'||(!storeStorage().getItem('dui-active')&&!storeStorage().getItem(POS.key)))}
  catch{load(false)}
  if(state&&new URLSearchParams(location.search).has('add')){
    try{scan(location.href)}catch(e){fail(e)}
    history.replaceState(null,'',location.pathname)
  }
}
boot()

})()
