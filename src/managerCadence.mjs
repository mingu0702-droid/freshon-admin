import {digest} from './salesPacket.mjs'
import {kinds} from './managerContract.mjs'
// One review pass. Never schedules, publishes or approves a narrative.
export function planAnalysis(manifest,{prior={},approved={},inbox={},significant=[],corrected=[],closed=[],changed=[]}={}){
 const contract='mis-dispatch-v4/route-customer-v1'
 const end=manifest.asOf
 if(!manifest.ready||manifest.inputs.length!==5||new Set(manifest.inputs.map(e=>e.kind)).size!==5||!kinds.every(k=>manifest.inputs.some(e=>e.kind===k)))throw Error('INCOMPLETE')
 const periods=manifest.inputs.map(e=>{
  const k=e.kind,w=e.window
  if(e.source!==manifest.source||w.end!==end||!e.complete||e.missing.length)throw Error('COVERAGE')
  const coverage={observations:e.observations,active:e.active,noDispatch:e.noDispatch,holiday:e.holiday,missing:e.missing}
  const sourceDigest=digest([contract,e.source,e.version,e.sha256,w,coverage,{}])
  const previous=prior[k],a=approved[k]
  const same=previous?.sourceDigest===sourceDigest
  const correction=corrected.includes(k)
  const final=closed.includes(k)
  const state=a?.sourceDigest===sourceDigest&&a.validated===true&&a.approved===true&&(!final||a.final)?'APPROVED':a?'STALE':'ABSENT'
  const existing=inbox[k]?.path===e.inbox
  const due=correction||final||k==='day'||k==='week'||significant.includes(k)||(['year','cumulative'].includes(k)&&closed.includes('month'))
  const request=state!=='APPROVED'&&!existing&&due
  return {kind:k,sourceDigest,semanticContract:contract,source:e.source,window:w,asOf:end,filters:{},coverage,
   input:e.path,sha256:e.sha256,inbox:e.inbox,inboxState:existing?'PRESENT':'ABSENT',approval:state,
   approvedAt:a?.approvedAt??null,writtenAt:a?.writtenAt??null,final,correction,
   diff:!previous?'INITIAL':same?'UNCHANGED':'REVISED',affected:changed.filter(d=>d>=w.start&&d<=end||!w.noComparison&&d>=w.prevStart&&d<=w.prevEnd),
   request,reason:existing?'REVIEW_INBOX':state==='APPROVED'?'REUSE':request?'DUE':'KEEP_PRIOR_AS_HISTORY'}
 })
 return {asOf:end,validator:manifest.validator,periods}
}
