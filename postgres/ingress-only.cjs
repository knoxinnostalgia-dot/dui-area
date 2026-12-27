'use strict'
// No imports of POS, database, identity, fixture or secret code. Never serves website or API.
const http=require('node:http')
const {renderTransport}=require('./render-ingress.cjs')
function config(env){
 const host=env.RENDER_EXTERNAL_HOSTNAME||'',port=Number(env.PORT)
 if(env.DUI_INGRESS_ONLY!=='synthetic'||env.RENDER!=='true'||!/^[a-z0-9-]+\.onrender\.com$/.test(host)||
    !Number.isInteger(port)||port<=1024||port>65535)throw Error('Ingress-only configuration declined')
 if(Object.keys(env).some(k=>/^(DATABASE_URL|DUI_.*(?:PASSWORD|DB_HOST|DB_NAME|DB_USER|CLIENT_SECRET|STAGING_SHOPS|RENDER_EDGE_REVIEWED))$/.test(k)&&env[k]))
   throw Error('Ingress-only requires no database or retail credentials')
 return {host,port}
}
function listener(host){
 return http.createServer((req,res)=>{
   res.setHeader('Cache-Control','no-store')
   res.setHeader('X-Content-Type-Options','nosniff')
   res.setHeader('Referrer-Policy','no-referrer')
   res.setHeader('X-Robots-Tag','noindex, nofollow')
   res.setHeader('Content-Type','application/json')
   const reply=(status,body)=>{res.statusCode=status;res.end(JSON.stringify(body))}
   if(req.headers.host!==host||req.method!=='GET'||req.headers['transfer-encoding']||
      (req.headers['content-length']&&req.headers['content-length']!=='0')||!['/healthz','/ingress-check'].includes(req.url))
     return reply(404,{message:'Not found'})
   if(req.url==='/healthz')return reply(200,{ingressOnly:'ready',database:'disabled',businessApi:'disabled'})
   const accepted=renderTransport(req)
   return reply(accepted?200:403,{transportAccepted:accepted,database:'disabled',businessApi:'disabled'})
 })
}
module.exports={config,listener}
if(require.main===module){
 try{const {host,port}=config(process.env);listener(host).listen(port,'0.0.0.0',()=>console.log('Ingress only; database and retail disabled'))}
 catch{console.error('Ingress-only configuration declined; no listener started');process.exitCode=1}
}
