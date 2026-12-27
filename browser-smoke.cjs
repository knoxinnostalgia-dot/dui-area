const fs=require("fs"),path=require("path"),os=require("os")
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dui-review-'))
const chrome=require("child_process").spawn(process.env.CHROME_PATH||"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",["--headless=new","--no-first-run","--disable-background-networking","--user-data-dir="+profile,"--remote-debugging-port=0","about:blank"],{windowsHide:true,stdio:'ignore'})
const sleep=n=>new Promise(r=>setTimeout(r,n))
;(async()=>{
 const portFile=path.join(profile,'DevToolsActivePort')
 for(let i=0;i<50&&!fs.existsSync(portFile);i++)await sleep(100)
 const port=fs.readFileSync(portFile,'utf8').split('\n')[0]
 const tabs=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()
 const ws=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl)
 await new Promise(r=>ws.onopen=r)
 let seq=0,queue={}
 ws.onmessage=e=>{let {id,result,error,method,params}=JSON.parse(e.data);if(id)queue[id](result||error);if(method==='Runtime.exceptionThrown')console.log(params.exceptionDetails.exception.description)}
 const call=(method,params={})=>new Promise(r=>{queue[++seq]=r;ws.send(JSON.stringify({id:seq,method,params}))})
 const run=async expression=>{let r=await call('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception.description);return r.result.value}
 await call('Runtime.enable')
 const {demoServer}=require('./demo.cjs')
 const base=demoServer(false)
 await new Promise(r=>base.listen(0,'127.0.0.1',r))
 base.unref()
 await call('Page.navigate',{url:'http://127.0.0.1:'+base.address().port+'/'})
 await sleep(800)
 console.log(await run('document.title+" "+document.body.innerText.slice(0,90)'))
 if(await run("localStorage.getItem('dui-active')")!=='demo')throw Error('demo unavailable')
 console.log(await run(`(()=>{
 const click=q=>document.querySelector(q).click()
 const op=(kind,values)=>{
 const b=document.querySelector('[data-kind='+kind+']')
 if(!b)throw Error('missing '+kind+' '+document.body.innerText.slice(-180))
 b.click()
 const f=document.querySelector('[data-form=operation]')
 for(const [k,v] of Object.entries(values))f.elements.namedItem(k).value=v
 f.requestSubmit()
 if(f.isConnected)throw Error('declined '+kind+' '+f.parentNode.innerText)
 }
 click('[data-id=Operations]')
 op('openShift',{amount:100000})
 op('cashMove',{amount:3000,direction:'Out',note:'Transport'})
 op('expense',{amount:3000,category:'Transport',note:'Delivery'})
 click('[data-act=purchasing]')
 op('supplier',{name:'Harbor Goods',contact:'Supply desk'})
 op('purchase',{cost:12500,quantity:9,productId:'demo-3'})
 op('receivePO',{quantity:2})
 click('#modal [data-act=close]')
 click('[data-id=Inventory]')
 for(let i=0;i<3;i++){
 click('[data-act=edit][data-id=demo-'+i+']')
 document.querySelector('[name=unitCost]').value=[13500,9500,6200][i]
 click('[data-form=product] [type=submit]')
 }
 click('.brand')
 click('[data-act=pay]')
 click('[data-form=pay] [type=submit]')
 click('.form-end [data-act=close]')
 click('[data-id=Orders]')
 click('[data-act=receipt]')
 click('[data-act=refund]')
 const ret=document.querySelector('[data-form=return]')
 if(!ret)throw Error('no refund')
 ret.elements.q0.value=1
 ret.elements.q1.value=ret.elements.q2.value=0
 ret.requestSubmit()
 click('.form-end [data-act=close]')
 click('[data-id=Reports]')
 const input=document.querySelector('[name=question]')
 input.value='What are the profit, and how much does it sell in one week or one month?'
 input.form.requestSubmit()
 const answer=document.querySelector('#answer').innerText
 if(!answer.includes('58,500')||!answer.includes('29,300'))throw Error('Wrong report')
 return answer
 })()`))
 await run("document.querySelector('.brand').click();for(let i of [0,0,2,1])document.querySelector('.product[data-id=demo-'+i+']').click()")
 await sleep(3500)
 const dest=fs.mkdtempSync(path.join(os.homedir(),'Downloads','Dui-Retail-'))
 console.log(dest)
 await run("window.violations=[];document.addEventListener('securitypolicyviolation',e=>window.violations.push(e.violatedDirective))")
 for(let width of [1366,390]){

 await call('Emulation.setDeviceMetricsOverride',{width,height:width===390?844:800,deviceScaleFactor:1,mobile:width===390})
 for(let page of ['Overview','Register','Inventory','Orders','Reports','Operations','Settings']){

 await run("document.querySelector('[data-act=page][data-id="+page+"]').click()")
 await run("document.querySelector('#app').scrollTop=0;document.querySelector('nav .active')?.scrollIntoView({block:'nearest',inline:'nearest'})")
 await sleep(160)
  if(await run("document.querySelector('#app').scrollWidth>document.querySelector('#app').clientWidth||innerWidth===390&&document.querySelector('#app').offsetLeft>0"))throw Error('Layout '+page)
 if(page==='Reports')console.log(await run("document.querySelector('.example').click();document.querySelector('#answer').innerText"))
 {
 if(page==='Reports'&&width===390)await run("document.querySelector('.insight').scrollIntoView()")
 await sleep(120)
 const shot=await call('Page.captureScreenshot',{format:'png'})
 const file=path.join(dest,page+width+'.png')
 fs.writeFileSync(file,Buffer.from(shot.data,'base64'))
 if(page==='Orders'||page==='Inventory'){
   if(page==='Orders')await run("document.querySelector('[data-act=receipt]').click();document.querySelector('[data-act=refund]').click()")
   else await run("document.querySelector('[data-act=purchasing]').click()")
   await sleep(300)
   fs.writeFileSync(path.join(dest,(page==='Orders'?'Refund':'Purchasing')+width+'.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'))
   await run("document.querySelector('#modal [data-act=close]').click()")
 }
 if(page==='Register'&&width===1366){
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'/',code:'Slash',windowsVirtualKeyCode:191})
 await call('Input.dispatchKeyEvent',{type:'keyUp',key:'/',code:'Slash',windowsVirtualKeyCode:191})
 if(!await run("document.activeElement===document.querySelector('#search')"))throw Error('Search shortcut')
 await sleep(180)
 fs.writeFileSync(path.join(dest,'Keyboard1366.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'))
 console.log('Charge colors',await run("(()=>{const s=getComputedStyle(document.querySelector('.summary .charge'));return [s.color,s.backgroundColor]})()"))
 await run("document.querySelector('[data-act=pay]').click()")
 await sleep(300)
 fs.writeFileSync(path.join(dest,'Checkout.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'))
 await run("document.querySelector('#modal [data-act=close]').click()")
 }
 if(page==='Register'&&width===390){
 await run("document.querySelector('[data-act=cart]').click()")
 await sleep(130)
 fs.writeFileSync(path.join(dest,'Cart390.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'))
 await run("document.querySelector('[data-act=back]').click()")
 }
 }
 }
 }
console.log(await run(`(()=>{
 const click=q=>document.querySelector(q).click()
 click('[data-id=Operations]')
 click('[data-kind=closeShift]')
 const f=document.querySelector('[data-form=operation]')
 f.elements.amount.value=160180;f.requestSubmit()
 if(!document.querySelector('.receipt')?.innerText.includes('160,180')||window.violations.length)throw Error('Invalid reconciliation')
 return [document.querySelector('.receipt')?.innerText,window.violations]
})()`))
 const walkthrough=demoServer()
 await new Promise(r=>walkthrough.listen(0,'127.0.0.1',r))
 walkthrough.unref()
 await call('Page.navigate',{url:'http://127.0.0.1:'+walkthrough.address().port+'/'})
 await sleep(950)
 for(const w of [1366,390]){
   await call('Emulation.setDeviceMetricsOverride',{width:w,height:w===390?844:800,deviceScaleFactor:1,mobile:w===390})
   const press=async s=>run('document.querySelector('+JSON.stringify(s)+').click()')
   const save=async name=>{
     await sleep(270)
     if(await run("document.querySelector('#app').scrollWidth>document.querySelector('#app').clientWidth"))throw Error('Preview layout '+name)
     fs.writeFileSync(path.join(dest,name+w+'.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'))
   }
   await press('[data-id=Overview]')
   await save('Week')
   await press('[data-id=movement]')
   await press('[data-act=plotDay][data-id="2"]')
   if(!await run("document.querySelector('[data-id=movement]').getAttribute('aria-pressed')==='true'"))throw Error('Metric switch')
   await save('Movement')
   await press('[data-id=revenue]')
   await press('[data-act=plotDay][data-id="6"]')
   await press('[data-id=Inventory]')
   await press('[data-act=stockTab][data-id="Low stock"]')
   if(!await run("document.querySelector('#stockFilter').value==='Low stock'"))throw Error('Stock filter')
   await save('Reorder')
   await press('[data-id=Register]')
   await press('.catalog-mode')
   await save('List')
   await press('.catalog-mode')
   await press('.avatar')
   await press('[data-act=lang]')
   await save('Burmese')
   await press('[data-id=Overview]')
   await save('BurmeseWeek')
   await press('[data-id=Register]')
   await press('.avatar')
   await press('[data-act=lang]')
 }
 await run("document.querySelector('#search').focus()")
 await call('Input.insertText',{text:'DUI-001'})
 await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
 await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
 await sleep(120)
 if(!await run("document.querySelector('.product[data-id=demo-0] .chosen')?.innerText.includes('3')"))throw Error('SKU entry')
 if(await run("localStorage.getItem('dui-active')!==null"))throw Error('Preview wrote store preference')
 walkthrough.close();base.close()
  const {createService,makeServer}=require('./server.cjs')
 const service=process.argv.includes('--postgres')?await require('./postgres/local.cjs').local():createService(':memory:')
 const secret=crypto.randomUUID()
 await service.initialize('Workshop','lead',secret)
 await service.initialize('Harbor','lead',secret)
 const server=makeServer(service)
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 server.unref()
 const resize=width=>call('Emulation.setDeviceMetricsOverride',{width,height:width===390?844:800,deviceScaleFactor:1,mobile:width===390})
 await resize(1366)
 await call('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'})
 await sleep(600)
 const waitFor=async expr=>{
   for(let i=0;i<65;i++){if(await run(expr))return;await sleep(80)}
   throw Error('Missing UI '+expr+' '+await run("document.body.innerText.slice(-380)"))
 }
 async function shot(name){
   await sleep(250)
   if(await run("document.documentElement.scrollWidth>innerWidth||document.querySelector('#app').scrollWidth>document.querySelector('#app').clientWidth"))throw Error('Layout '+name)
   fs.writeFileSync(path.join(dest,name+'.png'),Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64'))
 }
 const click=async selector=>{
   await run("document.querySelector("+JSON.stringify(selector)+").click()")
   await waitFor("!document.querySelector('#app').inert")
 }
 const fill=async (selector,values={})=>{
   await run("(()=>{const f=document.querySelector("+JSON.stringify(selector)+");for(const [k,v] of Object.entries("+JSON.stringify(values)+"))f.elements.namedItem(k).value=v;f.requestSubmit()})()")
   await waitFor("!document.querySelector('#app').inert")
 }
 const page=name=>click('[data-act=page][data-id='+name+']')
 const logout=async()=>{await click('.avatar');await click('[data-act=logout]');await waitFor("!!document.querySelector('#login')")}
 const enter=async(store,login='lead')=>{
   await fill('#login',{store,login,password:secret})
   await waitFor("!!document.querySelector('.brand')")
 }
 await shot('SignIn')
 await enter('Workshop')
 await shot('FirstRun')
 await page('Inventory')
 await click('[data-act=edit]')
 await fill('[data-form=product]',{name:'Linen shirt',sku:'L-01',price:24000,stock:12,category:'Tops',unitCost:12000})
 await waitFor("document.querySelector('#results').innerText.includes('Linen shirt')")
 await page('Settings')
 for(const role of ['manager','cashier']){
   await click('[data-act=newEmployee]')
   await fill('[data-form=addUser]',{login:role,role,password:secret})
 }
 await shot('Team')
 await logout()
 await resize(390)
 await shot('SignIn390')
 await enter('Workshop','cashier')
 if(await run("!!document.querySelector('[data-id=Reports],[data-id=Inventory]')"))throw Error('Cashier navigation')
 await page('Operations')
 await click('[data-kind=openShift]')
 await fill('[data-form=operation]',{amount:50000})
 await page('Register')
 await click('.product')
 await click('[data-act=cart]')
 await click('[data-act=discount]')
 await fill('[data-form=discount]',{discount:10,unit:'%'})
 await click('[data-act=hold]')
 await click('[data-act=cart]')
 await click('[data-act=held]')
 await click('[data-act=resume]')
 await shot('Cashier390')
 await click('[data-act=pay]')
 // Simulate losing the HTTP response after a committed sale.
 await run(`(()=>{const send=window.fetch;window.fetch=async(url,options)=>{
   const response=await send(url,options)
   if(JSON.parse(options.body).action==='sale'&&response.ok){
     window.fetch=send
     throw Error('Dropped response')
   }
   return response
 };document.querySelector('[data-form=pay] [name=cash]').value=25000
 document.querySelector('[data-form=pay]').requestSubmit()})()`)
 await waitFor("!!document.querySelector('[data-act=retryRequest]')")
 await shot('Interrupted')
 await click('[data-act=retryRequest]')
 await waitFor("document.querySelector('.receipt')?.innerText.includes('21,600')")
 await shot('Sale390')
 await run("window.print=()=>{};document.querySelector('#modal [data-act=print]').click()")
 await call('Emulation.setEmulatedMedia',{media:'print'})
 await sleep(120)
 if(!await run("document.querySelector('#paper').innerText.includes('21,600')&&getComputedStyle(document.querySelector('#app')).display==='none'"))throw Error('Print receipt')
 await shot('Print390')
 await call('Emulation.setEmulatedMedia',{media:'screen'})
 await run("window.dispatchEvent(new Event('afterprint'))")
 await click('.form-end [data-act=close]')
 await logout()
 await resize(1366)
 await enter('Workshop','manager')
 await page('Reports')
 await click('.example')
 await shot('ShopReports')
 await page('Orders')
 await click('[data-act=receipt]')
 await click('[data-act=refund]')
 await fill('[data-form=return]')
 await waitFor("document.querySelector('.receipt')?.innerText.includes('Refunded')")
 await click('.form-end [data-act=close]')
 await page('Operations')
 await waitFor("document.querySelector('#app').innerText.includes('50,000')")
 await logout()
 await enter('Harbor')
 await page('Inventory')
 if(await run("document.body.innerText.includes('Linen shirt')||localStorage.getItem('field-form-pos-v1')!==null"))throw Error('Tenant separation')
 await page('Orders')
 if(await run("document.body.innerText.includes('DUI-0001')||document.body.innerText.includes('21,600')||document.querySelector('[data-act=receipt]')!==null"))throw Error('Order separation')
 await logout()
 console.log('Unified register passed owner, cashier, manager, two shops and logout')
 server.close();await service.close()
 await call('Browser.close')
})().catch(e=>{console.error(e);chrome.kill();process.exitCode=1})