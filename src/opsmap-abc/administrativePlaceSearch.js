import {readFileSync} from 'node:fs';

const provinceNames={
  서울특별시:['서울','서울시'], 부산광역시:['부산','부산시'], 대구광역시:['대구','대구시'],
  인천광역시:['인천','인천시'], 광주광역시:['광주','광주시'], 대전광역시:['대전','대전시'],
  울산광역시:['울산','울산시'], 세종특별자치시:['세종','세종시'], 경기도:['경기'],
  강원특별자치도:['강원','강원도'], 충청북도:['충북'], 충청남도:['충남'],
  전북특별자치도:['전북','전라북도'], 전라남도:['전남'], 경상북도:['경북'],
  경상남도:['경남'], 제주특별자치도:['제주','제주도']
};
const requestedRegionAliases=new Map([
  ['부산','부산광역시'],['오산','경기도오산시'],
  ['진접읍사무소','경기도남양주시진접읍'],['진접읍행정복지센터','경기도남양주시진접읍']
]);
const jurisdictionOffices=new Map([
  ['제주특별자치도 서귀포시 영남동',{
    names:['대천동주민센터','대천동행정복지센터'],road:'도순로',number:'44'
  }]
]);
const compact=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,'');
const stripSuffix=name=>name.replace(/[시군구읍면동]$/,'');
let catalogue;

function administrativeCatalogue(){
  if(catalogue)return catalogue;
  const rows=JSON.parse(readFileSync(new URL('./administrative-localities.json',import.meta.url),'utf8'));
  const areas=[];
  for(const [province,aliases] of Object.entries(provinceNames)){
    if(/(?:특별시|광역시|특별자치시)$/.test(province))areas.push({
      name:province, province, parent:[], kind:'metro', aliases
    });
  }
  for(const [key,locals] of rows){
    const province=Object.keys(provinceNames).find(name=>key.startsWith(name));
    if(!province)continue;
    const district=key.slice(province.length);
    const parts=district.match(/^(.+시)(.+구)$/)?.slice(1)||[district];
    const name=parts.at(-1);
    if(!name)continue;
    if(!(province==='세종특별자치시'&&name==='세종시')){
      areas.push({name,province,parent:parts.slice(0,-1),kind:name.at(-1)});
    }
    for(const local of locals){
      if(!/[읍면동가]$/.test(local))continue;
      areas.push({name:local,province,parent:province==='세종특별자치시'&&name==='세종시'?[]:parts,
        kind:local.endsWith('가')?'동':local.at(-1)});
    }
  }
  const byFull=new Map(),byName=new Map(),byStem=new Map();
  const index=(map,key,area)=>{
    if(!key)return;
    const rows=map.get(key)||[];
    if(!rows.includes(area))rows.push(area);
    map.set(key,rows);
  };
  for(const area of areas){
    area.label=[area.province,...area.parent,...(area.kind==='metro'?[]:[area.name])].join(' ');
    index(byFull,compact(area.label),area);
    if(area.kind!=='metro')for(const alias of provinceNames[area.province]){
      index(byFull,compact([alias,...area.parent,area.name].join(' ')),area);
    }
    if(area.parent.length)index(byFull,compact([...area.parent,area.name].join(' ')),area);
    index(byName,area.name,area);
    for(const alias of area.aliases||[])index(byStem,alias,area);
    if(area.kind!=='metro')index(byStem,stripSuffix(area.name),area);
  }
  catalogue={byFull,byName,byStem};
  return catalogue;
}

export function matchAdministrativeAreas(query){
  const normalized=compact(query);
  if(!/^[가-힣\d.]{2,40}$/.test(normalized)||!/[가-힣]/.test(normalized))return [];
  const {byFull,byName,byStem}=administrativeCatalogue();
  const exact=byFull.get(normalized)||byName.get(normalized);
  if(exact?.length)return exact;
  const requested=requestedRegionAliases.get(normalized);
  return (requested&&byFull.get(requested))||byStem.get(normalized)||[];
}

function acceptedInstitutionNames(area){
  const jurisdiction=jurisdictionOffices.get(area.label);
  if(jurisdiction)return jurisdiction.names;
  if(area.kind==='metro')return [area.name+'청',...area.aliases.map(alias=>alias.endsWith('시')?alias+'청':alias+'시청')];
  if(['시','군','구'].includes(area.kind))return [area.name+'청'];
  const names=['행정복지센터','사무소','주민센터'].map(suffix=>area.name+suffix);
  // 남양주시 공식 명칭과 Kakao의 가운데점 없는 표기를 함께 확인한다.
  if(area.label==='경기도 남양주시 진접읍')names.unshift('진접오남행정복지센터','진접·오남행정복지센터');
  return names;
}

export function administrativeInstitutionQuery(area){
  const name=acceptedInstitutionNames(area)[0];
  const unqualified=administrativeCatalogue().byName.get(area.name)||[];
  return unqualified.length>1?[area.province,...area.parent,name].join(' '):name;
}

function addressMatchesArea(address,area){
  const [province,...words]=String(address||'').normalize('NFKC').trim().split(/\s+/);
  if(province!==area.province&&!provinceNames[area.province].includes(province))return false;
  if(area.kind==='metro')return true;
  if(!area.parent.every((component,i)=>words[i]===component))return false;
  const jurisdiction=jurisdictionOffices.get(area.label);
  if(jurisdiction){
    const [road,number]=words.slice(area.parent.length);
    return road===jurisdiction.road&&number===jurisdiction.number;
  }
  const district=words[area.parent.length];
  if(district===area.name)return true;
  // Security of an administrative result depends on both its exact office
  // title and the matching jurisdiction. Numbered dongs can share a legal dong.
  return area.kind==='동'&&/\d+동$/.test(area.name)&&district===area.name.replace(/\d+동$/,'동');
}

export function verifiedAdministrativeDocuments(rows,area){
  const names=new Set(acceptedInstitutionNames(area).map(compact));
  return rows.filter(row=>row?.category_group_code==='PO3'&&names.has(compact(row.place_name))&&
    [row.address_name,row.road_address_name].some(address=>addressMatchesArea(address,area)));
}
