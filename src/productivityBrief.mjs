// Offline, server-side period close. Never run the generator from a reader request.
import { createHash } from 'node:crypto'

const dimensions = {
  region:'권역', brand:'브랜드', center:'센터', vehicleType:'차량 유형', channel:'판매 유형', weekday:'요일'
}
const names = {
  vehicles:'투입 수', stops:'배정 착수', assignedAmount:'배정 배송금액', sales:'총 배송금액', stores:'거래처 수',
  smallStops:'소액 착수', largeDeliveries:'고액 거래처 배송금액', perVehicle:'차량당 착수',
  amountPerVehicle:'차량당 배송금액', perStop:'착지당 배송금액'
}
const requireValid = condition => { if (!condition) throw Error('BRIEF_INVALID') }
const hash = object => createHash('sha256').update(JSON.stringify(object)).digest('hex')
const ratio = (a,b) => a != null && b > 0 ? a / b : null
const format = value => value.toLocaleString('ko-KR',{maximumFractionDigits:2})

function measures(input) {
  const values = {}
  for(const key of ['vehicles','stops','assignedAmount','sales','stores','smallStops','largeDeliveries']){
    const n = input?.[key] ?? null
    requireValid(n === null || (Number.isSafeInteger(n) && (key === 'sales' || n >= 0)))
    values[key] = n
  }
  const {vehicles,stops,assignedAmount,smallStops} = values
  requireValid(vehicles !== 0 || (!stops && !assignedAmount))
  requireValid(stops === null || smallStops === null || smallStops <= stops)
  requireValid(stops !== 0 || !assignedAmount)
  return {...values,perVehicle:ratio(stops,vehicles),amountPerVehicle:ratio(assignedAmount,vehicles),perStop:ratio(assignedAmount,stops)}
}

// Inputs are scoped period totals, not averages of the daily ratios.
// Supply smallStops / largeDeliveries only when the same validated cohorts apply to both periods.
export function analyzeProductivity({current,previous,comparable,groups=[]}){
  const facts = []
  function add(dimension,key,a,b){
    const now = measures(a), before = measures(comparable === true ? b : null)
    const metrics = {}
    for(const name of Object.keys(now)){
      const current = now[name], previous = before[name]
      const delta = current == null || previous == null ? null : current-previous
      metrics[name] = {current,previous,delta,rate:delta == null || !(previous > 0) ? null : delta/previous*100}
    }
    const note = (code,keys,text,check) => {
      const evidence = Object.fromEntries(keys.map(k=>[k,metrics[k]]))
      const details = keys.map(k=>{
        const {current,previous}=metrics[k]
        const unit = ['assignedAmount','sales','amountPerVehicle','perStop','largeDeliveries'].includes(k) ? '원'
          : ['stops','smallStops','perVehicle'].includes(k) ? '착' : k==='stores' ? '곳' : '대'
        const value = n=>n==null?'미확인':format(n)+unit
        return names[k]+' '+(previous==null?'':value(previous)+' → ')+value(current)
      })
      const prefix = dimension==='overall' ? '' : dimensions[dimension]+' '+key+'에서 '
      facts.push({id:facts.length,code,dimension,key,text:prefix+text+' '+details.join(', ')+'.',check,metrics:evidence})
    }
    const {stops,vehicles,sales,amountPerVehicle,perVehicle,perStop,stores,smallStops,largeDeliveries}=metrics
    if(stops.delta && amountPerVehicle.delta){
      const up = stops.delta>0, gain = amountPerVehicle.delta>0
      const [code,text,check] = up
        ? gain ? ['UP_UP','착수와 차량당 배송금액이 함께 늘었습니다.','증가분이 특정 요일이나 차량에 집중됐는지 확인하세요.']
          : ['UP_DOWN','착수는 늘고 차량당 배송금액은 줄었습니다.','소액 착수와 차량 투입 변화를 함께 확인하세요.']
        : gain ? ['DOWN_UP','착수는 줄고 차량당 배송금액은 늘었습니다.','고액 배송 집중도와 배정 차량 수를 대조하세요.']
          : ['DOWN_DOWN','착수와 차량당 배송금액이 모두 줄었습니다.','거래처별 배송 주기와 배정 누락 여부를 살펴보세요.']
      note(code,['stops','amountPerVehicle'],text,check)
    }
    if(perVehicle.delta!=null || perStop.delta!=null)
      note('LOAD',['perVehicle','perStop'],'차량당 착수와 착지당 배송금액을 비교했습니다.','동일 회전 기준으로 운행시간과 거리를 따로 확인하세요.')
    if(sales.rate>0 && vehicles.rate>sales.rate)
      note('FLEET_FASTER',['sales','vehicles'],'투입 수 증가율이 총 배송금액 증가율보다 높습니다.','증차한 요일과 노선의 배송 규모를 확인하세요.')
    if(sales.delta<0 && (amountPerVehicle.delta>0 || perVehicle.delta>0))
      note('SALES_DOWN',['sales',amountPerVehicle.delta>0?'amountPerVehicle':'perVehicle'],'총 배송금액 감소와 차량당 지표 상승이 함께 나타납니다.','투입 감소와 배정 비중 변화를 나눠 보세요.')
    if(stores.delta!=null && stops.delta!=null)
      note('CUSTOMERS',['stores','stops'],'거래처 수와 착수를 구분해 비교했습니다.','복수 배송과 합배송 구성을 확인하세요.')
    if(smallStops.delta>0 && perVehicle.delta>0)
      note('SMALL',['smallStops','perVehicle'],'소액 착수와 차량당 착수가 모두 늘었습니다.','같은 차량에서 함께 증가했는지 대조하세요.')
    if(largeDeliveries.delta<0)
      note('LARGE',['largeDeliveries'],'고액 거래처의 배송금액이 줄었습니다.','기존 고액 거래처의 배송일과 배송 수량을 확인하세요.')
    if(sales.delta!=null)
      note('SALES',['sales'],sales.delta>0?'총 배송금액이 증가했습니다.':sales.delta<0?'총 배송금액이 감소했습니다.':'총 배송금액은 동일합니다.','거래처별 기여액과 배송 내역을 확인하세요.')
    if(amountPerVehicle.delta==null || stops.delta==null || !stops.delta || !amountPerVehicle.delta)
      note('BASIS',['vehicles','stops','assignedAmount','perVehicle','amountPerVehicle'],
        amountPerVehicle.delta==null || stops.delta==null ? '두 지표의 동시 증감 판정을 보류합니다.' : '비교 지표 중 변동이 없는 항목이 있습니다.',
        '원천 수집 범위와 실차 식별, 미배정 금액을 확인하세요.')
  }
  add('overall','',current,previous)
  for(const g of groups){
    requireValid(Object.hasOwn(dimensions,g.dimension) && typeof g.key==='string' && g.key.trim().length>0)
    add(g.dimension,g.key,g.current,g.previous)
  }
  return facts
}

// The model composes a plan from grounded clauses. Amounts, group labels and Korean
// statements always render locally. Free prose, extra fields and unknown references fail closed.
function compose(plan,facts,digest){
  requireValid(plan && Object.keys(plan).sort().join() === 'digest,sections' && plan.digest===digest)
  requireValid(Array.isArray(plan.sections) && plan.sections.length>0 && plan.sections.length<=12)
  const seen = new Set()
  const sections = plan.sections.map(s=>{
    requireValid(s && Object.keys(s).sort().join()==='focus,ids' && Array.isArray(s.ids) &&
      s.ids.length>0 && s.ids.length<=4 && s.ids.includes(s.focus))
    const sentences = s.ids.map(id=>{
      requireValid(Number.isInteger(id) && facts[id] && !seen.has(id))
      seen.add(id)
      return facts[id].text
    })
    return {ids:s.ids,paragraph:sentences.join(' '),check:facts[s.focus].check}
  })
  requireValid(facts.every(f=>f.dimension!=='overall'||seen.has(f.id)))
  return sections
}

// store must implement read(key) and compareAndSet(key,expectedVersion,next).
// One coordinator per server. For multiple processes, serialize jobs at the approved scheduler.
export function createBriefService({generate,approved=false,store=new Map()}={}){
  const running = new Map()
  const read = key=>store instanceof Map ? store.get(key) : store.read(key)
  const save = async(key,expected,next)=>{
    if(!(store instanceof Map))return store.compareAndSet(key,expected,next)
    if(store.get(key)?.version!==expected)return false
    store.set(key,structuredClone(next))
    return true
  }
  const keyFor = ({kind,start,end,scope})=>{
    requireValid(['week','month'].includes(kind) && [start,end,scope].every(s=>typeof s==='string'&&s.trim()))
    return hash([kind,start,end,scope])
  }
  async function prepare(input){
    const key=keyFor(input)
    requireValid(input.closed===true && input.verified===true && typeof input.revision==='string' && input.revision.trim())
    const facts=analyzeProductivity(input)
    const {kind,revision}=input
    const version=hash([key,revision,facts,'delivery-v2'])
    if(approved!==true || typeof generate!=='function')return {mode:'rules',version,facts}
    const prior=await read(key)
    if(prior?.version===version)return structuredClone(prior)
    const pending=running.get(key)
    if(pending){
      if(pending.version!==version)throw Error('BRIEF_BUSY')
      try{return structuredClone(await pending.job)}catch{throw Error('BRIEF_NOT_PUBLISHED')}
    }
    const job=Promise.resolve().then(async()=>{
      const payload={kind,digest:version,facts:facts.map(({id,code,dimension,metrics})=>({id,code,dimension,metrics:structuredClone(metrics)}))}
      const result=await generate(payload)
      const sections=compose(result,facts,version)
      const report={mode:'model-plan',version,revision,sections,facts}
      if(!await save(key,prior?.version,report))throw Error('BRIEF_CONFLICT')
      return report
    })
    running.set(key,{version,job})
    try{return structuredClone(await job)}
    catch{throw Error('BRIEF_NOT_PUBLISHED')}
    finally{running.delete(key)}
  }
  return {prepare,read:async period=>structuredClone(await read(keyFor(period))??null)}
}
