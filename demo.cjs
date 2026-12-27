'use strict'
// Dedicated loopback demo. No checkout directory listing, API or user database.
const fs=require('node:fs'),http=require('node:http'),path=require('node:path')
function demoServer(populated=true){
  const files=new Set(['style.css','assets/dui.svg','assets/catalog.webp','assets/qr.js','assets/icons.js','assets/inter.woff2','assets/myanmar.woff2','app.js','store.js','operations.js','insights.js','dui-i18n.js','preview.js','terms.html','privacy.html'])
  const mime={js:'text/javascript',html:'text/html',css:'text/css',svg:'image/svg+xml',webp:'image/webp',woff2:'font/woff2'}
  return http.createServer((req,res)=>{
    const name=req.url.split('?')[0].slice(1)
    if(req.headers.host!=='127.0.0.1:'+req.socket.localPort||req.method!=='GET'||(name&&!files.has(name))){
      res.writeHead(404);res.end();return
    }
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Type',name?mime[name.split('.').pop()]:'text/html; charset=utf-8')
    if(!name){
      let page=fs.readFileSync(path.join(__dirname,'index.html'),'utf8')
      if(populated)page=page.replace('<script src="app.js">','<script src="preview.js"></script><script src="app.js">')
        .replace('connect-src https://open.er-api.com',"connect-src 'none'")
      res.end(page)
    }else res.end(fs.readFileSync(path.join(__dirname,name)))
  })
}
module.exports={demoServer}
if(require.main===module){
  const server=demoServer()
  server.listen(8791,'127.0.0.1',()=>console.log('Dui sample shop http://127.0.0.1:8791/  |  Reload to reset. Ctrl+C to stop.'))
}
