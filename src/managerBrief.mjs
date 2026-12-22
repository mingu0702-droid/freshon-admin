import {historyWindow} from './managerHistory.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {projectedRange} from './managerProjection.mjs'
import {languagePacket} from './managerLanguage.mjs'
import {display} from './salesPublication.mjs'
import {digest} from './salesPacket.mjs'
const centers=['오산','영남','호남']
export async function briefs({index,read,version},each){
 const end=index.end
 const reports=[]
 for(const kind of ['day','week','month','year','cumulative']){
  const win=historyWindow({kind,end},period)
  const a=await projectedRange(index,read,win.start,end,centers)
  const b=win.noComparison?null:await projectedRange(index,read,win.prevStart,win.prevEnd,centers)
  reports.push({kind,win,now:a,before:b,stores:new Map(),prior:new Map(),past:new Set()})
 }
 await each((date,id,amount)=>{
  for(const s of reports){
   const w=s.win
   if(date<w.start)s.past.add(id)
   const map=date>=w.start&&date<=end?s.stores:!w.noComparison&&date>=w.prevStart&&date<=w.prevEnd?s.prior:null
   if(map)map.set(id,(map.get(id)||0)+amount)
  }
 })
 return reports.map(({kind,win,now,before,stores,prior,past})=>{
  if(now.missing||before?.missing||stores.size!==now.a.stores||[...stores.values()].reduce((a,b)=>a+b,0)!==now.a.amount)throw Error('COVERAGE')
  const mix={first:0,resumed:0,common:0,lost:0}
  for(const [k,v] of stores)if(prior.has(k))mix.common+=v-prior.get(k);else mix[past.has(k)?'resumed':'first']++
  for(const k of prior.keys())if(!stores.has(k))mix.lost++
  const delta=before?now.a.amount-before.a.amount:null
  const current=new Map(now.area.map(x=>[x.key,x.amount])),old=new Map(before?.area.map(x=>[x.key,x.amount]))
  const area=[...new Set([...current.keys(),...old.keys()])].map(key=>{
   const amount=current.get(key)||0,d=before?amount-(old.get(key)||0):null
   return {key,amount,delta:d,share:delta?100*d/delta:null}
  })
  const r={version,kind,win,path:[],filters:{},ok:!!before,a:now.a,b:before?.a||null,delta,mix,area,current:{missing:[],observations:now.observations},before:before?{missing:[],observations:before.observations}:null}
  const packet=languagePacket(r,new Set(area.map(x=>x.key)))
  return {packet,source:version,check:digest([version,packet])}
 })
}
export function approvedBrief(root,readPacket){
 return async({version,kind,win})=>{
  const item=await readPacket(kind,win.end)
  if(!item||item.source!==version||item.check!==digest([version,item.packet])||digest(win)!==digest(item.packet.window)||item.packet.kind!==kind)return null
  const result=display(root,item.packet)
  if(result.state==='검증 완료'){
   const {dictionary,metrics}=item.packet
   const text=result.sections.map(section=>({...section,lines:section.lines.map(line=>({...line,
    proof:line.refs.map(id=>({id,label:dictionary[id].label,value:metrics[id],unit:dictionary[id].unit}))
   }))}))
   return {validated:true,kind,version,win,text}
  }
  return null
 }
}
