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

const allowed=['summary','detail','all','assigned','excel','pdf','insights','settings']
function scope(identity,q) {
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
  let size=0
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
    assert(entries.reduce((n,[,v])=>n+v.size,0)<=maxInput,'SALES_INPUT_LIMIT')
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
        assert(pending.size<concurrency,'SALES_BUSY')
        pending.set(key,calculate(entries,q).then(value=>{save(key,value);return value}).finally(()=>pending.delete(key)))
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
