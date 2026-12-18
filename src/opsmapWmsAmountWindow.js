import {WMS_OFFICIAL_ROUND_SOURCE} from './stageWmsOfficialRound.js';
import {dispatchPeriodDates} from './opsmapDispatchPeriod.js';

// "Indexed" describes a published release, not proof that today's read succeeded.
export function indexedRange(calendar,today) {
  if(!calendar)return {state:'UNAVAILABLE'};
  const dates=[...calendar.keys()].sort();
  if(!dates.length)return {state:'EMPTY'};
  const first=dates[0],last=dates.at(-1);
  const missing=dispatchPeriodDates(today,90).filter(day=>day>=first&&day<today&&!calendar.has(day));
  return {state:'INDEXED',first,last,missing,todayPending:!calendar.has(today)};
}

export function verifiedAmountDay({date,route,amounts,center},entry) {
  return Boolean(entry&&center==='osan'&&route?.state==='VERIFIED'&&route.source===WMS_OFFICIAL_ROUND_SOURCE&&
    route.sourceComplete===true&&amounts?.state==='VERIFIED'&&amounts.date===date&&
    amounts.source===route.source&&route.roundId&&route.roundId===amounts.roundId&&
    amounts.observedAt===entry.observedAt&&route.observedAt===entry.observedAt&&
    Array.isArray(amounts.vehicles)&&amounts.vehicles.every(row=>Number.isSafeInteger(row.amount))&&
    Number.isSafeInteger(amounts.sourceTotals?.deliveryCount)&&amounts.sourceTotals.deliveryCount>=0&&
    amounts.vehicles.reduce((sum,row)=>sum+row.amount,0)===amounts.sourceTotals.amount);
}

export function officialDay(day,calendar,today) {
  const {date,route,amounts}=day;
  if(!route&&!amounts)return day;
  const entry=calendar?.get(date);
  const range=indexedRange(calendar,today);
  if(verifiedAmountDay(day,entry)){
    const closed=new Date(date).getUTCDay()===0&&amounts.sourceTotals?.deliveryCount===0&&
      amounts.sourceTotals.amount===0&&!route.rows.length&&!route.unassigned;
    return {...day,amountWindow:{...range,day:closed?'CLOSED':'VERIFIED'}};
  }
  // Retain dispatch evidence independently of amount coverage. Never mutate cached rows.
  const rows=(route?.rows??[]).map(({amountReview,...row})=>row);
  return {...day,route:{...route,rows},amounts:{date,state:'UNAVAILABLE',observedAt:null,vehicles:[],
    ...(amounts?.exportFailure?{exportFailure:amounts.exportFailure}:{})},
    amountWindow:{...range,day:!calendar||entry?'UNVERIFIED':'MISSING',
      ...(!entry&&calendar?.hasNewerDispatch?.(date)&&{reason:'NEWER_DISPATCH_WITHOUT_MATCHING_ROUND'})}};
}

export function officialPeriod(period,before,after,today) {
  const expected=dispatchPeriodDates(period.end,period.days);
  const missing=expected.filter((date,i)=>{
    const a=before?.get(date),b=after?.get(date),day=period.dates[i];
    return !a||!b||a.sha256!==b.sha256||a.observedAt!==b.observedAt||
      day?.date!==date||day.state!=='VERIFIED'||!day.wmsVerified||!day.officialRound||
      day.amountObservedAt!==b.observedAt;
  });
  const absent=missing.filter(date=>before&&after&&!before.has(date)&&!after.has(date));
  const ready=!missing.length&&expected.length===period.dates.length;
  const dates=period.dates.map(({amountObservedAt,...day})=>ready?day:
    {...day,wmsVerified:false,officialRound:false,amounts:[]});
  return {...period,dates,amountWindow:{...indexedRange(after,today),ready,missingDays:missing,absentDays:absent}};
}
