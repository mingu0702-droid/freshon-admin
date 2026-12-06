import {createStageNightDispatchArchive,nightDispatchCenters} from './stageNightDispatchArchive.js';
import {createStageFreshonNightDispatchReader} from './stageFreshonNightDispatch.js';
import {createStageDatedDeliveryReader} from './stageDatedDelivery.js';
import {createStageRecentOrdersReader} from './stageRecentOrders.js';
import {createStageRecentOperationsStore} from './stageRecentOperations.js';
import {isStagePilotEnvironment} from './opsmapStagePilotRole.js';

const DAY_MS=86_400_000;
const sourceFor={'recent-delivery':'delivery_admin','recent-orders':'freshon_orders'};

function differences(prior,current){
  const before=new Map(prior??[]),after=new Map(current);
  let added=0,removed=0,changed=0;
  for(const [code,value] of after){
    if(!before.has(code))added++;
    else if(before.get(code)!==value)changed++;
  }
  for(const code of before.keys())if(!after.has(code))removed++;
  return {beforeKnown:prior!==null,before:before.size,observed:after.size,added,removed,changed};
}

async function observeNight({env,session,date,emit}){
  const archive=createStageNightDispatchArchive({env});
  if(!archive)throw Error('OPSMAP_STAGE_PILOT_NIGHT_ARCHIVE');
  const previous=await archive.readDay(date);
  const adjacentDay=new Date(Date.parse(date)-DAY_MS).toISOString().slice(0,10);
  let adjacent;
  const reader=createStageFreshonNightDispatchReader({login:options=>session.open(options)});
  let confirmed=0;
  for(const center of nightDispatchCenters){
    let observed;
    try{
      observed=await reader(date,center,{neighbor:async()=>{
        adjacent??=await archive.readDay(adjacentDay);
        const match=adjacent.find(row=>row.centerKey===center&&row.state==='VERIFIED');
        return match?{date:adjacentDay,centerKey:center,detail:match.detail}:null;
      }});
    }catch(problem){
      const code=problem?.code;
      emit({date,center,state:/^FRESHON_NIGHT_DISPATCH_[A-Z_]+$/.test(code??'')?code:'SOURCE_READ_FAILED'});
      continue;
    }
    if(!observed){emit({date,center,state:'ZERO_UNCONFIRMED'});continue;}
    const saved=previous.find(row=>row.centerKey===center);
    const delta=differences(saved?.rows.map(([code,vehicles])=>[code,JSON.stringify(vehicles)])??null,
      observed.rows.map(row=>[row.customerCode,JSON.stringify(row.vehicles)]));
    emit({date,center,state:observed.state,detailRows:observed.detail,...delta});
    if(delta.beforeKnown)confirmed++;
  }
  return confirmed===nightDispatchCenters.length;
}

async function observeHistory({env,session,kind,date,emit}){
  const source=sourceFor[kind];
  const store=createStageRecentOperationsStore({env});
  const saved=await store?.readCompact();
  if(!saved?.ledger||date<saved.ledger.startDate||date>saved.ledger.endDate)
    throw Error('OPSMAP_STAGE_PILOT_HISTORY_BASELINE');
  const isDelivery=source==='delivery_admin';
  const centers=isDelivery?['osan']:nightDispatchCenters;
  const states=new Map(),detail=new Map();
  const note=({centerKey,state})=>states.set(centerKey,state);
  const reader=isDelivery?createStageDatedDeliveryReader({env,
    recordSource:(id,_date,_vehicle,evidence)=>detail.set(id,evidence.responseRows)}):
    createStageRecentOrdersReader({env,login:()=>session.open(),onDiagnostic:note});
  if(!reader)throw Error('OPSMAP_STAGE_PILOT_HISTORY_SOURCE');
  const rows=isDelivery?await reader.readRecentOperations(date,new Set(),note):await reader(date);
  let confirmed=0;
  for(const center of centers){
    const observed=rows.find(row=>row.centerKey===center);
    const state=states.get(center)??'SOURCE_NOT_VERIFIED';
    if(!observed){emit({date,center,state,...(isDelivery&&{detailRows:detail.get('delivery:1')})});continue;}
    const raw=saved.ledger.scopes.get([date,center,source].join(':'))?.raw;
    const toPairs=records=>records.map(row=>[row.customerCode,row.evidence]);
    const delta=differences(raw?toPairs(JSON.parse(raw).rows):null,toPairs(observed.rows));
    emit({date,center,state,...(isDelivery&&{detailRows:detail.get('delivery:1')}),...delta});
    if(delta.beforeKnown)confirmed++;
  }
  return confirmed===centers.length;
}

export async function observeStagePilotRecentSource({env,session,kind,receipt,log=console.log}){
  if(!isStagePilotEnvironment(env)||!session)throw Error('OPSMAP_STAGE_PILOT_HISTORY_SCOPE');
  // One recently closed operating day. Sunday alone cannot prove a positive
  // dispatch, order or delivery workload.
  const yesterday=new Date(Date.parse(receipt.date)-DAY_MS);
  const date=new Date(yesterday.valueOf()-(yesterday.getUTCDay()===0?DAY_MS:0)).toISOString().slice(0,10);
  const emit=value=>log(JSON.stringify({component:'opsmap-stage-pilot-source',runId:receipt.runId,kind,...value}));
  const verified=kind==='recent'?await observeNight({env,session,date,emit}):
    await observeHistory({env,session,kind,date,emit});
  return {state:verified?'VERIFIED_NOOP':'SOURCE_UNAVAILABLE'};
}
