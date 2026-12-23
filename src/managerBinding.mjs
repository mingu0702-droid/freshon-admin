// A trusted server bootstrap can register existing adapters before importing server.js.
// Disabled by default. Nothing from HTTP or a client-selected path is evaluated.
let installed
export function registerManagerServices(services){
 if(installed||!services||(!services.reader&&!services.collector))throw Error('MANAGER_CONFIG')
 installed=Object.freeze({reader:services.reader,collector:services.collector})
}
export function managerServices(){return installed}
// The existing reviewer workflow, never the staff report endpoint, calls this before signing off.
export async function requireReportApproval(resolve,session,credentialVersion){
 const id=await resolve(session,credentialVersion)
 if(!id?.individual||!id.active||id.sessionId!==session||!Number.isFinite(id.expiresAt)||id.expiresAt<=Date.now()||
    !['sales.all','sales.summary','sales.approve'].every(k=>id.grants?.includes(k)))throw Error('SALES_DENIED')
 return id.staffId
}
// All dependencies are supplied by the trusted host, never by request data.
export function managerIdentity({readPerson,readGrant}){
 return async(sessionId,credentialVersion)=>{
  if(!sessionId||!credentialVersion)return null
  const p=await readPerson(sessionId,credentialVersion)
  if(!p?.individual||p.active!==true||p.sessionId!==sessionId||!p.staffId||p.credentialVersion!==credentialVersion)return null
  const g=await readGrant(p.staffId)
  if(g?.staffId!==p.staffId||g.active!==true||g.view!==true)return null
  const centers=g.allCenters===true?null:g.centers
  if(g.allCenters!==true&&(!Array.isArray(centers)||centers.length!==1||!['오산','영남','호남'].includes(centers[0])))return null
  const grants=['sales.summary',centers?'sales.assigned':'sales.all']
  if(!centers&&g.approve===true)grants.push('sales.approve')
  if(g.detail===true)grants.push('sales.detail')
  if(g.excel===true&&g.detail===true)grants.push('sales.excel')
  if(g.pdf===true)grants.push('sales.pdf')
  return {individual:true,active:true,sessionId,staffId:p.staffId,expiresAt:Math.min(p.expiresAt,g.expiresAt),...(centers?{centers:[...centers]}:{}),grants}
 }
}
export async function managerBinding({reader,collector}){
 const services={}
 if(reader)services.reader={...reader,resolveStaff:managerIdentity(reader)}
 if(collector){
  const {reportSidecar}=await import('./managerDispatchBridge.mjs')
  services.collector=reportSidecar(collector)
 }
 return services
}
