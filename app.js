'use strict'
;(() => {
const $=q=>document.querySelector(q), topbar=$('#top'), app=$('#app'), modal=$('#modal')
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icon=(name,size=19)=>`<svg width="${size}" height="${size}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round">${icons[name]||''}</svg>`
const T=s=>DuiI18n.t(s)
const num=n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:2})
const money=n=>num(n)+' Ks'
const yuan=(n,r)=>r?`<small>¥${(n/r).toFixed(2)}</small>`:''
const sumQty=c=>c.items.reduce((a,b)=>a+b.quantity,0)
const stamp=date=>new Date(date).toLocaleString(DuiI18n.language==='my'?'my-MM':'en-GB',{month:'short',day:'numeric',year:'numeric',hour:'2-digit',minute:'2-digit'})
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
const low=()=>activeProducts().filter(p=>p.stock<=5)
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
function load(isDemo) {
  try {
    demo=isDemo
    db=demo?POS.demoKey:POS.key
    raw=localStorage.getItem(db)
    state=POS.read(raw,demo)
    localStorage.setItem('dui-active',demo?'demo':'store')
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
  const serialized=JSON.stringify(copy)
  if(localStorage.getItem(db)!==raw) {
    close(); load(demo)
    throw Error('The store changed in another tab. Review and retry.')
  }
  try{ localStorage.setItem(db,serialized) }
  catch{throw Error('Could not save changes to this browser.')}
  raw=serialized;state=copy
  if(refresh) render()
  return result
}
function resetFilters(){search='';cat='All items';stock='All stock';orderStatus='All orders';slide=false;pop=''}
function go(page) {close();view=page;resetFilters();render()}
function photo(p) {
  let content=icon('Package',28)
  if(typeof p.image==='string' && /^data:image\/(jpeg|webp|png|gif);base64,/.test(p.image))
    content=`<img src="${esc(p.image)}" alt="">`
  else if(Number.isInteger(p.photo)&&p.photo>=0&&p.photo<16)
    content=`<i class="sample" style="background-position:${p.photo%4*100/3}% ${Math.floor(p.photo/4)*100/3}%"></i>`
  return `<span class="photo" aria-hidden="true">${content}</span>`
}
function renderHeader() {
  const entries=[['Register','LayoutGrid'],['Orders','ReceiptText'],['Inventory','Package'],['Reports','ChartNoAxesCombined']]
  const menu=(action,label,ico,id='')=>btn(action,label,ico,'menu-item',keyAttr(id))
  const initials=state.settings.staff.trim().split(/\s+/).map(n=>[...n][0]).slice(0,2).join('').toUpperCase()
  const switcher=`<div class="menu-title">Switch store</div>${['demo','store'].map((mode,i)=>`<button class="menu-item" data-act="switch" data-id="${mode}">${icon(i?'Store':'ShoppingBag')}<span>${i?'My store':'Demo store'}</span>${demo===!i?icon('Check',17):''}</button>`).join('')}<hr>${menu('page','Store settings','Settings','Settings')}`
  const profile=`<div class="menu-title">${esc(state.settings.staff)}</div>${menu('page','Settings','Settings','Settings')}${menu('lang',DuiI18n.language==='en'?'မြန်မာ':'English','Languages')}`
  topbar.innerHTML=`<button class="brand" data-act="page" data-id="Register"><img src="assets/dui.svg" width="34" height="36" alt="">Dui</button>
    <div class="divider"></div><nav aria-label="Main navigation">${entries.map(([name,ico])=>btn('page',name,ico,view===name?'nav active':'nav',keyAttr(name)+(view===name?' aria-current="page"':''))).join('')}</nav>
    <div class="head-spacer"></div>
    <div class="anchor"><button class="store" data-act="pop" data-id="store">${icon('Store',19)}<span>${demo?'Demo store':esc(state.settings.name)}</span>${icon('ChevronDown',15)}</button>${pop==='store'?`<div class="menu">${switcher}</div>`:''}</div>
    <div class="divider small"></div>
    <button class="icon-btn notify" aria-label="Stock alerts" title="Stock alerts" data-act="alerts">${icon('Bell',21)}${low().length?'<i></i>':''}</button>
    <div class="anchor"><button class="avatar" data-act="pop" data-id="profile" aria-label="Profile and settings">${esc(initials)}</button>${pop==='profile'?`<div class="menu">${profile}</div>`:''}</div>`
  DuiI18n.apply(topbar)
}
function render(){
  const scroll=$('.catalog')?.scrollTop||0,cartScroll=$('.cart-list')?.scrollTop||0
  renderHeader()
  app.className=view==='Register'?'register'+(slide?' opened':''):'secondary'
  if(view==='Register') register()
  else if(view==='Inventory') inventory()
  else if(view==='Orders') orders()
  else if(view==='Reports') reports()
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
    <div class="chips">${cats.map(c=>btn('category',esc(c),categoryIcons[c]||'Tag','chip'+(cat===c?' on':''),keyAttr(c)+` aria-pressed="${cat===c}"`)).join('')}</div></div>
    <div id="products" class="products"></div></section>
    <aside class="order" aria-label="Current order"></aside><div id="mobile"></div>`
  products(); cartPanel()
}
const filteredProducts=()=>activeProducts().filter(p=>(cat==='All items'||cat===p.category)&&[p.name,p.sku,p.variant,p.category].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
function products() {
  const found=filteredProducts()
  $('#hits').textContent=found.length
  $('#products').innerHTML=found.map(p=>`<button class="product" data-act="add" ${keyAttr(p.id)} ${p.stock?'':'disabled'} aria-label="Add ${esc(p.name)}, ${money(p.price)}" title="${esc(p.name)} · ${esc(p.sku)} · ${p.stock} ${T('in stock')}">
    <span class="shot">${photo(p)}${p.stock<=5?`<span class="stock-flag ${p.stock?'':'out'}">${p.stock?DuiI18n.format('{count} left',{count:p.stock}):'Out of stock'}</span>`:''}</span>
    <span class="caption"><span class="product-copy"><strong>${esc(p.name)}</strong><span class="price">${money(p.price)}${yuan(p.price,POS.rate(state))}</span></span><span class="add">${icon('Plus',18)}</span></span>
    </button>`).join('')||empty('PackageOpen',activeProducts().length?'No matching products':'Your inventory is empty',activeProducts().length?btn('reset','Clear filters'):btn('edit','Add a product','Plus','btn primary'))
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
      ${ib('minus','Decrease quantity','Minus',p.id)}<span>${p.quantity}</span>${ib('add','Increase quantity','Plus',p.id)}</div>
      ${ib('remove','Remove item','Trash2',p.id,'icon-btn remove')}</div></div></div>`).join('')||empty('ShoppingBag','Your order is empty','<p>Choose a product or scan a barcode.</p>')}</div>
    <div class="summary"><div class="tools">
    ${btn('discount',t.discount?'Edit discount':'Discount','BadgePercent','btn'+(t.discount?' marked':''),n?'':'disabled')}
    ${btn('note',c.note?'Edit note':'Add note','StickyNote','btn'+(c.note?' marked':''))}
    </div>
    ${bill(t,n)}${POS.rate(state)?pair('CNY',yuan(t.total,POS.rate(state)),'cny'):''}
    <button data-act="pay" class="charge" ${n?'':'disabled'}>${icon('CreditCard',22)}<span>Charge</span><span class="charge-value">${money(t.total)}</span></button></div>`
  $('#mobile').innerHTML=`<button data-act="cart" class="charge">${icon('ShoppingBag')}<span>View order</span><span class="bubble">${n}</span><span class="grow"></span>${money(t.total)}</button>`
  DuiI18n.apply($('.order'));DuiI18n.apply($('#mobile'))
}
function adjust(id,by){
  const priorScroll=$('.cart-list').scrollTop
  const had=state.cart.items.some(i=>i.id===id)
  change(s=>POS.adjust(s,id,by),false)
  cartPanel()
  $('.cart-list').scrollTop=had?priorScroll:$('.cart-list').scrollHeight
  const card=[...document.querySelectorAll('.product')].find(b=>b.dataset.id===id)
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
    <div class="due"><span>Total due</span><strong>${money(total)}</strong>${yuan(total,POS.rate(state))}</div>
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
  const details=`<div class="receipt"><h2>${esc(s.store||state.settings.name)}</h2><p>${esc(s.id)} · ${stamp(s.createdAt)}</p>
    ${s.refundedAt?`<p class="red">${T('Refunded')} · ${stamp(s.refundedAt)}</p>`:''}
    ${pair('Customer',esc(s.customer))}${s.staff?pair('Cashier',esc(s.staff)):''}${pair('Payment',esc(s.paymentMethod||'Not recorded'))}
    <hr>${s.items.map(p=>pair(`<strong>${esc(p.name)}</strong><small>${p.quantity} × ${money(p.price)}</small>`,money(p.quantity*p.price))).join('')}<hr>
    ${bill(s)}${s.exchangeRate?pair('CNY',yuan(s.total,s.exchangeRate)):''}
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
  app.innerHTML=`<div class="wrap">${heading('Inventory',btn('stocklog','Stock history','History')+btn('export','Export CSV','Download')+btn('edit','Add product','Plus','btn primary'))}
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
  const rows=state.products.filter(p=>(
    stock==='Archived'?p.archived:!p.archived&&(stock==='All stock'||(stock==='Low stock'?p.stock<=5:p.stock===0))
  )&&[p.name,p.sku,p.category].join(' ').toLowerCase().includes(search.trim().toLowerCase())).map(p=>`
    <tr><td><button class="inline-product" data-act="edit" ${keyAttr(p.id)}>${photo(p)}<span><strong>${esc(p.name)}</strong><small>${esc(p.sku)}</small></span></button></td>
    <td>${esc(p.category)}</td><td>${money(p.price)}${yuan(p.price,POS.rate(state))}</td>
    <td><span class="status ${p.stock<=5?(p.stock?'warn':'bad'):''}">${p.stock} ${T('in stock')}</span></td>
    <td><div class="actions">${p.archived?btn('restore','Restore','ArchiveRestore','btn',keyAttr(p.id)):
        ib('receive','Receive stock','PackagePlus',p.id)+ib('labels','QR label','QrCode',p.id)+ib('edit','Edit product','Pencil',p.id)}</div></td></tr>`)
  $('#results').innerHTML=table(['Product','Category','Price','Stock','Actions'],rows,'No matching products')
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
    ${field('Quantity in stock','stock',p?.stock,'type="number" min="0" max="1000000" step="1" required')}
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
  <div class="wide inline-product">${photo(p)}<div><strong>${esc(p.name)}</strong><small>${p.stock} ${T('in stock')}</small></div></div>
  ${field('Quantity','quantity','','autofocus type="number" min="1" max="1000000" step="1" required',true)}
  ${field('Note','note','','maxlength="120"',true)}${formEnd('Receive stock','PackagePlus')}</form>`)
}
function stockLog(){
  dialog('Stock history',state.stockMovements.map(m=>`<div class="list-row"><div class="grow"><strong>${esc(m.productName)}</strong><small>${stamp(m.createdAt)} · ${esc(m.note||'')}</small></div><b>${m.quantity>0?'+':''}${esc(m.quantity)}</b></div>`).join('')||empty('History','No stock adjustments yet'))
}
function alerts() {
  dialog('Stock alerts',low().map(p=>`<div class="list-row">${photo(p)}<div class="grow"><strong>${esc(p.name)}</strong><small>${p.stock} ${T('in stock')}</small></div>${btn('receive','Receive stock','','btn',keyAttr(p.id))}</div>`).join('')||empty('CircleCheck','All stock levels look good'))
}
function orders(){
  app.innerHTML=`<div class="wrap">${heading('Orders',btn('held','Held orders','Clock')+btn('export','Export CSV','Download')+btn('page','New sale','Plus','btn primary',keyAttr('Register')))}
    <div class="table-card"><div class="table-tools">${searchBox('Search order or customer')}
    <select id="orderStatus" aria-label="Order status">${options(['All orders','Paid','Refunded'],orderStatus)}</select></div>
    <div class="table-scroll" id="results"></div></div></div>`
  orderTable()
}
function orderTable(){
  const rows=state.sales.slice().reverse().filter(s=>(orderStatus==='All orders'||(orderStatus==='Paid'?!s.refundedAt:s.refundedAt))&&
    [s.id,s.customer,s.note,...s.items.map(i=>i.name)].join(' ').toLowerCase().includes(search.trim().toLowerCase())).map(s=>`
    <tr><td><strong>${esc(s.id)}</strong><small>${stamp(s.createdAt)}</small></td><td>${esc(s.customer)}</td>
    <td>${sumQty(s)}</td><td>${esc(s.paymentMethod)}</td><td><span class="status ${s.refundedAt?'warn':''}">${s.refundedAt?'Refunded':'Paid'}</span></td>
    <td><strong>${money(s.total)}</strong>${yuan(s.total,s.exchangeRate)}</td><td>${btn('receipt','Receipt','ReceiptText','btn',keyAttr(s.id))}</td></tr>`)
  $('#results').innerHTML=table(['Order','Customer','Items','Payment','Status','Total',''],rows,state.sales.length?'No matching orders':'No completed sales yet')
  DuiI18n.apply($('#results'))
}
function reports(){
  const start=new Date()
  start.setHours(0,0,0,0)
  start.setDate(start.getDate()-({'Today':0,'Last 7 days':6,'Last 30 days':29,'All time':0}[period]))
  const recent=date=>period==='All time'||new Date(date)>=start
  const paid=state.sales.filter(s=>recent(s.createdAt)), refunds=state.sales.filter(s=>s.refundedAt&&recent(s.refundedAt))
  const total=list=>list.reduce((sum,s)=>sum+POS.cents(s.total),0)/100
  const net=total(paid)-total(refunds)
  const grouped=new Map(),method=new Map()
  for(const s of paid){
    method.set(s.paymentMethod,(method.get(s.paymentMethod)||0)+s.total)
    for(const p of s.items) {
      const prev=grouped.get(p.id)||{name:p.name,count:0,product:state.products.find(i=>i.id===p.id)}
      prev.count+=p.quantity;grouped.set(p.id,prev)
    }
  }
  const stats=[['Sales less refunds',money(net),'Banknote'],['Orders',num(paid.length),'ReceiptText'],['Items sold',num(paid.reduce((a,s)=>a+sumQty(s),0)),'ShoppingBag'],['Refunds',money(total(refunds)),'Undo2']]
  app.innerHTML=`<div class="wrap">${heading('Reports',`<select id="period" aria-label="Reporting period">${options(['Today','Last 7 days','Last 30 days','All time'],period)}</select>`)}
    <div class="metrics">${stats.map(([title,value,ico])=>`<div class="box"><div class="row">${icon(ico)}<span>${title}</span></div><strong>${value}</strong></div>`).join('')}</div>
    <div class="columns"><section class="box"><h2>Best sellers</h2>${[...grouped.values()].sort((a,b)=>b.count-a.count).slice(0,8).map(p=>`<div class="list-row">${photo(p.product||{})}<strong class="grow">${esc(p.name)}</strong>${num(p.count)} ${T('sold')}</div>`).join('')||empty('ChartColumn','No sales in this period')}</section>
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
      ${field('Public POS address for QR labels','qrBaseUrl',s.qrBaseUrl,`type="url" maxlength="600" placeholder="${esc(location.origin+location.pathname)}"`,true)}
      ${field('Manual exchange rate (Ks per CNY)','manualRate',s.manualRate,'type="number" min=".0001" step=".0001" placeholder="Optional"',true)}
      <p class="wide">Leave blank to use the last fetched rate. Prices and payments are recorded in kyat.</p>
      <button type="submit" class="btn primary wide">Save changes</button></form></section>
  <div class="stack"><section class="box"><h2>Currency conversion</h2>
    ${pair(s.manualRate?'Manual rate active':'CNY / MMK',POS.rate(state)?'1 CNY = '+num(POS.rate(state))+' Ks':'Rate unavailable')}
    ${s.liveUpdatedAt?`<p>ExchangeRate-API · ${stamp(s.liveUpdatedAt)}</p>`:''}${btn('rate','Refresh rate','RefreshCw')}</section>
    <section class="box"><h2>Store data</h2><p>Records stay in this browser. Save a backup before clearing browser data or changing devices.</p>
    <p>${demo?'Demo and store data are kept separate.':'You are using your own store.'}</p>
    <div class="actions">${btn('switch',demo?'Open my store':'Open demo store','Store','btn',keyAttr(demo?'store':'demo'))}
    ${btn('backup','Back up','Download')}<label class="file btn">${icon('Upload')}<span>Restore</span><input id="restore" type="file" accept=".json,application/json" aria-label="Restore"></label></div></section>
    <div class="legal"><a href="privacy.html">Privacy Policy</a><a href="terms.html">Terms &amp; Conditions</a></div>
  </div></div></div>`
}
async function refreshRate(button) {
  const original=db
  button.disabled=true
  try{
    const res=await fetch('https://open.er-api.com/v6/latest/CNY',{cache:'no-store',signal:AbortSignal.timeout(9000)})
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
    [['Order','Date','Customer','Items','Payment','Subtotal MMK','Discount','Tax','Total MMK','Refunded at','Note'],
    ...state.sales.map(s=>[s.id,s.createdAt,s.customer,sumQty(s),s.paymentMethod,s.subtotal,s.discount||0,s.tax,s.total,s.refundedAt,s.note])]
  const quote=v=>'"'+String(v??'').replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"'
  download(view+'.csv','\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n'),'text/csv;charset=utf-8')
}
let backup
async function restoreBackup(file){
  if(!file)return
  try{
    const data=JSON.parse(await file.text())
    if(data.format!=='dui-backup-1'||data.demo!==demo)throw Error()
    if(!data.state || !Array.isArray(data.state.products) || !Array.isArray(data.state.sales))throw Error()
    const s=POS.read(JSON.stringify(data.state),demo)
    const validMoney=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=100000000000000
    const ids=new Set(s.products.map(p=>p.id))
    if(ids.size!==s.products.length||s.products.some(p=>typeof p.id!=='string'||typeof p.sku!=='string'||typeof p.name!=='string'||
      typeof p.category!=='string'||!validMoney(p.price)||!Number.isSafeInteger(p.stock)||p.stock<0))throw Error()
    if(typeof s.settings.name!=='string'||typeof s.settings.staff!=='string'||!validMoney(s.settings.taxRate)||s.settings.taxRate>100)throw Error()
    for(const c of [s.cart,...s.held,...s.sales]){
      if(!Array.isArray(c.items)||c.items.some(i=>!Number.isInteger(i.quantity)||i.quantity<1))throw Error()
    }
    for(const c of [s.cart,...s.held]){
      if(c.items.some(i=>!ids.has(i.id))||new Set(c.items.map(i=>i.id)).size!==c.items.length)throw Error()
      POS.totals(s,c)
    }
    if(s.sales.some(o=>typeof o.id!=='string'||!validMoney(o.total)||!validMoney(o.subtotal)||!validMoney(o.tax)))throw Error()
    if(s.stockMovements.some(m=>!m || !Number.isSafeInteger(m.quantity)) || s.sales.some(o=>!validMoney(o.taxRate)||o.items.some(i=>!validMoney(i.price))))throw Error()
    if(s.held.some(h=>typeof h.id!=='string')||[s.cart,...s.held].some(c=>!validMoney(c.discount)||!['%','Ks'].includes(c.unit)))throw Error()
    if(s.settings.qrBaseUrl && !/^https?:\/\//i.test(s.settings.qrBaseUrl))throw Error()
    backup=s
    confirmBox('Restore backup?',esc(s.settings.name)+' · '+s.products.length+' '+T('Products')+' · '+s.sales.length+' '+T('Orders')+'. '+T('This replaces the current store records in this browser.'),'replace','Restore','',true)
  }catch{fail('Choose a valid Dui backup from this store.')}
}
function qrLabels(p){
  const items=p?[p]:activeProducts()
  const url=new URL(state.settings.qrBaseUrl||location.origin+location.pathname)
  if(!['https:','http:'].includes(url.protocol)) throw Error('Enter a valid website address for QR labels.')
  const tags=items.map(item=>{
    url.searchParams.set('add',item.id);url.searchParams.set('sku',item.sku)
    const qr=new QRCode(0,0)
    qr.addData(url.href);qr.make()
    const n=qr.getModuleCount(),path=[]
    for(let y=0;y<n;y++) for(let x=0;x<n;x++) if(qr.isDark(y,x))path.push('M'+x+' '+y+'h1v1h-1z')
    return `<div class="qr"><svg viewBox="-4 -4 ${n+8} ${n+8}" shape-rendering="crispEdges"><path d="${path.join('')}"/></svg><strong>${esc(item.name)}</strong><small>${esc(item.sku)} · ${money(item.price)}</small></div>`
  })
  dialog('QR labels',`<div class="labels">${tags.join('')}</div><div class="form-end">${btn('print','Print','Printer','btn primary')}</div>`,p?'':'large')
}
function scan(value){
  let sku=value.trim(), id=''
  try{const url=new URL(sku);sku=url.searchParams.get('sku')||'';id=url.searchParams.get('add')||''}catch{}
  const list=activeProducts()
  const p=list.find(p=>p.id===id&&(!sku||sku.toLowerCase()===p.sku.toLowerCase()))||list.find(p=>p.sku.toLowerCase()===sku.toLowerCase())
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
    const product={name,category,sku,variant,price:Number(data.price),stock:Number(data.stock),id:id||POS.uid(),...photoDraft}
    const prev=s.products.find(p=>p.id===id)
    if(prev) {
      const diff=product.stock-prev.stock
      if(diff) s.stockMovements.unshift({id:POS.uid(),productName:name,productId:id,quantity:diff,note:'Stock adjustment',createdAt:POS.now()})
      Object.assign(prev,product)
    }else s.products.unshift(product)
  })
  close()
  if(view==='Register' || search || stock!=='All stock'){resetFilters();render()}
  toast(id?'Product updated.':'Product added to inventory.')
}
function submit(e){
  e.preventDefault()
  const form=e.target, id=form.dataset.id, k=form.dataset.form
  const data=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,String(v).trim()]))
  try {
    if(k==='product')return saveProduct(data,id)
    if(k==='scan')return scan(data.code)
    if(k==='pay'){
      const sale=change(s=>POS.checkout(s,payment,data.cash))
      slide=false;search='';cat='All items';render();receipt(sale,true);return
    }
    if(k==='settings'){
      if(!data.name||!data.staff)throw Error('Enter a store name and cashier.')
      if(data.qrBaseUrl&&!/^https?:\/\//i.test(data.qrBaseUrl))throw Error('The QR address must begin with http:// or https://.')
      change(s=>Object.assign(s.settings,{...data,taxRate:Number(data.taxRate),manualRate:Number(data.manualRate)||null}))
      toast('Changes saved');return
    }
    if(k==='receive'){
      change(s=>{
        const p=s.products.find(p=>p.id===id)
        p.stock+=Number(data.quantity)
        s.stockMovements.unshift({productId:id,productName:p.name,quantity:Number(data.quantity),note:data.note,createdAt:POS.now(),id:POS.uid()})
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
  const p=state.products.find(p=>p.id===id)
  switch(a){
    case 'retry':location.reload();break
    case 'page':go(id);break
    case 'switch':
      if(id==='store'&&!localStorage.getItem(POS.key)&&demo) {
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
    case 'refund':confirmBox('Record full refund?',T('Return the payment separately. This will mark the order as refunded and restock the items.')+' '+money(state.sales.find(s=>s.id===id).total),'refundNow','Record refund',id,true);break
    case 'refundNow':change(s=>POS.refund(s,id));receipt(state.sales.find(s=>s.id===id));break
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
    case 'replace':change(s=>Object.assign(s,backup));close();toast('Backup restored');break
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
  if(e.target.name==='cash')updateCash()
})
document.addEventListener('change',e=>{
  const el=e.target
  if(el.id==='upload')upload(el.files[0])
  if(el.id==='restore'){restoreBackup(el.files[0]);el.value=''}
  if(el.id==='period'){period=el.value;render()}
  if(el.id==='stockFilter'){stock=el.value;inventoryTable()}
  if(el.id==='orderStatus'){orderStatus=el.value;orderTable()}
})
document.addEventListener('keydown',e=>{
  if(modal.open)return
  if(e.key==='Escape'){if(pop)dismiss();else if(slide)act('back');return}
  if(e.target.id==='search'&&e.key==='Enter'&&view==='Register'&&search.trim()){
    try{
      const matches=filteredProducts()
      if(matches.length===1)adjust(matches[0].id,1)
      else scan(search)
      search='';e.target.value='';products()
    }catch(err){fail(err)}
    return
  }
  if(e.target.matches('input,textarea,select'))return
  if(e.key==='/'&&$('#search')){e.preventDefault();$('#search').focus()}
})
modal.addEventListener('cancel',stopCamera)
window.addEventListener('pagehide',stopCamera)
window.addEventListener('storage',e=>{
  if(e.key===db&&e.newValue!==raw){
    close();load(demo);toast('Updated from another tab')
  }
})
function boot(){
  try{load(localStorage.getItem('dui-active')==='demo'||(!localStorage.getItem('dui-active')&&!localStorage.getItem(POS.key)))}
  catch{load(false)}
  if(state&&new URLSearchParams(location.search).has('add')){
    try{scan(location.href)}catch(e){fail(e)}
    history.replaceState(null,'',location.pathname)
  }
}
boot()

})()
