import {readFileSync} from 'node:fs';

const shortProvince={서울:'서울특별시',부산:'부산광역시',대구:'대구광역시',인천:'인천광역시',광주:'광주광역시',
  대전:'대전광역시',울산:'울산광역시',세종:'세종특별자치시',경기:'경기도',강원:'강원특별자치도',강원도:'강원특별자치도',
  충북:'충청북도',충남:'충청남도',전북:'전북특별자치도',전라북도:'전북특별자치도',전남:'전라남도',
  경북:'경상북도',경남:'경상남도',제주:'제주특별자치도',제주도:'제주특별자치도'};
const normalize=value=>{
  const [province,...rest]=String(value||'').normalize('NFKC').trim().split(/\s+/);
  return [shortProvince[province]||province,...rest].join(' ');
};
let fallbackNames;

export function verifiedRegionQuery(query){
  if(!/^[가-힣\d·.\s]{2,90}$/.test(query))return null;
  fallbackNames??=new Set(JSON.parse(readFileSync(new URL(
    '../../public/opsmap/assets/administrative-regions-v1.json',import.meta.url),'utf8')).rows
    .filter(row=>row.length===1).map(([name])=>name));
  const name=normalize(query);
  return fallbackNames.has(name)?name:null;
}

export function verifiedRegionDocuments(documents,name){
  const matches=new Map();
  for(const row of documents){
    if(row?.address_type!=='REGION'||normalize(row.address_name)!==name)continue;
    const lat=Number(row.y),lng=Number(row.x);
    if(lat>=33&&lat<=39.5&&lng>=124&&lng<=132)matches.set(`${lat},${lng}`,row);
  }
  return matches.size===1?[matches.values().next().value]:[];
}
