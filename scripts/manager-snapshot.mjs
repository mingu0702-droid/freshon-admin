import {DatabaseSync} from 'node:sqlite'
import {gzipSync,gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {join,resolve,relative} from 'node:path'
import {readFileSync,writeFileSync,mkdirSync,renameSync} from 'node:fs'
import {projectDay,combine,projectedRange} from '../src/managerProjection.mjs'
import {classify} from '../src/managerHistoryPage.mjs'
const [infile,dir,end]=process.argv.slice(2)
if(!relative(process.cwd(),resolve(dir)).startsWith('..')||!/^20\d\d-\d\d-\d\d$/.test(end))throw Error('PRIVATE_ONLY')
mkdirSync(dir,{recursive:true})
const db=new DatabaseSync(join(process.env.LOCALAPPDATA,'OpsmapSalesReview27','history.sqlite'),{readOnly:true})
db.exec('PRAGMA busy_timeout=5000')
const sha=x=>createHash('sha256').update(x).digest('hex')
import {openSync,readSync,writeSync,closeSync,fsyncSync} from 'node:fs'
const output=join(dir,'장기검산.mis')
const fd=openSync(output+'.part','w+',0o600)
let offset=0
function block(value){
 const bytes=gzipSync(JSON.stringify(value),{level:2})
 if(bytes.length>4194304||writeSync(fd,bytes)!==bytes.length)throw Error('SAVE_INDEX')
 const ref=[offset,bytes.length,sha(bytes)]
 offset+=bytes.length
 return ref
}
function bitmap(stores){
 const words=new Map()
 for(const [id] of stores){
  const n=typeof id==='string'?Number(id.slice(1)):id
  if(!Number.isSafeInteger(n)||n<0||n>10000000)throw Error('IDENTIFIER')
  const index=n>>>5
  words.set(index,(words.get(index)||0)|(1<<(n&31)))
 }
 return [...words].flat()
}
function saveMonth(days){
 const items=combine(days),dates=days.map(d=>d.date),center=days[0].center
 const groups=new Map()
 for(const n of items){
  const k=JSON.stringify(n.p.slice(0,1))
  if(!groups.has(k))groups.set(k,[])
  groups.get(k).push(n)
 }
 const scopes={}
 for(const [k,nodes] of groups){
  const scope=JSON.parse(k)
  const children=scope.length?nodes.slice(1):items.filter(n=>n.p.length===1)
  const project=list=>list.map(({stores,...n})=>n.p.length===1&&!scope.length?{p:n.p,a:n.a}:{...n,bits:bitmap(stores)})
  const matches=n=>n.p.length===scope.length&&(!scope.length||n.p[0]===scope[0])||n.p.length===scope.length+1&&(!scope.length||n.p[0]===scope[0])
  const monthly=block(project([nodes[0],...children]))
  const daily=block(days.map(d=>[d.date,project(d.items.filter(matches))]))
  const details={}
  for(const n of scope.length?children:[]){
   const pairs=days.flatMap(d=>{
    const row=d.items.find(x=>x.p.length===2&&x.p[0]===n.p[0]&&x.p[1]===n.p[1])
    return row?[[d.date,row.stores]]:[]
   })
   details[n.p[1]]=block(pairs)
  }
  scopes[k]=[monthly,daily,details]
 }
 months.push({start:dates[0],end:dates.at(-1),dates,center,namespace:days[0].namespace,scopes})
}
const legacy=JSON.parse(readFileSync(infile))
const centers={'011':'오산','012':'영남','013':'호남'}
const manifest=db.prepare('SELECT date,center,state,total,n,version,chk FROM d WHERE date<=? ORDER BY date,center').all(end)
const get=db.prepare('SELECT blob FROM d WHERE date=? AND center=?')
const inventory=new Map(),summary=[],months=[],pending=[]
const info=new Map(manifest.map(t=>[t.date+t.center,t]))
const start='2023-01-01'
for(const center of Object.keys(centers)){
 let days=[]
 function flush(){
  if(!days.length)return
  saveMonth(days)
  days=[]
  global.gc?.()
 }
 for(let i=Date.parse(start);i<=Date.parse(end);i+=86400000){
  const date=new Date(i).toISOString().slice(0,10),t=info.get(date+center)
  const old=!t&&center==='011'&&legacy.totals.find(t=>t.date===date)

  if(t?.state==='ZERO_VERIFIED'){
   if(!db.prepare('SELECT 1 FROM corroboration WHERE date=? AND center=?').get(date,center))throw Error('NO_PROOF')
   summary.push({date,center:centers[center],amount:0,assigned:0,pending:0,excluded:0,vehicles:0,stops:0,excludedStops:0,rows:0,empty:true})
   months.push({start:date,end:date,dates:[date],center:centers[center],namespace:'zero',scopes:{}})
   continue
  }
  if(!old&&t?.state!=='OK'){pending.push([date,centers[center],t?.state||'MISSING']);continue}
  let rows
  if(old)rows=legacy.data.filter(x=>x.date===date).map(x=>['P'+x.code.split(' ')[1],x.vehicle||'미배정',x.amount,x.deliveries,x.province||'미분류',x.district||'미분류'])
  else{
   const {blob}=get.get(date,center)
   if(sha(blob)!==t.chk)throw Error('DIGEST')
   rows=JSON.parse(gunzipSync(blob))
   if(rows.length!==t.n)throw Error('COUNT')
  }
  const d=projectDay(date,centers[center],rows,old?old.sum:t.total,classify,old?'legacy':'history')
  if(days.length&&(days[0].date.slice(0,7)!==date.slice(0,7)||days[0].namespace!==d.namespace))flush()
  days.push(d)
  const {a,b,u,x,v,s,h}=d.items[0]
  const classes=new Map()
  for(const [,group,state,amt,stops] of d.fleet){
   const key=group+'|'+state
   if(!classes.has(key))classes.set(key,[group,state,0,0,0])
   const z=classes.get(key)
   z[2]+=amt;z[3]+=state==='pending'?0:1;z[4]+=stops
  }
  summary.push({date,center:d.center,classes:[...classes.values()],amount:a,assigned:b,pending:u,excluded:x,vehicles:v,stops:s,excludedStops:h,rows:rows.length})
  for(const [route,group,state,amt,stops] of d.fleet){
   const year=date.slice(0,4),k=JSON.stringify([year,center,route])
   if(!inventory.has(k))inventory.set(k,[year,d.center,route,group,state,date,date,0,0,0])
   const z=inventory.get(k)
   z[6]=date;z[7]++;z[8]+=amt;z[9]+=stops
  }
 }
 flush()
}
db.close()
const fleet=[...inventory.values()]
if(fleet.reduce((a,x)=>a+x[8],0)!==summary.reduce((a,x)=>a+x.amount,0))throw Error('FLEET')
const file=(name,content)=>{const path=join(dir,name);writeFileSync(path+'.part',content);renameSync(path+'.part',path)}
const prepared={}
const read=([pos,length,hash])=>{
 const b=Buffer.alloc(length)
 if(readSync(fd,b,0,length,pos)!==length||sha(b)!==hash)throw Error('READ')
 return JSON.parse(gunzipSync(b))
}
const firstWeek=new Date(Date.parse(end)-(new Date(end).getUTCDay()+6)%7*86400000).toISOString().slice(0,10)
for(const keys of [Object.values(centers),...Object.values(centers).map(k=>[k])]){
 for(const lo of new Set([start,end,end.slice(0,7)+'-01',end.slice(0,4)+'-01-01',firstWeek])){
  const result=await projectedRange({months},read,lo,end,keys)
  const d=summary.filter(x=>keys.includes(x.center)&&x.date>=lo&&x.date<=end)
  for(const field of ['amount','stops','vehicles','assigned','excluded','pending']){
   if(d.reduce((s,x)=>s+x[field],0)!==result.a[field])throw Error('SOURCE_TOTAL')
  }
  prepared[JSON.stringify([lo,end,keys])]=block(result)
 }
}
const index=block({end,months,prepared,summary:summary.map(({rows,excludedStops,...d})=>d)})
fsyncSync(fd);closeSync(fd)
renameSync(output+'.part',output)
file('history.json',JSON.stringify({end,version:index[2],index,summary,pending}))
file('inventory.json',JSON.stringify(fleet))
console.log(JSON.stringify({verified:summary.length,months:months.length,peak:process.resourceUsage().maxRSS/1024}))
