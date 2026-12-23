import {historyWindow} from './managerHistory.mjs'
import {period} from '../public/opsmap/sales/engine.mjs'
import {gunzipSync} from 'node:zlib'
import {digest} from './salesPacket.mjs'
import {naverReader,compactNaver,naverMark} from './managerNaver.mjs'
import {naverPacket} from './managerNaverInput.mjs'
const names=['오산','영남','호남']
const check=ok=>{if(!ok)throw Error('NAVER_RELEASE')}
// The seed is the already checked history. Changes come only from the verified private journal.
// Store immutable encrypted objects first. Readers require the exact published version.
export async function prepareNaver({journal,view,files,seed,ready}){
 const h=await journal.head(),version=view.version
 check(h.published===version&&h.version===version&&h.review===h.staged)
 const id='naver-ready-v6-'+version
 if(files.has(id))return files.read(id)
 const days=new Map(seed.map(d=>[d.date+'/'+d.center,d]))
 const refs=[]
 for(const item of view.index.summary.slice().sort((a,b)=>a.date.localeCompare(b.date)||names.indexOf(a.center)-names.indexOf(b.center))){
  const {date,center,amount}=item
  if(date<'2026-09-01')continue
  const key=date+'/'+center,k=date+'/01'+(names.indexOf(center)+1)
  const ref=h.days[k]
  let d=days.get(key)
  if(!d||h.corrections?.[k]||ref?.detail&&d.version!==ref.version){
   check(ref?.detail&&(!h.corrections?.[k]||h.corrections[k].day===ref.id))
   const cached='naver-day-'+ref.id
   if(files.has(cached))d=files.read(cached)
   else{
    check(await ready())
    const src=JSON.parse(gunzipSync(await journal.read(ref.detail),{maxOutputLength:8388608}))
    check(digest(src)===ref.id&&src.center===k.slice(-3)&&src.date===date&&src.amount===amount&&
      (src.rows.length||src.state==='ZERO_VERIFIED')&&src.rows.every(x=>typeof x[6]==='string'))
    const hits=src.rows.filter(x=>naverMark(x[6]))
    d=compactNaver({date,center,total:amount,version:ref.id,amount:hits.reduce((a,x)=>a+x[2],0),stores:new Set(hits.map(x=>x[0])).size,rows:src.rows})
    d={...d,vehicles:[...d.vehicles]}
    files.put(cached,d)
   }
  }
  check(d.date===date&&d.center===center&&d.total===amount&&Array.isArray(d.rows))
  const {date:day,center:site,total,version:source,amount:value,stores,rows,areas,vehicles}=d
  const obj={date:day,center:site,total,version:source,amount:value,stores,rows,areas:areas||[],vehicles:[...vehicles||[]]}
  const blob='naver-block-'+digest(obj)
  if(!files.has(blob))files.put(blob,obj)
  refs.push(blob)
 }
 const candidate={version,refs,packets:{},summaries:{}}
 const reader=openNaverView(candidate,files)
 for(const kind of ['day','week','month','year','cumulative']){
  check(await ready())
  const p=naverPacket(reader,view.index.end,kind,version)
  check(p.ready)
  const ref='naver-packet-'+p.inputDigest
  files.put(ref,p)
  check(digest(files.read(ref))===digest(p))
  candidate.packets[kind]=ref
  const win=historyWindow({kind,end:view.index.end},period)
  for(const keys of [names,...names.map(x=>[x])]){
   const value=JSON.parse(JSON.stringify(reader({kind,win,keys,path:[]})))
   const k=digest([kind,win,keys]),block='naver-block-'+digest(value)
   files.put(block,value)
   candidate.summaries[k]=block
  }
 }
 const latest=await journal.head()
 check(latest.version===version&&latest.published===version&&await ready())
 files.put(id,candidate)
 return files.read(id)
}
export function openNaverView(candidate,files,position){
 let read
 return query=>{
  if(!read)read=naverReader(candidate.refs.map(ref=>{
   const obj=files.read(ref)
   check(ref==='naver-block-'+digest(obj))
   return {...obj,vehicles:new Map(obj.vehicles)}
  }),position)
  return read(query)
 }
}
