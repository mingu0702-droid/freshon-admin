import {AsyncLocalStorage} from 'node:async_hooks';

// 요청별 숫자만 보관한다. 병렬 단계는 겹칠 수 있으므로 더하지 않는다.
const phases = new AsyncLocalStorage();
export const runStartupTiming = (metrics, read) => phases.run(metrics,read);
export function markStartup(name,start){
  const m=phases.getStore();
  if(m)m[name]=(m[name]||0)+performance.now()-start;
}
export async function timeStartup(name,read){
  if(!phases.getStore())return read();
  const start=performance.now();
  try{return await read();}finally{markStartup(name,start);}
}
export function startupTimingHeader(metrics){
  return Object.entries(metrics).filter(([k,v])=>/^[a-zA-Z]{1,28}$/.test(k)&&Number.isFinite(v)&&v>=0)
    .map(([k,v])=>'opsmap-'+k+';dur='+v.toFixed(2)).join(', ');
}
