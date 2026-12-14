// Only called for the area XLSX. Read one official district at a time, never send an address.
const source='0063c1405794e9d44bb4b97084b34609089d1487dfaa31ff5a3df0169efe7edf';
async function loadDistrict(district){
  const url=new URL('./assets/area-postal-202611/'+encodeURIComponent(district)+'.json.gz',import.meta.url);
  const response=await fetch(url,{cache:'force-cache',credentials:'same-origin',signal:AbortSignal.timeout(6000)});
  if(!response.ok||!response.body)return null;
  const data=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
  return data.source===source&&data.district===district?data.postcodes:null;
}
export async function verifiedPostcodes(rows,locality,read=loadDistrict){
  const values=rows.map(()=>''),groups=new Map();
  for(const [i,row] of rows.entries()){
    if(row.blankInput||row.inputAmbiguous||!row.address||row.candidates)continue;
    const ref=locality?.postalReference?.(row.address);
    const linked=row.postalEvidence;
    const registered=row.customerCode&&/^[a-f0-9]{64}$/.test(row.currentAddressHash||'')&&
      linked?.addressHash===row.currentAddressHash&&/^\d{25}$/.test(linked.buildingManagementNo||'')&&
      typeof linked.postalCode==='string'&&/^\d{5}$/.test(linked.postalCode)?linked.postalCode:'';
    const input=row.postalInputRaw||row.inputPostalCode;
    const apply=code=>{
      const matches=new Set([ref?.postal,registered,code].filter(Boolean));
      if(matches.size!==1)return;
      const [confirmed]=matches;
      if(typeof confirmed==='string'&&/^\d{5}$/.test(confirmed)&&(!input||input===confirmed||(/^0/.test(confirmed)&&input===confirmed.slice(1))))values[i]=confirmed;
    };
    if(!ref?.district){apply('');continue;}
    if(!groups.has(ref.district))groups.set(ref.district,[]);
    groups.get(ref.district).push(data=>{
      if(Object.hasOwn(data,ref.key))apply(data[ref.key]);
    });
  }
  for(const [district,apply] of groups){
    let data;
    try{data=await read(district);}catch{continue;}
    if(data)for(const fn of apply)fn(data);
  }
  return values;
}
