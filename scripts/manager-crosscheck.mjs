import {readFileSync} from 'node:fs'
import {vault,openVault} from '../src/managerVault.mjs'
import {gunzipSync} from 'node:zlib'
import {classify} from '../src/managerHistoryPage.mjs'
import assert from 'node:assert/strict'
import {projectedRange} from '../src/managerProjection.mjs'
const store=vault(process.argv[2],Buffer.from(readFileSync(0,'utf8').trim(),'base64'))
const src=openVault(store),{index,files}=store.get('index')
const sum=new Map(),all=new Set(),names=['오산','영남','호남']
let empty=0,count=0,n=0
for(const [name,h] of Object.entries(files)){
 if(!name.startsWith('source/'))continue
 for(const d of store.get(name,h)){
  const rows=JSON.parse(gunzipSync(Buffer.from(d.blob,'base64')))
  n++;empty+=Number(!rows.length);count+=rows.length
  const key=d.date.slice(0,4)+'/'+d.center
  if(!sum.has(key))sum.set(key,{amount:0,assigned:0,pending:0,excluded:0,vehicles:0,stops:0,stores:new Set(),area:new Map()})
  const r=sum.get(key),v=new Set(),s=new Set()
  for(const [id,route,value,,region] of rows){
   const state=classify(route,d.center)[1]
   r.amount+=value;r[state==='assigned'||state==='pending'?state:'excluded']+=value
   if(state==='assigned'){v.add(route);s.add(JSON.stringify([route,id]))}
   r.area.set(region,(r.area.get(region)||0)+value)
   all.add(id);r.stores.add(id)
  }
  r.vehicles+=v.size;r.stops+=s.size
 }
}
const totals={}
for(const [key,r] of sum){
 const [y,c]=key.split('/')
 const a=await projectedRange(index,src.read,y+'-01-01',index.end.startsWith(y)?index.end:y+'-12-31',[names[+c-11]])
 for(const k of ['amount','assigned','pending','excluded','vehicles','stops']){
  assert.equal(r[k],a.a[k]);totals[k]=(totals[k]||0)+r[k]
 }
 assert.equal(r.stores.size,a.a.stores)
 assert.equal(r.area.size,a.area.length)
 for(const x of a.area)assert.equal(r.area.get(x.key),x.amount)
}
console.log({count,n,empty,stores:all.size,groups:sum.size,totals})
