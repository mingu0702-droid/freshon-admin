import {createHash} from 'node:crypto';
import {freshonWmsVehicle} from './stageFreshonWmsDispatch.js';
import {isStageWmsDay} from './stageWmsExportIndex.js';

const origin='https://mis.freshon.co.kr';
const sourceUrl=origin+'/bo/wm/dispatch/baecha_list';
const centers=new Map([['osan','011'],['yeongnam','012'],['honam','013']]);
const pageSize=3000;
const responseLimit=8*1024*1024;
const customerCodePattern=/^[A-Z]\d{1,20}$/;
const sha256=value=>createHash('sha256').update(value).digest('hex');
const fail=reason=>{
  const code='FRESHON_NIGHT_DISPATCH_'+reason;
  throw Object.assign(Error(code),{code});
};
const text=value=>typeof value==='string'?value.trim():Number.isSafeInteger(value)?String(value):'';

function integer(value) {
  const raw=text(value);
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(raw)) fail('COUNT');
  const numeric=Number(raw.replaceAll(',',''));
  if (!Number.isSafeInteger(numeric)) fail('COUNT');
  return numeric;
}

function vehicle(value) {
  try { return freshonWmsVehicle(value); }
  catch { fail('DETAIL'); }
}

function readPage(payload,{dates,center}) {
  if (!Array.isArray(payload?.data)||payload.data.length>=pageSize||
      [payload.status,payload.statusCode].some(status=>status!=null&&text(status)!=='200')) fail('PAGE');
  const allowedDates=new Set(dates.map(date=>date.replaceAll('-','')));
  const customers=new Map(), counts=new Map(), routes=new Set();
  let group, detail=0, declared;
  for (const row of payload.data) {
    if (!row||typeof row!=='object'||Array.isArray(row)||
        (row.isSum!==false&&row.isSum!=='false')||
        (row.logCd!=null&&row.logCd!==''&&![center,String(Number(center))].includes(text(row.logCd)))||
        (row.baecha!=null&&row.baecha!==''&&text(row.baecha)!=='2')) fail('SCOPE');
    const stamp=text(row.stockDate);
    const customerCode=text(row.estCd).toUpperCase();
    if (!stamp) {
      if (row.stockDate!=null&&row.stockDate!==''||row.estCd!=null&&row.estCd!==''||
          !group||integer(row.totalCnt)!==0||
          integer(row.maechul)!==group.amount||integer(row.baesongCnt)!==group.deliveries) fail('SUBTOTAL');
      const subtotalVehicle=text(row.confirmCarSeq);
      if (subtotalVehicle&&!['-','소계'].includes(subtotalVehicle)&&vehicle(subtotalVehicle)!==group.route) fail('SUBTOTAL');
      routes.add(group.route);
      group=undefined;
      continue;
    }
    if (!/^(?:\d{8}|\d{4}-\d\d-\d\d|\d{4}\.\d\d\.\d\d)$/.test(stamp)||
        !allowedDates.has(stamp.replace(/[-.]/g,''))) fail('SCOPE');
    const amount=integer(row.maechul), deliveries=integer(row.baesongCnt), total=integer(row.totalCnt);
    const route=vehicle(row.confirmCarSeq);
    if (!customerCodePattern.test(customerCode)||!Object.hasOwn(row,'confirmCarSeq')||deliveries<1||
        total<1||total>=pageSize||routes.has(route)||(group&&group.route!==route)) fail('DETAIL');
    declared??=total;
    if (total!==declared) fail('COUNT');
    group??={route,amount:0,deliveries:0};
    group.amount+=amount;
    group.deliveries+=deliveries;
    if (!Number.isSafeInteger(group.amount)||!Number.isSafeInteger(group.deliveries)) fail('COUNT');
    detail++;
    const day=stamp.replace(/[-.]/g,'');
    counts.set(day,(counts.get(day)||0)+1);
    if (!customers.has(customerCode)) customers.set(customerCode,new Set());
    customers.get(customerCode).add(route);
  }
  const declaredTotals=[payload.totalCnt,payload.totalCount,payload.totalElements,payload.recordsTotal];
  if (group||detail+routes.size!==payload.data.length||(detail>0&&declared!==detail)||
      declaredTotals.some(total=>total!=null&&integer(total)!==detail)) fail('COUNT');
  return {customers,counts,detail,success:[payload.status,payload.statusCode].some(v=>text(v)==='200')};
}

// 원천이 추가 페이지나 다른 검색 범위를 명시하면 매출 확정 후보에서 격리한다.
// 일부 응답에만 있는 부가 메타데이터 때문에 기존 지도 수집을 중단하지 않는다.
function salesScope(payload,start,end,center,detail){
  const same=(v,want)=>v==null||v===''||text(v).replace(/[-.]/g,'')===want.replaceAll('-','');
  const aligned=row=>same(row.calStartDate,start)&&same(row.calEndDate,end)&&
    (row.logCd==null||row.logCd===''||[center,String(Number(center))].includes(text(row.logCd)))&&
    (row.baecha==null||row.baecha===''||text(row.baecha)==='2')&&
    (row.shipGbn==null||row.shipGbn===''||text(row.shipGbn)==='1');
  return aligned(payload)&&payload.data.every(aligned)&&
    (payload.totalPages==null||text(payload.totalPages)==='1'||!detail&&text(payload.totalPages)==='0')&&
    [payload.page,payload.number,payload.offset].every(v=>v==null||text(v)==='0')&&
    ![true,'true',1,'1'].includes(payload.hasNext)&&![false,'false',0,'0'].includes(payload.last);
}

async function responseBody(response) {
  if ([401,403].includes(response.status)) {
    await response.body?.cancel();
    fail('AUTH');
  }
  if (response.status!==200||!response.body||
      !/^application\/(?:json|[a-z0-9.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type')||'')) {
    await response.body?.cancel();
    fail('RESPONSE');
  }
  if (Number(response.headers.get('content-length'))>responseLimit) {
    await response.body.cancel();
    fail('RESPONSE_SIZE');
  }
  const chunks=[];
  let size=0;
  const reader=response.body.getReader();
  try {
    for (;;) {
      const {value,done}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if (size>responseLimit) {
        await reader.cancel();
        fail('RESPONSE_SIZE');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes=Buffer.concat(chunks,size);
  try { return {payload:JSON.parse(bytes.toString('utf8')),digest:sha256(bytes)}; }
  catch { fail('RESPONSE'); }
}

function abortable(operation,signal) {
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(signal.reason);
    signal.addEventListener('abort',abort,{once:true});
    Promise.resolve().then(operation).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}

function neighborEvidence(neighbor,date,centerKey) {
  return neighbor&&neighbor.centerKey===centerKey&&isStageWmsDay(neighbor.date)&&
    Date.parse(neighbor.date)!==Date.parse(date)&&Math.abs(Date.parse(date)-Date.parse(neighbor.date))<=4*86_400_000&&
    Number.isSafeInteger(neighbor.detail)&&neighbor.detail>0&&neighbor.detail<pageSize;
}

function result(state,date,centerKey,observedAt,sourceSha256,detail,rows) {
  const summary={state,date,centerKey,observedAt,sourceSha256,rows};
  // Retain the provider's detail count for adjacent-day proof. It is different
  // from the returned count of unique customers and is not persisted as a row.
  return Object.freeze(Object.defineProperty(summary,'detail',{value:detail}));
}

export function createStageFreshonNightDispatchReader({login,fetchImpl=fetch,now=Date.now,readWms,onProof=()=>{},deadlineMs=65_000,
  stageSales,onSalesDeferred}={}) {
  if (typeof login!=='function'||typeof fetchImpl!=='function'||typeof now!=='function'||
      !Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>90_000) fail('CONFIG');
  let batchSignal, session, queue=Promise.resolve(), requestCount=0, compared=false;

  async function request(start,end,center,signal,comparison=false) {
    if (comparison?compared:requestCount>=centers.size*2) fail('REQUEST_BUDGET');
    signal.throwIfAborted();
    if(comparison)compared=true;else requestCount++;
    batchSignal.throwIfAborted();
    session??=abortable(()=>login({signal:batchSignal}),batchSignal).then(value=>{
      const cookie=value?.cookie;
      if (typeof cookie!=='string'||!cookie||/[\r\n]/.test(cookie)) fail('AUTH');
      return cookie;
    },()=>fail('AUTH'));
    const cookie=await abortable(()=>session,signal);
    const form=new URLSearchParams({
      page:'0',isPaging:'true',isCount:'true',size:String(pageSize),sort:'stock_date,ASC',
      excelFileNm:'baecha_list',logCd:center,calStartDate:start,calEndDate:end,baecha:'2',shipGbn:'1',
      estCd:'',estName:'',cboStartCarSeq:'',cboStartCarSeqNm:'',cboEndCarSeq:'',cboEndCarSeqNm:''
    });
    const options={method:'POST',redirect:'error',signal,body:form.toString(),headers:{
      Accept:'application/json','Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',
      Origin:origin,Referer:origin+'/bo/main#/bo/wm/dispatch/LOTMTR005_list',Cookie:cookie
    }};
    const {payload,digest}=await abortable(async()=>responseBody(await fetchImpl(sourceUrl,options)),signal);
    const page=readPage(payload,{dates:[start,end],center});
    // 소계 검증 후 순서와 소계 위치만 제외한다. 같은 행의 반복도 보존한다.
    const identity=()=>sha256(JSON.stringify(payload.data.filter(r=>r.stockDate).map(r=>
      JSON.stringify([text(r.stockDate).replace(/[-.]/g,''),text(r.estCd),vehicle(r.confirmCarSeq),
        integer(r.maechul),integer(r.baesongCnt)])).sort()));
    return {...page,digest,identity,...(stageSales?{salesComplete:salesScope(payload,start,end,center,page.detail),
      ...(start===end&&!comparison?{payload}:{})}:{})};
  }

  async function read(date,centerKey,{signal,neighbor}={}) {
    const center=centers.get(centerKey);
    if (!isStageWmsDay(date)||!center) fail('SCOPE');
    batchSignal??=AbortSignal.timeout(deadlineMs);
    const signals=[batchSignal,AbortSignal.timeout(25_000)];
    if (signal) signals.push(signal);
    const active=AbortSignal.any(signals);
    try {
      const exact=await request(date,date,center,active);
      // 판매 경로는 검증된 단일일 응답만 임시 보존한다. 지도 반환값과 원천 요청 수에는 영향이 없다.
      const finish=(proof,rows=[],complete=true)=>{
        const observedAt=new Date(now()).toISOString();
        const version=proof?sha256(JSON.stringify(proof)):exact.digest;
        if(stageSales){
          const defer=()=>deferred(date,center);
          try{
            if(!complete||!exact.salesComplete)defer();
            else Promise.resolve(stageSales({date,center,version,observedAt,
              ...(proof?{proof}:{payload:exact.payload})})).catch(defer);
          }catch{defer();}
        }
        return result(proof?'ZERO_VERIFIED':'VERIFIED',date,centerKey,observedAt,version,exact.detail,rows);
      };
      if (exact.detail) {
        const rows=[...exact.customers.keys()].sort().map(customerCode=>({
          customerCode,vehicles:[...exact.customers.get(customerCode)].sort()
        }));
        return finish(null,rows);
      }
      if (typeof neighbor==='function') neighbor=await abortable(neighbor,active);
      const anchor=neighborEvidence(neighbor,date,centerKey);
      const range=anchor?await request(...[date,neighbor.date].sort(),center,active):null;
      const target=range?.counts.get(date.replaceAll('-',''))??0;
      const adjacent=range?.counts.get(neighbor?.date?.replaceAll('-',''))??0;
      const matched=anchor&&!target&&range.detail===neighbor.detail&&adjacent===neighbor.detail;
      // Only a completed, successful empty query is eligible. Never cover a positive range or transport failure.
      if(readWms&&centerKey==='osan'&&new Date(date).getUTCDay()===0&&
          date<new Date(now()+9*3600000).toISOString().slice(0,10)){
        const stamp=await abortable(()=>readWms.coordinateEvidenceVersion(date),active);
        const proof=await abortable(async()=>stamp?stamp.read():null,active);
        const preferred=await abortable(()=>readWms(date),active);
        const empty=(row,source)=>row?.date===date&&row.center==='osan'&&row.source===source&&
          Number.isFinite(Date.parse(row.observedAt))&&Date.parse(row.observedAt)<=now()&&
          row.sourceComplete===true&&row.total===0&&row.deliveryCount===0&&Array.isArray(row.vehicles)&&row.vehicles.length===0;
        const official='WMS_CONFIRMED_DISPATCH_OFFICIAL_ROUND',mis='WMS_CONFIRMED_DISPATCH_FRESHON_JSON';
        const valid=/^[a-f0-9]{64}:(?:[a-f0-9]{64})?$/.test(stamp?.version??'')&&empty(proof?.official,official)&&
          (stamp.version.endsWith(':')?proof.freshon===null:empty(proof.freshon,mis))&&
          (empty(preferred,official)||empty(preferred,mis));
        onProof({date,centerKey,state:'CLOSED_DAY_PROOF',anchorRows:anchor?neighbor.detail:null,adjacent,target,
          rangeRows:range?.detail??null,officialZero:!!valid,vehicles:preferred?.vehicles?.length,
          archiveType:preferred?.source===official?'OFFICIAL':preferred?.source===mis?'MIS':'OTHER'});
        if(target||!valid&&stamp)return null;
        if(valid)return finish([date,center,exact.digest,range?.digest??null,stamp.version],[],
          exact.success&&(!range||range.salesComplete));
      }
      if(!matched){
        // 전날 수량이 바뀐 경우에만 같은 원천의 전날 단독 조회로 범위 응답을 검산한다.
        const eligible=anchor&&!target&&adjacent>0&&adjacent===range.detail&&adjacent!==neighbor.detail&&
          new Date(date).getUTCDay()===0&&Date.parse(date)-Date.parse(neighbor.date)===86400000&&
          exact.success&&range.success&&!compared;
        let proof;
        if(eligible)proof=await request(neighbor.date,neighbor.date,center,active,true);
        const verified=proof?.success===true&&proof.detail===adjacent&&proof.identity()===range.identity();
        onProof({date,centerKey,state:'CLOSED_DAY_PROOF',anchorRows:anchor?neighbor.detail:null,
          adjacent,target,rangeRows:range?.detail??null,comparisonRows:proof?.detail??null,matched:verified});
        if(!verified)return null;
        return finish([date,center,exact.digest,range.digest,neighbor.date,neighbor.detail,proof.digest],[],
          range.salesComplete&&proof.salesComplete);
      }
      return finish([date,center,exact.digest,range.digest,neighbor.date,neighbor.detail],[],
        exact.success&&range.success&&range.salesComplete);
    } catch (error) {
      if (active.aborted) fail('TIMEOUT');
      if (/^FRESHON_NIGHT_DISPATCH_[A-Z_]+$/.test(error?.code||'')) throw error;
      fail('TRANSPORT');
    }
  }

  // The three centers share one bounded login, deadline and request budget.
  function deferred(date,center){
    if(center)try{Promise.resolve(onSalesDeferred?.({date,center,failedAt:new Date(now()).toISOString()})).catch(()=>{});}catch{}
  }
  const collect=(date,centerKey,options)=>{
    const work=queue.then(()=>read(date,centerKey,options));
    if(onSalesDeferred)work.then(r=>{if(!r)deferred(date,centers.get(centerKey));},()=>deferred(date,centers.get(centerKey)));
    queue=work.catch(()=>{});
    return work;
  };
  collect.hasCapacity=(remaining=1)=>requestCount+Math.max(1,remaining)<=centers.size*2&&!batchSignal?.aborted;
  return collect;
}
