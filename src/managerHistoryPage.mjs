// Private MIS review. Route spelling is evidence, not an inclusion decision.
const fail=code=>{throw Object.assign(Error(code),{reviewCode:code})}
const n=v=>{
 if(!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.0+)?$/.test(String(v??'').trim()))fail('NUMBER')
 const x=Number(String(v).replaceAll(',',''))
 if(!Number.isSafeInteger(x))fail('NUMBER')
 return x
}
const clean=s=>String(s??'').trim()
export function classify(v){
 if(!v||v==='미배정')return ['미배정','pending']
 if(/^\d+$/.test(v))return ['숫자','assigned']
 if(/^용\d+$/.test(v))return ['용','assigned']
 if(/^척\d+$/.test(v))return ['척','assigned']
 if(/\d+-\d+/.test(v))return ['분할표기','review']
 return [v.match(/^(중앙|HY|임시|척척|척|용|신규|직송|택배|자체배송|C|주)/)?.[0]||'기타','review']
}
const provinces={서울:'서울특별시',경기:'경기도',인천:'인천광역시',부산:'부산광역시',대구:'대구광역시',대전:'대전광역시',세종:'세종특별자치시',광주:'광주광역시',울산:'울산광역시',강원:'강원특별자치도',충북:'충청북도',충남:'충청남도',전북:'전북특별자치도',전남:'전라남도',경북:'경상북도',경남:'경상남도',제주:'제주특별자치도'}
function region(address){
 const [a,b,c]=clean(address).split(/\s+/)
 const p=provinces[a]||Object.values(provinces).find(x=>a===x)||({'강원도':provinces.강원,'전라북도':provinces.전북})[a]
 if(!p)return ['미분류','미분류']
 const d=/^[가-힣]{1,8}[시군구]$/.test(b)?p+' '+b+(b.endsWith('시')&&/^[가-힣]{1,8}구$/.test(c)?' '+c:''):'미분류'
 return [p,d]
}
export function parseHistoryPage(payload,date,center,alias){
 if(!Array.isArray(payload?.data)||payload.data.length>=3000||[payload.status,payload.statusCode].some(x=>x!=null&&String(x)!=='200'))fail('PAGE')
 const totals=[payload.totalCnt,payload.totalCount,payload.totalElements,payload.recordsTotal].filter(v=>v!=null).map(n)
 if(!payload.data.length){if(totals.some(v=>v!==0))fail('COUNT');return null}
 const rows=[],groups=new Set()
 let group,declared,amount=0,deliveries=0
 for(const x of payload.data){
  if(!x||!['false',false].includes(x.isSum)||clean(x.logCd)&&Number(x.logCd)!==Number(center)||clean(x.baecha)&&clean(x.baecha)!=='2')fail('SCOPE')
  const route=clean(x.confirmCarSeq).replace(/호(?:차)?$/,'').trim()||'미배정'
  if(!clean(x.stockDate)){
   if(clean(x.estCd)||!group||n(x.totalCnt)!==0||n(x.maechul)!==group.amount||n(x.baesongCnt)!==group.loads||clean(x.confirmCarSeq)&&!['-','소계',group.route].includes(route))fail('SUBTOTAL')
   groups.add(group.route);group=null;continue
  }
  if(clean(x.stockDate).replace(/[-.]/g,'')!==date.replaceAll('-',''))fail('DATE')
  if(!/^[A-Z]\d{1,20}$/i.test(clean(x.estCd)))fail('CUSTOMER')
  if(!Object.hasOwn(x,'confirmCarSeq')||!/^[가-힣A-Za-z0-9 ._()-]{1,24}$/.test(route)||/\d{9}/.test(route)||['-','소계','합계'].includes(route))fail('ROUTE')
  const v=n(x.maechul),loads=n(x.baesongCnt)
  if(v<0||loads<1)fail('VALUE')
  declared??=n(x.totalCnt)
  if(n(x.totalCnt)!==declared)fail('COUNT')
  if(groups.has(route)||group&&group.route!==route)fail('GROUP')
  group??={route,amount:0,loads:0}
  group.amount+=v;group.loads+=loads;amount+=v;deliveries+=loads
  rows.push([alias(clean(x.estCd).toUpperCase()),route,v,loads,...region(x.address)])
 }
 if(totals.some(v=>v!==rows.length))fail('COUNT')
 if(group||!rows.length||rows.length!==declared||!Number.isSafeInteger(amount))fail('INCOMPLETE')
 return {rows,amount,deliveries}
}
