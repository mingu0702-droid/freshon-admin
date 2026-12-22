import {digest} from './salesPacket.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {historyWindow} from './managerHistory.mjs'
import {projectedRange} from './managerProjection.mjs'
// Collector produces monthly customer contributions. The reader only returns aggregate counts above district level.
const centers=['오산','영남','호남']
const check=v=>{if(!v)throw Error('COHORT')}
export function cohorts(files,position=()=>null){
 return async({index,win,keys,path,current,before,guard=()=>{}})=>{
  const groups=new Map(),pairs=new Map(),valid=before&&!before.missing&&!current.missing
  for(const t of index.summary){
   if(!keys.includes(t.center)||t.date>win.end)continue
   const key=t.date.slice(0,7)+'-01'+(centers.indexOf(t.center)+1)
   if(!groups.has(key))groups.set(key,[])
   groups.get(key).push(t)
  }
  const all={now:new Map(),old:new Map(),past:new Set()}
  function add(g,i,id,v){
   if(i==='past')g.past.add(id)
   else g[i].set(id,(g[i].get(id)||0)+v)
  }
  function ingest(date,chunk){
   const i=date>=win.start?'now':valid&&date>=win.prevStart&&date<=win.prevEnd?'old':'past'
   if(!valid&&i!=='now')return
   for(const [id,,value,,province,district] of chunk.rows){
    if(path.length&&path[0]!==province||path.length===2&&path[1]!==district)continue
    add(all,i,id,value)
    if(path.length===2)continue
    const name=path.length?district:province
    if(!pairs.has(name))pairs.set(name,{now:new Map(),old:new Map(),past:new Set()})
    add(pairs.get(name),i,id,value)
   }
  }
  for(const [id,rows] of groups){
   const first=id.slice(0,7)+'-01',last=new Date(Date.UTC(+id.slice(0,4),+id.slice(5,7),0)).toISOString().slice(0,10)
   if(!valid&&last<win.start)continue
   await new Promise(r=>setImmediate(r));guard()
   if(rows.length===+last.slice(8)&&!rows.some(t=>t.contribution)&&
      !(first<win.start&&last>=win.start)&&!(valid&&((first<win.prevStart&&last>=win.prevStart)||(first<=win.prevEnd&&last>win.prevEnd)))){
    ingest(first,files.read('month-'+id))
   }else for(const t of rows)ingest(t.date,files.read(t.contribution||'part-'+t.date+'-'+id.slice(-3)))
  }
  const sum=m=>[...m.values()].reduce((a,b)=>a+b,0)
  check(current.a.stores===all.now.size&&current.a.amount===sum(all.now))
  if(valid)check(before.a.stores===all.old.size&&before.a.amount===sum(all.old))
  function mix({now,old,past}){
   const stats={stores:now.size}
   if(!valid)return stats
   Object.assign(stats,{first:0,resumed:0,lost:0,common:0,storeDelta:now.size-old.size})
   for(const [k,v] of now)if(old.has(k))stats.common+=v-old.get(k)
   else stats[past.has(k)?'resumed':'first']++
   for(const k of old.keys())if(!now.has(k))stats.lost++
   return stats
  }
  const area=[]
  for(const [name,pair] of pairs){
   if(!pair.now.size&&!pair.old.size)continue
   check((current.area.find(x=>x.key===name)?.amount||0)===sum(pair.now))
   if(valid)check((before.area.find(x=>x.key===name)?.amount||0)===sum(pair.old))
   area.push([name,mix(pair)])
  }
  const shops=[]
  if(path.length===2){
   for(const id of new Set([...all.now.keys(),...all.old.keys()])){
    const label=!valid?'비교 없음':!all.now.has(id)?'미거래':all.old.has(id)?'공통':all.past.has(id)?'재거래':'첫 관측'
    shops.push([id,label,position(id,path)])
   }
  }
  return {area,shops,mix:valid?mix(all):null}
 }
}

// Keep only counts and changes here. Store identities and pin coordinates are resolved for district detail only.
const idFor=(version,win,keys,path)=>'cohort-v1-'+digest([version,win,keys,path])
export async function prepareCounts(src,files,cache,guard=()=>{}){
 const {version,index,read}=src,calc=cohorts(files)
 let added=0
 for(const kind of ['day','week','month','year','cumulative']){
  const win=historyWindow({kind,end:index.end},period)
  const id=idFor(version,win,centers,[])
  if(cache.has(id))continue
  guard()
  const current=await projectedRange(index,read,win.start,win.end,centers)
  const before=win.noComparison?null:await projectedRange(index,read,win.prevStart,win.prevEnd,centers)
  const result=await calc({index,win,keys:centers,path:[],current,before,guard})
  check(!result.shops.length)
  cache.put(id,result)
  added++
 }
 return added
}
export function countReader(src,cache,calc){
 const pending=new Map()
 return async args=>{
  const {win,keys,path}=args
  const id=idFor(src.version,win,keys,path)
  if(!path.length&&cache.has(id))return cache.read(id)
  if(path.length===2)return calc(args)
  if(!pending.has(id))pending.set(id,calc(args).finally(()=>pending.delete(id)))
  return pending.get(id)
 }
}
