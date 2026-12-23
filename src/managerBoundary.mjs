import {managerGateway} from './managerGateway.mjs'
// Imported only by the isolated router. Do not grant from body, headers or shared staff ID.
export function mountManager(app,{requireStaff,resolveStaff,origin,source,head,approved,cold,rss}){
 const gateway=managerGateway({rss,cold,source,head,approved,verify:async({req,res})=>{
  const session=res.locals.staffSession
  if(!session?.key||!res.locals.sensitiveAuthenticated)return null
  const person=await resolveStaff(session.key,res.locals.staffCredentialVersion)
  if(person?.individual!==true||person.sessionId!==session.key||!Number.isFinite(session.expiresAt)||!Number.isFinite(session.idleExpiresAt))return null
  return {...person,expiresAt:Math.min(person.expiresAt,session.expiresAt,session.idleExpiresAt)}
 }})
 const secure=(req,res,next)=>{
  res.set({'Cache-Control':'private, no-store, max-age=0','Pragma':'no-cache','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'})
  if(req.originalUrl.includes('?')||req.method==='POST'&&(!origin||req.get('origin')!==origin||!req.is('application/json')||!req.body?.query||!req.body.version))return res.sendStatus(403)
  return requireStaff(req,res,next)
 }
 const answer=async(req,res)=>{
  try{
   const data=await gateway({req,res},req.method==='POST'?req.body:null,'gzip')
   if(Buffer.isBuffer(data))return res.set('Content-Encoding','gzip').type(req.method==='GET'?'html':'application/json').end(data)
   if(typeof data==='string')return res.type('html').end(data)
   return res.json(data)
  }catch(e){
   const busy=e.message==='BUSY'
   if(busy)res.set('Retry-After','60')
   return res.status(busy?429:e.message==='REVISION'?409:403).json({error:busy?'BUSY':'UNAVAILABLE'})
  }
 }
 app.get('/manager-report',secure,answer)
 app.post('/manager-data',secure,answer)
}
