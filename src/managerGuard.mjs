// Mount in isolation only. An authenticated map session alone grants no reporting rights.
export function mountManagerRead(router,{requireStaff,isSessionCurrent,resolveStaff,service}){
 router.post('/api/map-phase2b/private/manager-review',requireStaff,async(req,res)=>{
  res.set('Cache-Control','private, no-store')
  try{
   const key=res.locals.staffSession?.key
   let binding
   const check=async()=>{
    if(!key||!await isSessionCurrent(req,key))throw Error()
    const who=await resolveStaff(req,res.locals.staffSession)
    if(!who?.active||who.sessionId!==key||!who.staffId||!Array.isArray(who.grants))throw Error()
    if(!Number.isFinite(who.expiresAt)||who.expiresAt<=Date.now())throw Error()
    const current=JSON.stringify([who.staffId,who.grants,who.centers])
    if(binding!==undefined&&binding!==current)throw Error()
    binding=current
    return who
   }
   const identity=await check()
   const body=await service(check,req.body)
   const final=await check()
   if(final.staffId!==identity.staffId||final.expiresAt<=Date.now()||
     JSON.stringify([identity.grants,identity.centers])!==JSON.stringify([final.grants,final.centers]))throw Error()
   res.type('json').send(body)
  }catch{res.status(403).json({error:'REPORT_ACCESS_UNAVAILABLE'})}
 })
}
