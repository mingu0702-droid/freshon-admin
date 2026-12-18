import {gzipSync} from 'node:zlib';
import {syncDigest,syncHash} from './opsmapSyncGeneration.js';

const limit=1000;
export function hasReviewRoom(records,code,reserved=0){
  return Object.hasOwn(records??{},code)||Object.keys(records??{}).length+reserved<limit;
}

// 기존 저장소 평문·압축 상한을 기준으로 한 보수적 사전 점검. 최종 CAS 검사도 유지한다.
export function reviewWriteBudget({ledger,checkpoint},maxCount){
  if(!maxCount)return 0;
  const body=JSON.stringify({schema:1,ledger,checkpoint});
  const bytes=Buffer.byteLength(body);
  const count=Math.min(maxCount,Math.max(0,Math.floor((12*1024*1024-bytes)/4096)));
  if(!count||bytes+count*4096<3*1024*1024)return count;
  return Math.min(count,Math.max(0,Math.floor((3*1024*1024-gzipSync(body).length)/4096)));
}

// 전체 원문은 직전 저장소 버전에 남긴다. 현재 체크포인트에는 이관 수와 검증 근거만 보관한다.
// 공급자 한도·재조회 보호 자료, 활성 미해결 후보, 수동 지점, 원장 이력은 건드리지 않는다.
export function compactReviews(checkpoint,ledger,at){
  const {archive,bindings,jobs}=checkpoint;
  const scoped=syncHash(archive?.operating?.version)&&Array.isArray(archive.operating.rows);
  const retired=[];
  const roll=(entries,kind)=>{
    if(!entries||Object.keys(entries).length<800)return entries;
    const kept={...entries};
    const active=scoped?new Set(archive.operating.rows.map(([code])=>code)):null;
    for(const [code,item] of Object.entries(entries)){
      if(!syncHash(item?.addressHash))continue;
      const bound=bindings?.[code];
      const point=ledger.records[code]?.at(-1)?.point;
      const complete=bound===item.addressHash&&point?.addressHash===bound;
      const superseded=syncHash(bound)&&bound!==item.addressHash;
      const outside=active&&!active.has(code)&&!jobs?.[code]&&!bound;
      if(!complete&&!superseded&&!outside)continue;
      retired.push([kind,complete?'resolved':superseded?'changed':'exited',code,item]);
      delete kept[code];
    }
    return kept;
  };
  const providers=roll(checkpoint.providerReviews?.candidates,'provider');
  const shops=roll(checkpoint.shopReviews,'shop');
  if(!retired.length)return checkpoint;
  const prev=checkpoint.reviewArchive;
  const counts={...(prev?.counts??{})};
  for(const [kind,state] of retired){
    const key=kind+'_'+state;
    counts[key]=(counts[key]??0)+1;
  }
  return {...checkpoint,...(providers&&{providerReviews:{...checkpoint.providerReviews,candidates:providers}}),
    ...(shops&&{shopReviews:shops}),reviewArchive:{at,counts,chain:syncDigest([prev?.chain??null,at,retired])}};
}
