import {createHash} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {analyze,dimensions,aiFacts,validateSelection} from '../public/opsmap/sales/engine.mjs'

const assert=(ok,code='SALES_INVALID')=>{if(!ok)throw Error(code)}
const hash=data=>createHash('sha256').update(data).digest('hex')
const iso=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
const limit=8*1024*1024
const fields=['date','id','orderId','deliveryId','name','amount',...dimensions.filter(d=>d!=='weekday')]
const safe=x=>typeof x==='string'&&x.length>0&&x.length<=160&&!/[\x00-\x1f]/.test(x)

// Only a trusted ingest job receives publish(). storage is a private adapter, never a web parameter.
// index() returns {revision,days}, blob(hash) returns bytes. put() is immutable by digest.
// compareAndSwap(revision,days) atomically replaces the index on match, leaving prior blobs intact.
export function createSalesStore({storage,source}) {
  assert(safe(source))
  async function index(){
    const manifest=await storage.index()
    assert(manifest?.days && manifest.revision!=null,'SALES_INDEX_MISSING')
    for(const [d,x] of Object.entries(manifest.days)){
      assert(iso(d)&&x.source===source&&safe(x.version)&&/^[a-f0-9]{64}$/.test(x.digest)&&
        Number.isSafeInteger(x.count)&&x.count>=0&&Number.isSafeInteger(x.total)&&
        Number.isSafeInteger(x.observed)&&Number.isSafeInteger(x.size)&&x.size>0&&x.size<=limit,'SALES_INDEX_INVALID')
    }
    return manifest
  }
  async function publish({date,version,observed,rows,total,count,complete,closed}){
    assert(iso(date)&&safe(version)&&Number.isSafeInteger(observed)&&observed>0&&complete===true&&
      Array.isArray(rows)&&rows.length===count&&Number.isSafeInteger(total)&&(count>0||closed===true),'SALES_INCOMPLETE')
    const ids=new Set()
    let amount=0
    const lines=rows.map(row=>{
      assert(row.date===date&&safe(row.id)&&!ids.has(row.id)&&Number.isSafeInteger(row.amount)&&
        (row.source==null||row.source===source)&&(row.version==null||row.version===version),'SALES_LINE_INVALID')
      ids.add(row.id)
      amount+=row.amount
      assert(Number.isSafeInteger(amount))
      return fields.map(f=>{
        const v=row[f]??null
        assert(v===null||Number.isSafeInteger(v)||safe(v))
        return v
      })
    })
    assert(amount===total,'SALES_TOTAL_MISMATCH')
    const bytes=Buffer.from(JSON.stringify(lines))
    assert(bytes.length<=limit,'SALES_DAY_LIMIT')
    const packed=gzipSync(bytes)
    const digest=hash(packed)
    const {revision,days}=await index()
    const before=days[date]
    if(before?.version===version){
      assert(before.digest===digest,'SALES_VERSION_CONFLICT')
      return {changed:false}
    }
    assert(!before||observed>before.observed,'SALES_STALE')
    await storage.put(digest,packed)
    assert(hash(await storage.blob(digest))===digest,'SALES_READBACK')
    const entry={source,version,digest,observed,total,count,size:bytes.length}
    assert(await storage.compareAndSwap(revision,{...days,[date]:entry})===true,'SALES_CONFLICT')
    const confirmed=(await index()).days[date]
    assert(confirmed?.digest===digest&&confirmed.version===version,'SALES_READBACK')
    return {changed:true,date}
  }
  async function read(entry,date){
    const bytes=await storage.blob(entry.digest)
    assert(entry.source===source&&hash(bytes)===entry.digest,'SALES_CORRUPT')
    const raw=gunzipSync(bytes,{maxOutputLength:limit})
    assert(raw.length===entry.size,'SALES_CORRUPT')
    const lines=JSON.parse(raw)
    assert(lines.length===entry.count,'SALES_CORRUPT')
    let total=0
    const rows=lines.map(line=>{
      const row={source,version:entry.version}
      fields.forEach((f,i)=>{if(line[i]!=null)row[f]=line[i]})
      assert(row.date===date,'SALES_CORRUPT')
      total+=row.amount
      return row
    })
    assert(total===entry.total,'SALES_CORRUPT')
    return rows
  }
  return {publish,index,read}
}

// Streaming long-window summaries. Avoid approximate unique counts and never multiply
// distinct orders by summing daily counts. Detailed insights still require the bounded engine.
async function streamSummary(entries,q,store) {
  const range=(a,b)=>{
    const dates=[]
    for(let t=Date.parse(a);t<=Date.parse(b);t+=86400000)dates.push(new Date(t).toISOString().slice(0,10))
    return dates
  }
  const dates=range(q.start,q.end),prior=q.prevStart?range(q.prevStart,q.prevEnd):[]
  const daily=new Map()
  const group=new Map()
  const filters=Object.entries(q.filters??{}).map(([f,list])=>[f,new Set((Array.isArray(list)?list:[list]).map(String))])
  const blank=()=>({amount:0,lines:0,stores:new Set(),activeDays:0,lastDate:null})
  const total=[blank(),blank()]
  let pairs=0
  function add(acc,row,date,code){
    acc.amount+=row.amount
    assert(Number.isSafeInteger(acc.amount),'SALES_OVERFLOW')
    if(acc.lastDate!==date)acc.activeDays++
    acc.lastDate=date
    acc.lines++
    if(code&&!acc.stores.has(code)){
      assert(++pairs<=150000,'SALES_GROUP_LIMIT')
      acc.stores.add(code)
    }
  }
  for(const [date,entry] of entries){
    const weekday='일월화수목금토'[new Date(date).getUTCDay()]
    const key=(row,d)=>d==='weekday'?weekday:String(row[d]??'').trim()||'미분류'
    let sum=0
    const p=date<q.start?1:0
    for(const row of await store.read(entry,date)){
      if(q.center!=null&&row.center!==q.center)continue
      if(filters.some(([d,list])=>list.size&&!list.has(key(row,d))))continue
      sum+=row.amount
      assert(Number.isSafeInteger(sum),'SALES_OVERFLOW')
      const k=key(row,q.dimension),code=String(row.code??'').trim()
      if(!group.has(k)){
        assert(group.size<20000,'SALES_GROUP_LIMIT')
        group.set(k,{key:k,label:k,acc:[blank(),blank()]})
      }
      const item=group.get(k)
      if(q.dimension==='code'&&row.name)item.label=String(row.name)
      add(item.acc[p],row,date,code)
      add(total[p],row,date,code)
    }
    daily.set(date,sum)
    await new Promise(resolve=>setImmediate(resolve))
  }
  const missing=dates.filter(d=>!daily.has(d)),previousMissing=prior.filter(d=>!daily.has(d))
  const complete=missing.length===0,comparable=complete&&prior.length>0&&!previousMissing.length
  const available=[missing.length<dates.length,previousMissing.length<prior.length]
  function summary(v,p){
    const stores=available[p]?v.stores.size:null
    return {amount:available[p]?v.amount:null,stores,avgStore:stores?v.amount/stores:null,
      lines:v.lines,lastDate:v.lastDate,activeDays:v.activeDays,orders:null,deliveries:null,avgOrder:null,avgDelivery:null}
  }
  const changes=(a,b)=>{
    const delta=comparable?a-b:null
    assert(delta===null||Number.isSafeInteger(delta),'SALES_OVERFLOW')
    return {delta,rate:comparable&&b>0?delta/b*100:null}
  }
  const current=summary(total[0],0),previous=summary(total[1],1)
  const ordered=[...group.values()].sort((a,b)=>b.acc[0].amount-a.acc[0].amount||a.key.localeCompare(b.key))
  for(const p of [0,1]){
    const sum=ordered.reduce((n,r)=>n+BigInt(r.acc[p].amount),0n)
    assert(sum===BigInt(total[p].amount),'SALES_TOTAL_MISMATCH')
  }
  const page=ordered.slice(q.offset,q.offset+q.size).map(({key,label,acc})=>{
    const a=summary(acc[0],0),b=summary(acc[1],1)
    return {key,label,...a,lastDate:a.lastDate||b.lastDate,previous:b.amount,previousStores:b.stores,previousLines:b.lines,
      previousOrders:null,previousDeliveries:null,...changes(a.amount,b.amount),
      share:current.amount>0?a.amount*100/current.amount:null,previousShare:previous.amount>0?b.amount*100/previous.amount:null}
  })
  return JSON.stringify({mode:'stream-amount',current,previous,complete,comparable,missing,previousMissing,
    ...changes(current.amount,previous.amount),total:ordered.length,entries:page,
    days:dates.map(date=>({date,amount:daily.get(date)??null}))})
}

const allowed=['summary','detail','all','assigned','excel','pdf','insights','settings']
export function scope(identity,q) {
  assert(identity?.active===true&&safe(identity.staffId)&&safe(identity.sessionId)&&
    Number.isFinite(identity.expiresAt)&&identity.expiresAt>Date.now()&&Array.isArray(identity.grants),'SALES_DENIED')
  const has=p=>identity.grants.includes('sales.'+p)
  assert(has('summary')&&allowed.includes(q.action)&&!['all','assigned'].includes(q.action)&&has(q.action),'SALES_DENIED')
  const all=has('all')&&q.center==null
  assert(all || (safe(q.center)&&(has('all')||(has('assigned')&&Array.isArray(identity.centers)&&identity.centers.includes(q.center)))),'SALES_DENIED')
  const dimension=q.dimension??'brand'
  assert(dimensions.includes(dimension),'SALES_INVALID')
  const detail=dimension==='code'||q.action==='detail'||q.action==='insights'
  assert(!detail||has('detail'),'SALES_DENIED')
  return hash(JSON.stringify([identity.staffId,identity.sessionId,all,q.center,q.action,dimension]))
}

// verify must check active session, expiry and revocation against the authoritative store.
// It is deliberately called for each caller, including cache hits, immediately before delivery.
export function createSalesAccess({store,verify,maxBytes=2*1024*1024,concurrency=2,maxInput=24*1024*1024}) {
  assert(typeof verify==='function'&&Number.isSafeInteger(concurrency)&&concurrency>0&&concurrency<=4&&
    Number.isSafeInteger(maxBytes)&&maxBytes>=0&&maxBytes<=8*1024*1024&&
    Number.isSafeInteger(maxInput)&&maxInput>0&&maxInput<=48*1024*1024)
  const cache=new Map(),pending=new Map()
  let size=0,active=0
  const waiting=[]
  async function schedule(work,recheck){
    if(active>=concurrency){
      assert(waiting.length<20,'SALES_BUSY')
      await new Promise((resolve,reject)=>{
        const slot=()=>{clearTimeout(timer);resolve()}
        const timer=setTimeout(()=>{
          const index=waiting.indexOf(slot)
          if(index>=0)waiting.splice(index,1)
          reject(Error('SALES_BUSY'))
        },90000)
        waiting.push(slot)
      })
    } else {
      active++
      recheck=null
    }
    try{
      if(recheck)await recheck()
      return await work()
    } finally {
      if(waiting.length)waiting.shift()()
      else active--
    }
  }
  function save(key,body) {
    const bytes=Buffer.byteLength(body)
    if(bytes>maxBytes)return
    while(size+bytes>maxBytes||cache.size>=32){
      const first=cache.keys().next().value
      size-=cache.get(first).bytes
      cache.delete(first)
    }
    cache.set(key,{body,bytes})
    size+=bytes
  }
  async function calculate(entries,q) {
    assert(entries.every(([,v])=>v.size<=maxInput),'SALES_INPUT_LIMIT')
    const bytes=entries.reduce((n,[,v])=>n+v.size,0)
    const count=entries.reduce((n,[,v])=>n+v.count,0)
    if(q.action!=='insights'&&(bytes>maxInput||count>100000))
      return streamSummary(entries,q,store)
    assert(bytes<=maxInput,'SALES_INPUT_LIMIT')
    assert(count<=100000,'SALES_ROW_LIMIT')
    const rows=[]
    for(const [date,entry] of entries) {
      for(const row of await store.read(entry,date)){
        if(q.center==null||row.center===q.center)rows.push(row)
      }
      assert(rows.length<=100000,'SALES_ROW_LIMIT')
    }
    const report=analyze(rows,{...q,coveredDates:entries.map(([d])=>d)})
    const {current,previous,delta,rate,complete,comparable,missing,previousMissing}=report
    const group=report.groups[q.dimension]
    const payload={current,previous,delta,rate,complete,comparable,missing,previousMissing,
      entries:group.slice(q.offset,q.offset+q.size),total:group.length,days:report.days}
    if(q.action==='insights')Object.assign(payload,{feedback:report.feedback,
      questions:report.questions.map(({keys,...rest})=>({...rest,count:keys.length,keys:keys.slice(q.offset,q.offset+q.size)}))})
    return JSON.stringify(payload)
  }
  async function query(session,input) {
    const q={action:'summary',dimension:'brand',offset:0,size:50,...structuredClone(input)}
    const actor=scope(await verify(session),q)
    assert(Object.keys(q).every(k=>['action','dimension','offset','size','start','end','prevStart','prevEnd','center','filters'].includes(k)))
    assert(Number.isInteger(q.offset)&&q.offset>=0&&Number.isInteger(q.size)&&q.size>0&&q.size<=200)
    assert(iso(q.start)&&iso(q.end)&&q.start<=q.end&&((q.prevStart==null&&q.prevEnd==null)||
      (iso(q.prevStart)&&iso(q.prevEnd)&&q.prevStart<=q.prevEnd&&q.prevEnd<q.start)))
    assert(Date.parse(q.end)-Date.parse(q.prevStart??q.start)<=731*86400000)
    assert(!q.filters||Object.keys(q.filters).every(d=>dimensions.includes(d)&&d!=='center'&&(d!=='code'||q.dimension==='code')),'SALES_FILTER')
    if(q.action==='settings')return {allowed:scope(await verify(session),q)===actor}
    const {days}=await store.index()
    const select=manifest=>Object.entries(manifest).filter(([d])=>(d>=q.start&&d<=q.end)||
      (q.prevStart&&d>=q.prevStart&&d<=q.prevEnd)).sort(([a],[b])=>a.localeCompare(b))
    const entries=select(days)
    const version=hash(JSON.stringify(entries))
    const key=hash(JSON.stringify([actor,q,version]))
    let body=cache.get(key)?.body
    if(!body){
      if(!pending.has(key)){
        const recheck=async()=>assert(scope(await verify(session),q)===actor,'SALES_DENIED')
        pending.set(key,schedule(()=>calculate(entries,q),recheck).then(value=>{save(key,value);return value}).finally(()=>pending.delete(key)))
      }
      body=await pending.get(key)
    }
    const latest=await store.index()
    assert(hash(JSON.stringify(select(latest.days)))===version,'SALES_REVISION_CHANGED')
    assert(scope(await verify(session),q)===actor,'SALES_DENIED')
    return {...JSON.parse(body),version}
  }
  return {query}
}

// An approved, precomputed ranking may be consumed offline. No network transport or free text.
export function approvedFeedback(report,precomputed) {
  try {
    const facts=aiFacts(report)
    assert(precomputed?.digest===hash(JSON.stringify(facts)))
    return {mode:'ranked',feedback:validateSelection(report,precomputed.selection)}
  } catch {
    return {mode:'rules',feedback:report.feedback}
  }
}
