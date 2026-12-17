// 공급 작업은 이 규격 파일 외에 운영 앱·직원 인증 모듈을 읽지 않는다.
export const OFFICIAL_BUSINESS_SOURCE='https://www.data.go.kr/data/15083033/fileData.do';
export const pointer='/contents/opsmap-public-shop/current.json';
export const feedBranch='opsmap-public-shop';
const check=x=>{if(!x)throw Error('SHOP_PARTS_INVALID');};
const max=32*1024**2;
const types=['postal','market'];
const syncHash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function validateFeed(m,at){
  check(!m.government&&m.schema==='opsmap-district-v1'&&Number.isSafeInteger(m.validThrough)&&m.validThrough>=at&&
    m.market.source===OFFICIAL_BUSINESS_SOURCE&&m.market.postalSha256===m.postal.sha256);
  for(const type of types){
    const s=m[type];
    check(syncHash(s.sha256)&&/^\d{4}-\d\d-\d\d$/.test(s.date)&&Date.parse(s.date)<=at&&
      new Date(s.date).toISOString().slice(0,10)===s.date&&s.kind===type&&Object.keys(s.parts).length<=350);
    for(const [area,r] of Object.entries(s.parts)){
      check(/^[가-힣]{2,4}-[가-힣]{1,15}$/.test(area)&&syncHash(r.sha256)&&Number.isSafeInteger(r.rows)&&r.rows>0&&
        Number.isSafeInteger(r.bytes)&&r.bytes>0&&r.bytes<=max);
    }
  }
  const ids=Object.keys(m.postal.parts);
  check(ids.length>0&&ids.length===Object.keys(m.market.parts).length&&ids.every(x=>m.market.parts[x]));
  return m;
}
