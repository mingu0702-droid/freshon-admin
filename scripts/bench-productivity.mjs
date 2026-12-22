// Offline synthetic workload. Run: node scripts/bench-productivity.mjs
// Never imports or queries employee records, production stores or model APIs.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, constants, gunzipSync, gzipSync } from 'node:zlib'
import { strict as assert } from 'node:assert'

const MiB = 1024 ** 2
const tick = () => new Promise(resolve => setImmediate(resolve))
const now = () => performance.now()
const encode = value => Buffer.from(JSON.stringify(value))
const br = raw => brotliCompressSync(raw,{params:{[constants.BROTLI_PARAM_QUALITY]:4}})
const percentile = (values,p) => [...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]
const stamp = i => new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10)
let seed=2157
function draw(n){
  seed=(Math.imul(1664525,seed)+1013904223)>>>0
  return seed % n
}

function routes(i){
  return Array.from({length:113},(_,v)=>({
    date:stamp(i),center:'011',vehicle:String(101+v),stops:5+draw(28),
    amount:0
  }))
}

async function measure(role,days){
  const collecting=role==='collect'
  const bodies=[]
  const inputs=collecting?Array.from({length:30000},()=>({route:draw(113),value:30+draw(41000)})):null
  if(!collecting)for(let i=0;i<days;i++){
    const rows=routes(i)
    for(const row of rows)row.amount=100000+draw(11500000)
    bodies.push(gzipSync(encode(rows)))
  }
  // Baseline includes the synthetic inputs or compressed day blobs, not the analytic module.
  global.gc()
  const base=process.memoryUsage()
  const peakBefore=process.resourceUsage().maxRSS
  let heap=base.heapUsed
  function sample(){
    const current=process.memoryUsage()
    heap=Math.max(heap,current.heapUsed)
    assert(current.rss < 512*MiB,'RSS_GUARD')
  }
  if(role==='map'){
    await import('../public/opsmap/phase2b-ui-helpers.js')
    const {normalizeSearchText,rankSearchRow}=globalThis.Phase2bUi
    const source=encode(Array.from({length:8500},(_,i)=>({customerCode:'X'+(10000+i),customerName:'Sample '+i})))
    const initialize=()=>JSON.parse(source).map(row=>({code:normalizeSearchText(row.customerCode),
      name:normalizeSearchText(row.customerName).replace(/\s/g,''),addresses:[]}))
    const search=index=>{
      const score=rankSearchRow('Sample 4890')
      assert.equal(index.filter(x=>score(null,x)===1).length,1)
    }
    // Two controls followed by two imported iterations in each process.
    const blocks=[]
    for(let stage=0;stage<4;stage++){
      if(stage===2)await import('../public/opsmap/sales/productivity.mjs')
      const init=[],lookup=[]
      for(let i=0;i<30;i++){
        const t=now(),index=initialize(),u=now()
        search(index)
        init.push(u-t);lookup.push(now()-u)
      }
      blocks.push({init:percentile(init,.5),lookup:percentile(lookup,.5)})
    }
    return {role,blocks}
  }
  const start=now()
  const {productivity}=await import('../public/opsmap/sales/productivity.mjs')
  const load=now()-start
  assert.equal(typeof productivity,'function')
  function collect(i){
    const set=routes(i)
    for(const item of inputs)set[item.route].amount+=item.value
    const summary=productivity(set)
    assert.equal(summary.routes,set.length)
    const raw=encode(set)
    const gz=gzipSync(raw)
    sample()
    return {raw,gz}
  }
  function query(){
    const rows=[]
    for(const body of bodies)rows.push(...JSON.parse(gunzipSync(body)))
    assert.equal(rows.length,113*days)
    sample()
    const summary=productivity(rows)
    assert.equal(summary.routes,rows.length)
    const raw=encode(summary)
    const gz=gzipSync(raw)
    sample()
    return {raw,gz}
  }
  const result={role,days,load}
  if(collecting){
    const times=[]
    let raw=0,compressed=0,brotli=0
    for(let i=0;i<30;i++){
      const t=now()
      const x=collect(i)
      times.push(now()-t)
      raw+=x.raw.length
      compressed+=x.gz.length
      brotli+=br(x.raw).length
      await tick()
    }
    Object.assign(result,{raw,compressed,brotli,first:times[0],median:percentile(times,.5),p95:percentile(times,.95),worst:Math.max(...times)})
  }else{
    const t=now(),x=query()
    result.first=now()-t
    Object.assign(result,{raw:x.raw.length,compressed:x.gz.length,brotli:br(x.raw).length,
      daysBytes:bodies.reduce((s,d)=>s+d.length,0)})
    const batches=[]
    for(const users of [1,5,10,20]){
      for(const cache of [role==="reuse"]){
        const times=[]
        let cpu=0
        for(let i=0;i<10;i++){
          const c=process.cpuUsage()
          const t=now()
          await Promise.all(Array.from({length:users},async()=>{
            await tick()
            const v=cache?Buffer.from(x.gz):query().gz
            assert(v.equals(x.gz))
            times.push(now()-t)
          }))
          const elapsed=process.cpuUsage(c)
          cpu+=(elapsed.user+elapsed.system)/1000
        }
        batches.push({users,cache,n:times.length,cpuPerBatch:cpu/10,median:percentile(times,.5),p95:percentile(times,.95),worst:Math.max(...times)})
      }
    }
    result.batches=batches
  }
  global.gc()
  const after=process.memoryUsage()
  const high=process.resourceUsage().maxRSS/1024
  return {...result,baseRSS:base.rss/MiB,beforePeak:peakBefore/1024,peak:high,
    rssDelta:high-base.rss/MiB,heapDelta:(heap-base.heapUsed)/MiB,afterRSS:after.rss/MiB,
    retainedHeap:(after.heapUsed-base.heapUsed)/MiB,inputs:inputs?.length||bodies.length}
}

if(process.argv[2]==='worker'){
  const data=await measure(process.argv[3],Number(process.argv[4]))
  process.stdout.write(JSON.stringify(data,(_,v)=>Number.isFinite(v)?+v.toFixed(4):v))
}else{
  for(const [role,days] of [['collect',30],['read',7],['read',30],['map',0],['reuse',7],['reuse',30]]){
    const task=spawnSync(process.execPath,['--max-old-space-size=352','--expose-gc',fileURLToPath(import.meta.url),'worker',role,String(days)],{encoding:'utf8'})
    if(task.status!==0)throw Error('BENCH_FAILED_'+role)
    console.log(task.stdout)
  }
}
