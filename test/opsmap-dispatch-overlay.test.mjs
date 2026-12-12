import test from 'node:test';
import assert from 'node:assert/strict';
import {createDispatchOverlapPostcodeReader,createOpsmapDispatchOverlapsReader} from '../src/opsmapDispatchOverlaps.js';
import {customerRegistryAddressHash} from '../src/customerRegistry.js';
import {createCurrentPostalRegistrationReader} from '../src/shadowCoverage/postalCurrentRegistrationAsset.js';
const baseVersion='a'.repeat(64), version='b'.repeat(64),dispatchVersion='c'.repeat(64),generation='d'.repeat(64);
const scope={registry:version,generation};
function row(i) {
 const basicAddress='경기 오산시 검증로 '+i;
 return {customerCode:'S1000'+i,customerName:'검증'+i,basicAddress,addressHash:customerRegistryAddressHash(basicAddress),centerGroup:'osan',lifecycle:'ACTIVE'};
}
function fixture(){
 const base={ref:{version:baseVersion,count:6},rows:[1,2,3,4,5,6].map(row)};
 const current={ref:{version,count:7,baseVersion,dispatchVersion},rows:structuredClone(base.rows)};
 current.rows[0].customerName='이름 변경';
 current.rows[2]={...row(30),customerCode:row(3).customerCode};
 current.rows[3].centerGroup='honam';
 current.rows[4].lifecycle='DELETED';
 for(const [where,lat] of [[base,37.1],[current,37.2]])where.rows[5].verifiedLocation={addressHash:row(6).addressHash,lat,lng:127.2,kind:'BUILDING'};
 current.rows.push(row(7));
 const head={current:{...base.ref},operating:{...current.ref}};
 const registered=createCurrentPostalRegistrationReader({readRegistry:async()=>base,readRegistryVersion:async()=>head.current.version,
   readAsset:async()=>({binding:{registry:baseVersion,boundary:generation,release:generation},rows:[]})});
 const readAsset=({registry})=>registered.dispatchPostcodes({registry,boundary:generation,release:generation,hasArea:()=>true,hasLegacyCode:()=>false,
   readLegacy:async()=>base.rows.map(r=>({code:r.customerCode,name:r.customerName,address:r.basicAddress,center:'osan',id:6201}))});
 const readPostcodes=createDispatchOverlapPostcodeReader({readArchive:async()=>base,readHead:async()=>head,readAsset});
 const publication={postalGeneration:generation,registry:new Map()};
 const read=createOpsmapDispatchOverlapsReader({getPublication:()=>publication,readRegistry:async()=>current,readPostcodes,
   readFixed:async codes=>({ok:true,meta:{version:dispatchVersion,basis:'FIXED_DISPATCH_PRIMARY',stale:false},data:codes.map((customerCode,i)=>({customerCode,
     baseVehicleSource:'FIXED_DISPATCH_PRIMARY',baseVehicleVersion:dispatchVersion,baseVehicleGroup:'osan',baseVehicleState:'VERIFIED_MASTER',baseVehicle:String(111+i)}))})});
 return {base,current,head,readAsset,readPostcodes,read};
}
test('the old registry argument is rejected by the real postal reader, the verified projection yields only equivalent stores',async()=>{
 const {readAsset,readPostcodes,current,read}=fixture();
 await assert.rejects(readAsset(scope),/POSTAL_CURRENT_REGISTRATION_CHANGED/);
 const a=await readPostcodes(scope,current);
 assert.deepEqual([...a.postcodes],[['S10001','06201'],['S10002','06201']]);
 assert.equal(a,await readPostcodes(scope,current));
 const s=await read();assert.equal(s.registryVersion,version);
 assert.deepEqual(s.candidates,[{postalCode:'06201',routeCount:2,storeCount:2,routes:[{vehicle:'111',storeCount:1},{vehicle:'112',storeCount:1}]}]);
 assert.deepEqual((await read({version:s.version,postalCode:'06201'})).candidate.stores.map(x=>x.customerCode),['S10001','S10002']);
});
test('an overlay or base rotation during the read invalidates even a cached projection',async()=>{
 for(const [at,k] of [['current','version'],['operating','version'],['operating','baseVersion'],['operating','dispatchVersion'],['operating','count']]){
  const {read,head}=fixture();await read();head[at][k]='e'.repeat(64);
  await assert.rejects(read(),/DISPATCH_OVERLAPS_VERSION_CHANGED|POSTAL_CURRENT_REGISTRATION_CHANGED/);
 }
});
test('base-only releases are unchanged and unbound response data is refused',async()=>{
 const {readPostcodes,base,current,head}=fixture();
 assert.equal((await readPostcodes({...scope,registry:baseVersion},base)).postcodes.size,6);
 const read=createDispatchOverlapPostcodeReader({readArchive:async()=>base,readHead:async()=>head,readAsset:async()=>({registryVersion:version,postcodes:new Map()})});
 await assert.rejects(read(scope,current),/DISPATCH_OVERLAPS_UNAVAILABLE/);
});
test('base fallback and publication changes during slow WMS reads are rejected before model reuse',async()=>{
 const {readPostcodes,base,head,current}=fixture();
 await assert.rejects(readPostcodes.verifyPublication(base),/VERSION_CHANGED/);
 const operating=head.operating;
 delete head.operating;
 await readPostcodes.verifyPublication(base);
 head.operating=operating;
 let resume,finish;
 const late=new Promise(resolve=>{resume=resolve}), projected=new Promise(resolve=>{finish=resolve});
 const source=async(...args)=>{const result=await readPostcodes(...args);finish();return result};
 source.verifyPublication=readPostcodes.verifyPublication;
 const publication={postalGeneration:generation};
 const read=createOpsmapDispatchOverlapsReader({getPublication:()=>publication,readRegistry:async()=>current,
   readPostcodes:source,readFixed:async()=>null,readDedicatedCodes:()=>late});
 const waiting=read({date:'2026-12-12'});
 await projected;
 head.operating={...operating,version:'e'.repeat(64)};
 resume([]);
 await assert.rejects(waiting,/VERSION_CHANGED/);
});
