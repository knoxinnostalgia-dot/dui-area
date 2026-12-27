'use strict'
// Shared staging edge predicate. No trust of forwarded identity; exact host is checked by callers.
// Verified on actual Render edge before enabling the separate retail adapter.
function renderTransport(req){
 const h=req.headers
 return h['x-forwarded-proto']==='https'&&!h.forwarded&&(!h['x-forwarded-host']||h['x-forwarded-host']===h.host)&&!h['x-forwarded-user']
}
module.exports={renderTransport}
