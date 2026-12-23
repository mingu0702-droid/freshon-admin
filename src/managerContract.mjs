import {digest} from './salesPacket.mjs'
import {headings,verify,reviewDraft} from './salesPublication.mjs'
import {createHash} from 'node:crypto'
export const kinds=['day','week','month','year','cumulative']
export const sha=b=>createHash('sha256').update(b).digest('hex')
const check=v=>{if(!v)throw Error('INPUT_REJECTED')}
const units=['원','만원','개','곳','%','건','착','일']
const obj=properties=>({type:'object',additionalProperties:false,properties,required:Object.keys(properties)})
const str={type:'string'}
const common={kind:{enum:kinds},window:{type:'object',required:['start','end','prevStart','prevEnd']},version:{type:'string',pattern:'^[a-f0-9]{64}$'}}
export const resultSchema=obj({...common,writtenAt:{...str,format:'date-time'},sections:{type:'array',minItems:10,maxItems:10,items:{type:'array',minItems:1,maxItems:5,items:obj({text:{...str,minLength:1,maxLength:360},refs:{type:'array',minItems:1,maxItems:12,uniqueItems:true,items:str}})}}})
export const inputSchema=obj({...common,schema:{const:4},source:{const:'FreshOn MIS'},scope:{const:{}},metrics:{type:'object',additionalProperties:{type:'number'}},dictionary:{type:'object',additionalProperties:{type:'object',required:['label','unit'],properties:{label:str,unit:{enum:units}}}},names:{type:'object'},current:{type:'object'},before:{type:['object','null']},comparable:{type:'boolean'},headings:{const:headings},actions:{type:'object'},sourceBasis:str,limits:{type:'array',items:str}})
export function validateInput(p){
 check(Object.keys(p).sort().join()===inputSchema.required.slice().sort().join()&&p.schema===4&&kinds.includes(p.kind)&&p.source==='FreshOn MIS'&&digest(p.scope)===digest({})&&digest(p.headings)===digest(headings))
 check(/^[a-f0-9]{64}$/.test(p.version)&&p.current.missing.length===0&&typeof p.comparable==='boolean'&&p.comparable===!!p.before)
 const m=p.metrics,d=p.dictionary
 check(Object.keys(m).length===Object.keys(d).length)
 for(const [k,v] of Object.entries(m)){
  check(/^[a-zA-Z0-9_]+$/.test(k)&&Number.isFinite(v)&&units.includes(d[k]?.unit)&&d[k].label)
  if(k.startsWith('district'))check(/^[가-힣 ]+$/.test(d[k].label))
 }
 for(const tag of p.before?['now','prev']:['now']){
  const a=k=>m[tag+'_'+k]
  const window=p.window,now=tag==='now'
  const total=(Date.parse(now?window.end:window.prevEnd)-Date.parse(now?window.start:window.prevStart))/86400000+1
  const coverage=now?p.current:p.before
  check(!coverage.missing.length&&coverage.observations===3*total&&total===a('active')+a('zero'))
  for(const [k,u] of Object.entries({vehicles:'개',stops:'착',amount:'원',assigned:'원',pending:'원',excluded:'원',pendingRows:'건',excludedRows:'건'}))check(d[tag+'_'+k]?.unit===u&&Number.isSafeInteger(a(k)))
  check(a('amount')===a('assigned')+a('pending')+a('excluded'))
  check([0,1,2].reduce((s,i)=>s+m[(now?'':'prev')+'center'+i+'_amount'],0)===a('amount'))
  for(const label of ['district','brand']){
   const keys=Object.keys(m).filter(k=>k.startsWith(label)&&k.endsWith(now?'_amount':'_previous'))
   check(keys.reduce((s,k)=>s+m[k],0)===a('amount'))
  }
 }
 check(!/S[0-9]{6}|010-\d|@|https?:|customerCode|password|token|address/i.test(JSON.stringify(p)))
 return true
}
export function checkInbox(manifest,entry,bytes,doc){return inspectInbox(manifest,entry,bytes,doc,verify)}
export function reviewInboxDraft(manifest,entry,bytes,doc){return inspectInbox(manifest,entry,bytes,doc,reviewDraft)}
function inspectInbox(manifest,entry,bytes,doc,validate){
 check(manifest.ready===true&&entry.sha256===sha(bytes)&&manifest.inputs.some(i=>digest(i)===digest(entry)))
 const p=JSON.parse(bytes)
 validateInput(p)
 check(p.version===entry.version&&p.kind===entry.kind&&digest(p.window)===digest(entry.window)&&entry.source===manifest.source)
 return validate(p,doc)
}
