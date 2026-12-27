'use strict'
// Shared transport validation. Domain checks still run in the authorized command.
const MAX=16*1024*1024
function check(condition,status=400){
  if(!condition)throw Object.assign(Error('Invalid request'),{status})
}
async function readCommand(req){
  const length=req.headers['content-length']
  check(!req.headers['content-encoding'],415)
  if(length!==undefined)check(Number.isSafeInteger(+length)&&+length>=0&&+length<=MAX,413)
  const chunks=[]
  let size=0
  for await(const chunk of req){
    size+=chunk.length
    check(size<=MAX,413)
    chunks.push(chunk)
  }
  let data
  try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))}
  catch{check(false)}
  check(data&&typeof data==='object'&&!Array.isArray(data)&&typeof data.action==='string'&&/^[A-Za-z]{1,32}$/.test(data.action))
  if(!['preview','restore','catalog','product'].includes(data.action))check(size<=128*1024,413)
  function validate(value,depth){
    check(depth<=32)
    if(typeof value==='number')check(Number.isFinite(value))
    if(value&&typeof value==='object'){
      for(const key of Object.keys(value)){
        check(!['__proto__','constructor','prototype'].includes(key))
        validate(value[key],depth+1)
      }
    }
  }
  validate(data,0)
  return data
}
module.exports={readCommand}
