// Offline synthetic workload. No source access, network, account or production writes.
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {writeFileSync} from 'node:fs'
import {gzipSync,gunzipSync} from 'node:zlib'
import {performance} from 'node:perf_hooks'
import {strict as assert} from 'node:assert'
import {createSalesAccess,createSalesStore} from '../src/salesAccess.mjs'

const M=1048576
const fmt=x=>x.toFixed(2)
const start=Date.UTC(2025,0,1)
const day=i=>new Date(start+i*86400000).toISOString().slice(0,10)
const now=()=>performance.now()
const cpu=baseline=>{const p=process.cpuUsage(baseline);return (p.user+p.system)/1000}
const wait=()=>new Promise(resolve=>setImmediate(resolve))
const users=[1,3,5,10,20]

async function run(days){
  const state={revision:0,days:{},blobs:new Map()}
  const store=createSalesStore({source:'synthetic',storage:{
    index:async()=>({revision:state.revision,days:state.days}),
    blob:async h=>state.blobs.get(h),put:async(h,v)=>state.blobs.set(h,v),
    compareAndSwap:async(r,d)=>{assert.equal(r,state.revision++);state.days=d;return true}
  }})
  let seed=1747, raw=0, packed=0, total=0, peakHeap=0, streamPeak=0
  const sample=()=>{
    const {heapUsed,rss}=process.memoryUsage()
    peakHeap=Math.max(peakHeap,heapUsed)
    streamPeak=Math.max(streamPeak,rss)
    assert(rss<512*M,'RSS_GUARD')
  }
  const compact=[]
  const t=now(), c=process.cpuUsage()
  for(let i=0;i<days;i++){
    const date=day(i)
    let sum=0
    const pairs=[]
    const rows=Array.from({length:1900},(_,j)=>{
      const idx=(i*997+j*7)%5500
      seed=(Math.imul(seed,1664525)+1013904223)>>>0
      const amount=10000+seed%700000
      sum+=amount
      pairs.push([idx,amount])
      return {date,id:'L'+j,code:'T'+idx,amount,center:'C'+(idx%3),brand:'B'+(idx%70),channel:'S'+(idx%5)}
    })
    const data=Buffer.from(JSON.stringify(pairs))
    raw+=data.length
    const gz=gzipSync(data)
    packed+=gz.length
    compact.push(gz)
    total+=sum
    await store.publish({date,observed:i+1,version:'v'+i,count:rows.length,complete:true,total:sum,rows})
    sample()
  }
  const ingest=now()-t,ingestCpu=cpu(c)
  const fullPacked=[...state.blobs.values()].reduce((s,b)=>s+b.length,0)
  const fullRaw=Object.values(state.days).reduce((s,e)=>s+e.size,0)
  global.gc()
  const startHeap=process.memoryUsage().heapUsed
  const identity=i=>({active:true,staffId:'S'+i,sessionId:'session'+i,expiresAt:Date.now()+60000,grants:['sales.summary','sales.all']})
  const q={start:day(0),end:day(days-1)}
  const create=()=>createSalesAccess({store,verify:async u=>u})
  const gate=create()
  const a=now()
  let full='OK',repeat=null,accessCpu=process.cpuUsage()
  try{
    const result=await gate.query(identity(0),q)
    assert.equal(result.current.amount,total)
  }catch(e){
    if(!['SALES_ROW_LIMIT','SALES_INPUT_LIMIT'].includes(e.message))throw e
    full=e.message
  }
  const first=now()-a
  accessCpu=cpu(accessCpu)
  if(full==='OK'){
    const b=now()
    for(let i=0;i<10;i++)await gate.query(identity(0),q)
    repeat=(now()-b)/10
  }
  const accessRss=process.resourceUsage().maxRSS/1024
  const accessLoad=[]
  for(const n of users){
    if(full!=='OK')break
    const service=create()
    const before=now()
    const results=await Promise.allSettled(Array.from({length:n},(_,i)=>service.query(identity(i),q)))
    for(const r of results)if(r.status==='fulfilled')assert.equal(r.value.current.amount,total)
    const rejected=results.filter(r=>r.status==='rejected')
    assert(rejected.every(r=>r.reason.message==='SALES_BUSY'))
    accessLoad.push({n,busy:rejected.length,elapsed:now()-before})
  }
  global.gc()
  streamPeak=0
  peakHeap=0
  const tests=[]
  // Only a store/amount roll-up, not authorisation, multi-dimensional analytics or UI.
  for(const n of users){
    let cache=null, pending=null, calculations=0, response=0
    const calculate=async()=>{
      calculations++
      const amounts=new Float64Array(5500)
      let sum=0
      for(const data of compact){
        for(const [id,v] of JSON.parse(gunzipSync(data))){
          amounts[id]+=v
          sum+=v
        }
        sample()
        await wait()
      }
      assert.equal(sum,total)
      const page=Array.from(amounts.entries()).filter(([,v])=>v).sort((a,b)=>b[1]-a[1]).slice(0,50)
      cache=JSON.stringify({sum,page})
      response=gzipSync(cache).length
      return cache
    }
    const query=async()=>JSON.parse(cache??await (pending??=calculate()))
    const batch=async()=>Promise.all(Array.from({length:n},query))
    const baseline=process.cpuUsage(),begin=now()
    await batch()
    const cold=now()-begin, work=cpu(baseline)
    const warm=[]
    for(let i=0;i<10;i++){
      const before=now()
      await batch()
      warm.push(now()-before)
    }
    assert.equal(calculations,1)
    tests.push({n,cold,work,warm:warm.sort((x,y)=>x-y)[5],response})
  }
  global.gc()
  return {days,raw,packed,fullPacked,fullRaw,ingest,ingestCpu,full,first,repeat,accessCpu,accessRss,accessLoad,tests,
    startHeap,peakHeap,streamPeak,after:process.memoryUsage().heapUsed,peak:process.resourceUsage().maxRSS/1024}
}
if(process.argv[2]==='--run'){
  process.stdout.write(JSON.stringify(await run(Number(process.argv[3]))))
}else{
  const results=[]
  for(const d of [7,30,90,180,365].filter(d=>!process.argv.includes("--short")||d<=90)){
    const child=spawnSync(process.execPath,['--expose-gc','--max-old-space-size=352',fileURLToPath(import.meta.url),'--run',d],{encoding:'utf8'})
    if(child.status!==0)throw Error('BENCHMARK_FAILED_'+d)
    results.push(JSON.parse(child.stdout))
  }
  const lines=['','## 장기 순차 조회 및 대기열 적용 후 재시험','',
    '실적과 분리한 합성자료. 하루 1,900개소 각 1행, 전체 5,500개소 순환, 날짜별 결정적 난수 금액. 기간별 별도 Node '+process.version+' 프로세스에서 실행했다. 노드 구세대 힙 352MiB, 처리 중 RSS 512MiB 중단 검사. 실제 Render 컨테이너의 강제 한도나 기존 서비스와의 동거 상태를 재현한 결과는 아니다. 시간은 ms, 용량은 MiB, CPU는 프로세스 사용자·커널 합산 시간이다.','',
    '## 실제 격리 저장·조회 모듈','',
    '7·30일은 기존 차원별 분석, 90일 이상은 요청 차원만 하루 단위로 순차 합산한다. 장기 조회에서 주문·배송 횟수는 미산출하며 상세 분석 문장은 기존 제한을 유지한다. 일별 정규 행을 압축하고 메모리 저장소의 판본·해시를 확인한다. 준비시간에는 합성자료 생성과 경량 표본 생성이 함께 포함된다. 조회는 전체 센터 브랜드 요약이다. 거절 시간은 성능으로 표시하지 않는다.','',
    '|일|행|압축 전|압축 후|준비|준비 CPU|최초|최초 CPU|재조회 10회 평균|최대 RSS 전체|',
    '|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
  for(const r of results)lines.push('|'+[r.days,r.days*1900,fmt(r.fullRaw/M),fmt(r.fullPacked/M),fmt(r.ingest),fmt(r.ingestCpu),r.full==='OK'?fmt(r.first):r.full,r.full==='OK'?fmt(r.accessCpu):'—',r.repeat==null?'—':fmt(r.repeat),fmt(r.peak)].join('|')+'|')
  lines.push('','24MiB·10만 행 한도 초과 시 장기 금액 조회는 일별로 전환한다. 권한이 다른 직원 간 결과 캐시 공유는 허용하지 않는다. 다른 세션 동시 계산 상한은 2건이고 최대 20건을 90초 이내 대기시킨다.','',
    '|일|독립 세션 수|성공|혼잡 거절|일괄 경과|','|---:|---:|---:|---:|---:|')
  for(const r of results)for(const a of r.accessLoad)lines.push('|'+[r.days,a.n,a.n-a.busy,a.busy,fmt(a.elapsed)].join('|')+'|')
  lines.push('','## 경량 실험 전용 경로','',
    '일자별 합성 점포번호와 금액을 압축해 하루씩 해제한다. 총액 검산 후 상위 50개 점포만 응답한다. 동일 판본·동일 권한·동일 요청이 진행 중이면 하나의 계산을 공유하고 이후에는 저장한 요약을 재사용한다. 장기 전 차원 분석이나 서로 다른 직원 간 응답 공유를 구현한 수치가 아니다. 실제 서버, 지도 표시, 인증, 네트워크 비용은 제외한다.','',
    '|일|압축 전|압축 후|경량 RSS 표본 최고|힙 최고|실험 종료 GC 후 힙|','|---:|---:|---:|---:|---:|---:|')
  for(const r of results)lines.push('|'+[r.days,...[r.raw,r.packed,r.streamPeak,r.peakHeap,r.after].map(v=>fmt(v/M))].join('|')+'|')
  lines.push('','|일|동시 요청|첫 묶음|CPU|재조회 10묶음 중앙 부근|건당 gzip 바이트|','|---:|---:|---:|---:|---:|---:|')
  for(const r of results)for(const a of r.tests)lines.push('|'+[r.days,a.n,fmt(a.cold),fmt(a.work),a.warm.toFixed(3),a.response].join('|')+'|')
  lines.push('','각 묶음 최초 실행 1회, 반복 10회 중 오름차순 6번째. 전체 최대 RSS는 준비·조회·경량 시험을 포함한다. 경량 RSS는 같은 프로세스에서 기존 압축본도 함께 들고 측정했다. 월간 전송량은 건당 바이트에 실제 열람 횟수를 곱해야 하며 정적 자산·인증·서버 간 전송은 별도다. CPU 사용률, 운영 월 청구액과 Render 동시 동작 여유는 이 표로 확정할 수 없다.')
  if(process.argv[2])writeFileSync(process.argv[2],lines.join('\n')+'\n',{flag:'wx'})
  else console.log(lines.join('\n'))
}
