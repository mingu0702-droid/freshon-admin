import {gunzipSync} from 'node:zlib'
import {digest} from './salesPacket.mjs'
import {rollup} from './managerHistory.mjs'
const check=x=>{if(!x)throw Error('BASELINE')}
const centers=['011','012','013']
// One offline import only. The encrypted journal head inherits a pinned, read-only base.
export function seedHistory(store,baseVersion,until,labels=()=>[],record=()=>{}){
 check(/^[0-9a-f]{40}$/.test(baseVersion))
 const {index,files}=store.get('index')
 const end=until||index.end
 check(end<=index.end)
 const start=new Date(Date.parse(end)-6*86400000).toISOString().slice(0,10)
 const proof=new Set(store.get('evidence',files.evidence).map(t=>t.date+t.center))
 const summary=new Map(index.summary.map(t=>[t.date+'/'+centers[['오산','영남','호남'].indexOf(t.center)],t]))
 const days={},totals={},months={},recent={}
 for(const [name,hash] of Object.entries(files)){
  if(!name.startsWith('source/'))continue
  const bucket={}
  for(const d of store.get(name,hash)){
   const {date,center}=d
   if(date>end)continue
   const key=date+'/'+center,s=summary.get(key)
   check(s&&!days[key]&&d.total===s.amount&&name==='source/'+date.slice(0,7)+'/'+center)
   const rows=JSON.parse(gunzipSync(Buffer.from(d.blob,'base64'),{maxOutputLength:8388608}))
   check(rows.length===d.n&&(rows.length||s.empty&&proof.has(date+center)))
   record(date,center,rows)
   const dims={province:new Map(),district:new Map(),channel:new Map(),brand:new Map(),type:new Map()}
   let sum=0
   for(const [id,,v,,province,district] of rows){
    const [channel,brand,type]=labels(id,center,date)
    sum+=v
    for(const [k,label] of Object.entries({province,district,channel,brand,type})){
     const n=label||'미분류'
     dims[k].set(n,(dims[k].get(n)||0)+v)
     const m=bucket[k]??=new Map()
     m.set(n,(m.get(n)||0)+v)
    }
   }
   check(sum===s.amount)
   if(date>=start)recent[key]=Object.fromEntries(Object.entries(dims).map(([k,m])=>[k,[...m]]))
   const {amount,assigned,pending,excluded,vehicles,stops,empty}=s
   totals[key]={date,center,amount,assigned,pending,excluded,vehicles,stops,empty}
   days[key]={id:digest([baseVersion,key,d.chk]),base:name}
  }
  if(Object.keys(bucket).length)months[name.slice(7)]=Object.fromEntries(Object.entries(bucket).map(([k,m])=>[k,[...m]]))
 }
 check(rollup(Object.values(totals),{start:'2023-01-01',end,centers}).complete)
 return {days,totals,months,recent,baseVersion,published:baseVersion,version:baseVersion}
}
