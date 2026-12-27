'use strict'
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process')
const {Client}=require('pg')
const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'dui-pg-'))
const bin=path.resolve(__dirname,'../node_modules/@embedded-postgres/windows-x64/native/bin')
const password=require('node:crypto').randomBytes(32).toString('hex')
const run=(name,args,input)=>execFileSync(path.join(bin,name+'.exe'),args,{windowsHide:true,input,timeout:60000,stdio:['pipe','inherit','inherit']})
async function main(){
  console.log('Disposable cluster',dir)
  const data=path.join(dir,'data')
  const file=path.join(dir,'initial')
  fs.writeFileSync(file,password+'\n',{flag:'wx',mode:0o600})
  try{run('initdb',['-U','postgres','-D',data,'-E','UTF8','--locale=C','--auth=scram-sha-256','--pwfile='+file])}finally{fs.unlinkSync(file)}
  run('pg_ctl',['-D',data,'-l',path.join(dir,'local.log'),'-o','-h 127.0.0.1 -p 55439','-w','start'])
  try{
    const c=new Client({host:'127.0.0.1',port:55439,user:'postgres',password,database:'postgres',ssl:false})
    await c.connect()
    const release=process.argv.includes('--release')
    const pilot=process.argv.includes('--pilot')
    const browser=pilot||process.argv.includes('--browser')
    try{await c.query(browser?'CREATE DATABASE dui_workspace':'CREATE DATABASE dui_disposable')}finally{await c.end()}
    execFileSync(process.execPath,pilot?[path.join(__dirname,'local.cjs')]:browser?[path.join(__dirname,'../browser-smoke.cjs'),'--postgres']:['--test',path.join(__dirname,release?'release.test.cjs':'test.cjs')],{windowsHide:true,stdio:'inherit',
      env:{...process.env,DUI_TEST_NATIVE:'1',DUI_TEST_PASSWORD:password}})
  }finally{run('pg_ctl',['-D',data,'-m','fast','-w','stop'])}
  if(process.argv.includes('--release')||process.argv.includes('--browser')||process.argv.includes('--pilot'))return
  // Offline physical restore drill against a second directory, same major version.
  const restored=path.join(dir,'restored')
  fs.cpSync(data,restored,{recursive:true})
  run('pg_ctl',['-D',restored,'-l',path.join(dir,'restore.log'),'-o','-h 127.0.0.1 -p 55439','-w','start'])
  try{
    const c=new Client({host:'127.0.0.1',port:55439,user:'postgres',password,database:'dui_disposable',ssl:false})
    await c.connect()
    try{
      await c.query('DELETE FROM dui.sessions')
      await c.query(fs.readFileSync(path.join(__dirname,'verify.sql'),'utf8'))
      const {rows}=await c.query('SELECT count(*)::int AS n,sum(stock)::int AS stock,(SELECT sum(CASE WHEN kind=\'sale\' THEN total ELSE -total END)::int FROM dui.events) AS net FROM dui.products')
      require('node:assert/strict').deepEqual(rows,[{n:2,stock:5,net:9450}])
      console.log('Restore verified across two shops, 5 units and 9450 minor units net receipts')
    }finally{await c.end()}
  }finally{run('pg_ctl',['-D',restored,'-m','fast','-w','stop'])}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
