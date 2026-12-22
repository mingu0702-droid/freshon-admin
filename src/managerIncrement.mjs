import {projectDay,projectedRange,combine} from './managerProjection.mjs'
import {classify} from './managerHistoryPage.mjs'
import {historyWindow} from './managerHistory.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {digest} from './salesPacket.mjs'
import {briefs} from './managerBrief.mjs'
import {enrichInputs} from './managerLongInputs.mjs'
import {kinds,validateInput} from './managerContract.mjs'
import {gunzipSync} from 'node:zlib'
const centers=['오산','영남','호남']
const check=v=>{if(!v)throw Error('INCREMENT')}
function compact(days){
 const map=new Map(),counts={pending:0,excluded:0}
 for(const {rows,center,counts:c} of days){
  if(c){counts.pending+=c.pending;counts.excluded+=c.excluded}
  for(const [id,route,value,,province,district] of rows){
   if(!c){
    const state=classify(route,center)[1]
    if(state!=='assigned')counts[state==='pending'?'pending':'excluded']++
   }
   const k=id+'|'+province+'|'+district
   if(!map.has(k))map.set(k,[id,null,0,null,province,district])
   map.get(k)[2]+=value
  }
 }
 return {rows:[...map.values()],counts}
}
// Build compressed contributions from the already verified baseline just once.
export function contributionSeed(files){
 let month,days=[]
 function flush(){
  if(!days.length)return
  files.put('month-'+month,compact(days))
  for(const d of days)files.put('part-'+d.date+'-'+d.center,d)
  days=[]
 }
 return {record(date,center,rows){
  const k=date.slice(0,7)+'-'+center
  if(month!==k){flush();month=k}
  days.push({...compact([{rows,center}]),date,center})
 },flush}
}
function bitmap(list){
 const words=new Map()
 for(const [id] of list){
  check(Number.isSafeInteger(id)&&id>0&&id<=10000000)
  const word=id>>>5
  words.set(word,(words.get(word)||0)|1<<(id&31))
 }
 return [...words].flat()
}
function outline(n){const {stores,...rest}=n;return {...rest,bits:bitmap(stores)}}
function buildMonth(days,put){
 const items=combine(days),dates=days.map(d=>d.date),scopes={}
 for(const root of items.filter(t=>t.p.length<=1)){
  const select=n=>!root.p.length?n.p.length<=1:n.p[0]===root.p[0]
  const project=n=>!root.p.length&&n.p.length?{p:n.p,a:n.a}:outline(n)
  const details={}
  if(root.p.length)for(const child of items.filter(n=>select(n)&&n.p.length===2)){
   const pairs=days.flatMap(d=>{
    const n=d.items.find(x=>x.p.length===2&&select(x)&&x.p[1]===child.p[1])
    return n?[[d.date,n.stores]]:[]
   })
   details[child.p[1]]=put(pairs)
  }
  scopes[JSON.stringify(root.p)]=[put(items.filter(select).map(project)),put(days.map(d=>[d.date,d.items.filter(select).map(project)])),details]
 }
 return {dates,scopes,center:days[0].center,start:dates[0],end:dates.at(-1),namespace:'history'}
}
export function connectView(base,files,ref){
 const index=files.read(ref)
 check('view-'+digest(index)===ref&&index.base===base.version)
 return {index,version:index.version,read:r=>r[0]==='patch'?files.read(r[1]):base.read(r)}
}
export async function rebuild({base,files,changes,version,until,baseEnd,corrections={}}){
 const put=x=>['patch',files.put('b-'+digest(x),x)]
 const replaced=(d,c)=>Object.hasOwn(corrections,d+'/'+'01'+(centers.indexOf(c)+1))
 const split=m=>m.end>baseEnd||m.dates.some(d=>replaced(d,m.center))
 const months=base.index.months.filter(m=>!split(m)),summary=base.index.summary.filter(s=>s.date<=baseEnd&&!replaced(s.date,s.center))
 // Split the cutoff month in the replay fixture without using the withheld day.
 for(const m of base.index.months.filter(m=>m.start<=baseEnd&&split(m))){
  const dates=m.dates.filter(d=>d<=baseEnd&&!replaced(d,m.center))
  if(!dates.length)continue
  const scopes={}
  for(const [k,[,daily,detail]] of Object.entries(m.scopes)){
   const rows=base.read(daily).filter(([d])=>dates.includes(d))
   const merged=new Map()
   for(const [,items] of rows)for(const n of items){
    const key=JSON.stringify(n.p)
    if(!merged.has(key))merged.set(key,{p:n.p,bits:new Map()})
    const t=merged.get(key)
    for(const f of ['a','b','u','x','v','s','h'])if(n[f]!=null)t[f]=(t[f]||0)+n[f]
    for(let i=0;i<(n.bits||[]).length;i+=2)t.bits.set(n.bits[i],(t.bits.get(n.bits[i])||0)|n.bits[i+1])
   }
   scopes[k]=[put([...merged.values()].map(x=>({...x,bits:[...x.bits].flat()}))),put(rows),Object.fromEntries(Object.entries(detail).map(([name,r])=>[name,put(base.read(r).filter(([d])=>dates.includes(d)))]))]
  }
  months.push({...m,dates,start:dates[0],end:dates.at(-1),scopes})
 }
 let current,group=[]
 function flush(){
  if(group.length)months.push(buildMonth(group,put))
  group=[]
 }
 for await(const d of changes){
  if(d.cachedMonth){
   flush()
   months.push(...d.cachedMonth.months)
   summary.push(...d.cachedMonth.summary)
   continue
  }
  const center=centers[+d.center-11],date=d.date
  check(center&&(date>baseEnd||replaced(date,center))&&date<=until)
  const k=date.slice(0,7)+'/'+center
  if(k!==current){flush();current=k}
  const id=date+'-'+d.center+'-'+digest(d)
  const contribution=files.put('change-'+id,compact([d]))
  if(!d.rows.length){
   check(d.state==='ZERO_VERIFIED'&&d.amount===0&&d.evidence)
   summary.push({center,date,contribution,amount:0,assigned:0,pending:0,excluded:0,vehicles:0,stops:0,empty:true})
   months.push({center,start:date,end:date,dates:[date],namespace:'zero',scopes:{}})
   continue
  }
  const x=projectDay(date,center,d.rows,d.amount,classify)
  const {a:amount,b:assigned,u:pending,x:excluded,v:vehicles,s:stops,h:excludedStops}=x.items[0]
  const classes=new Map()
  for(const [,label,state,v,n] of x.fleet){
   const key=label+'|'+state
   if(!classes.has(key))classes.set(key,[label,state,0,0,0])
   const row=classes.get(key)
   row[2]+=v;row[3]+=state==='pending'?0:1;row[4]+=n
  }
  summary.push({date,center,amount,assigned,pending,excluded,vehicles,stops,excludedStops,classes:[...classes.values()],contribution})
  group.push(x)
 }

 flush()
 const index={version,base:base.version,end:until,summary,months,prepared:{},corrections}
 const read=r=>r[0]==='patch'?files.read(r[1]):base.read(r)
 for(const kind of kinds){
  const w=historyWindow({kind,end:until},period)
  for(const [start,end] of [[w.start,w.end],...(!w.noComparison?[[w.prevStart,w.prevEnd]]:[])]){
   const r=await projectedRange(index,read,start,end,centers)
   check(!r.missing&&!r.mixed)
   index.prepared[JSON.stringify([start,end,centers])]=put(r)
  }
 }
 const ref=files.put('view-'+digest(index),index)
 return {ref,src:connectView(base,files,ref)}
}
export async function produce({src,files,brand,key}){
 const end=src.index.end,cuts=new Set()
 for(const kind of kinds){
  const w=historyWindow({kind,end},period)
  for(const d of [w.start,w.prevStart,new Date(Date.parse(w.prevEnd)+86400000).toISOString().slice(0,10)])cuts.add(d)
 }
 const groups=new Map()
 for(const t of src.index.summary){
  const id=t.date.slice(0,7)+'-01'+(centers.indexOf(t.center)+1)
  if(!groups.has(id))groups.set(id,[])
  groups.get(id).push(t)
 }
 const each=fn=>{
  for(const [id,rows] of groups){
   const first=id.slice(0,7)+'-01',center=id.slice(-3)
   const last=new Date(Date.UTC(+id.slice(0,4),+id.slice(5,7),0)).toISOString().slice(0,10)
   if(!rows.some(t=>t.contribution)&&rows.length===+last.slice(-2)&&![...cuts].some(d=>d>first&&d<=last)){
    fn(first,center,files.read('month-'+id))
   }else for(const t of rows)fn(t.date,center,files.read(t.contribution||'part-'+t.date+'-'+center))
  }
 }
 const inputs=await briefs(src,visit=>each((date,c,obj)=>{for(const [id,,v] of obj.rows)visit(date,id,v)}))
 const {feed,finish}=enrichInputs(inputs,src.index,brand,key)
 each((date,c,obj)=>feed(date,c,obj.rows,obj.counts))
 const refs={}
 for(const item of finish()){
  validateInput(item.packet)
  refs[item.packet.kind]=files.put('ai-'+item.check,item)
 }
 return refs
}
export async function stageView(journal,base,files,baseEnd,brand,key){
 const h=await journal.head()
 check(h.version===h.published&&h.review===h.staged)
 const packet=JSON.parse(gunzipSync(await journal.read(h.review)))
 check(packet.ready&&packet.version===h.version)
 const groups=new Map()
 for(const [k,ref] of Object.entries(h.days))if(k.slice(0,10)>baseEnd||h.corrections?.[k]){
  if(h.corrections?.[k])check(h.corrections[k].day===ref.id)
  const id=k.slice(0,7)+'/'+k.slice(-3)
  if(!groups.has(id))groups.set(id,[])
  groups.get(id).push([k,ref])
 }
 check(groups.size)
 const save=[]
 async function* changed(){
  for(const [id,entries] of groups){
   entries.sort(([a],[b])=>a.localeCompare(b))
   const cache='monthview-'+digest([base.version,baseEnd,id,entries.map(([k,r])=>[k,r.id])])
   if(files.has(cache)){
    yield {cachedMonth:files.read(cache)}
    continue
   }
   save.push([cache,id])
   for(const [k,ref] of entries){
    const d=JSON.parse(gunzipSync(await journal.read(ref.detail),{maxOutputLength:8388608}))
    check(digest(d)===ref.id&&k===d.date+'/'+d.center)
    yield d
   }
  }
 }
 const {src,ref}=await rebuild({base,files,changes:changed(),baseEnd,version:h.version,until:packet.end,corrections:h.corrections})
 for(const [cache,id] of save){
  const match=(date,c)=>date.slice(0,7)===id.slice(0,7)&&c===centers[+id.slice(-3)-11]
  files.put(cache,{months:src.index.months.filter(m=>match(m.start,m.center)&&m.dates.every(date=>date>baseEnd||h.corrections?.[date+'/'+id.slice(-3)])),summary:src.index.summary.filter(t=>match(t.date,t.center)&&(t.date>baseEnd||h.corrections?.[t.date+'/'+id.slice(-3)]))})
 }
 for(const w of Object.values(packet.windows)){
  const {a}=await projectedRange(src.index,src.read,w.start,w.end,centers)
  for(const k of ['amount','assigned','pending','excluded','vehicles','stops'])check(a[k]===w.available[k])
 }
 const inputs=await produce({src,files,brand,key})
 return {ref,inputs,version:h.version}
}
