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
  const request=state!=='APPROVED'&&!existing&&due&&(!same||correction||final&&!previous?.final||previous?.request===true)
  return {kind:k,sourceDigest,semanticContract:contract,source:e.source,window:w,asOf:end,filters:{},coverage,
   input:e.path,sha256:e.sha256,inbox:e.inbox,inboxState:existing?'PRESENT':'ABSENT',approval:state,
   approvedAt:a?.approvedAt??null,writtenAt:a?.writtenAt??null,final,correction,
   diff:!previous?'INITIAL':same?'UNCHANGED':'REVISED',affected:changed.filter(d=>d>=w.start&&d<=end||!w.noComparison&&d>=w.prevStart&&d<=w.prevEnd),
   request,reason:existing?'REVIEW_INBOX':state==='APPROVED'?'REUSE':request?'DUE':'KEEP_PRIOR_AS_HISTORY'}
 })
 return {asOf:end,validator:manifest.validator,periods}
}

// Deduplicate authoring only. Separate input digests and approvals always remain mandatory.
export function planNaver(packets,{significant=[],corrected=[],closed=[],prior={},approved={},inbox={}}={}){
 const unique=new Map()
 return packets.map(p=>{
  const {inputDigest,...payload}=p
  const {kind,...data}=payload
  if(!p.ready||!p.sourceDigest||!p.version||p.channel!=='네이버'||p.schema!=='long-v6-naver'||digest(payload)!==inputDigest)throw Error('NAVER_PLAN')
  const key=digest(data),a=approved[kind]
  const final=closed.includes(kind)
  const state=a?.inputDigest===inputDigest&&a.validated===true&&a.approved===true&&(!final||a.final)?'APPROVED':a?'STALE':'ABSENT'
  const existing=inbox[kind]?.inputDigest===inputDigest
  const due=['day','week'].includes(kind)||final||significant.includes(kind)||corrected.includes(kind)||closed.includes('month')
  const changed=prior[kind]?.inputDigest!==inputDigest
  const request=state!=='APPROVED'&&!existing&&due&&(changed||final&&!prior[kind]?.final||prior[kind]?.request===true)
  const shared=request&&['year','cumulative'].includes(kind)?unique.get(key):undefined
  if(request&&!shared&&['year','cumulative'].includes(kind))unique.set(key,kind)
  return {kind,inputDigest,final,changed,approval:state,existing,request:request&&!shared,sharedDraft:shared||null}
 })
}
