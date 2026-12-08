import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';import crypto from 'node:crypto';
import express from 'express';
import {mountPrivateCustomerSearch,preparePreservedAddressIndex,searchCustomerSummaries,searchPreservedRegistry,targetedRegisteredCustomers,verifiedKeywordCustomerCodes} from '../src/privateCustomerSearch.js';
import {mountMapStaffEntryGate} from '../src/opsmap-abc/mapStaffEntryGate.js';

test('a scoped keyword proof includes verified names and preserved address aliases without leaking rows',()=>{
 const version='a'.repeat(64);
 const registry={ref:{version},lastSuccessAt:'2026-12-03T22:00:00Z',rows:[
  {customerCode:'S1000',customerName:'합성역 매장',basicAddress:'경기도 오산시 합성로 1',lifecycle:'ACTIVE'},
  {customerCode:'S1001',customerName:'다른 매장',basicAddress:'경기도 평택시 합성로 2',lifecycle:'ACTIVE'},
  {customerCode:'S1002',customerName:'합성역 폐점',lifecycle:'DELETED'}
 ]};
 const snapshot={rows:[{customerCode:'S1001',customerName:'다른 매장',raw:{roadAddress:'경기도 오산시 합성역길 9'}},
  {customerCode:'S1002',customerName:'합성역 폐점'},
  {customerCode:'S1003',customerName:'합성역 건물'}]};
 assert.deepEqual(verifiedKeywordCustomerCodes('합성역',registry,snapshot,version),
  {version,customerCodes:['S1000','S1001','S1003']});
 assert.equal(verifiedKeywordCustomerCodes('합성역',registry,snapshot,'b'.repeat(64)),null);
 assert.equal(verifiedKeywordCustomerCodes('합성역',registry,null,version),null);
});
const source=fs.readFileSync(new URL('../integrations/hub/protected-reader/CustomerSearch.js',import.meta.url),'utf8');
const now='2026-11-03T00:00:00Z';
function fixture(extra=[],mutate=false){
 const headers=['customerCode','customerName','customerAddress','updatedAt','password'],data=[['S970001','합성 같은건물 A','서울특별시 강남구 합성로 10',now,'DO_NOT_READ'],['S970002','합성 같은건물 B','서울 강남구 합성로 10',now,'DO_NOT_READ'],['S970003','합성 다른번지','서울 강남구 합성로 100',now,'DO_NOT_READ'],...extra],reads=[];let batches=0;
 const values=range=>{reads.push(range);if(range.endsWith('1:1'))return [headers];const m=range.match(/!([A-Z]+)(\d+):([A-Z]+)(\d+)$/);assert(m,range);assert.equal(m[1],m[3]);const col=m[1].charCodeAt(0)-65;assert(col<4,'private value column must never be read');return data.slice(+m[2]-2,+m[4]-1).map(r=>[r[col]]);};
 const context=vm.createContext({Date,Map,JSON,String,Number,Math,isFinite,PropertiesService:{getScriptProperties:()=>({getProperty:()=> 'SYNTHETIC_METADATA_SOURCE'})},Utilities:{DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},computeDigest:(_a,s)=>[...crypto.createHash('sha256').update(s).digest()]},protectedReaderProfile_:{},hubMapHttpRaise_:(c)=>{throw Error(c);},Sheets:{Spreadsheets:{get:()=>({sheets:[{properties:{title:'customers',gridProperties:{columnCount:5,rowCount:1000}}}]}),Values:{get:(_id,r)=>({values:values(r)}),batchGet:(_id,{ranges})=>{batches++;const result={valueRanges:ranges.map(r=>({range:r,values:values(r)}))};if(mutate&&batches===2)result.valueRanges[1].values[0][0]='2026-11-04T00:00:00Z';return result;}}}}});vm.runInContext(source,context);
 return {search:q=>JSON.parse(JSON.stringify(context.protectedReaderSearch_({q,limit:50}))),reads};
}
test('official province aliases/whitespace match one building, retaining separate customer identities',()=>{const f=fixture(),r=f.search('서울 강남구 합성로10');assert.equal(r.complete,true);assert.deepEqual(r.rows.map(x=>x.customerCode),['S970001','S970002']);assert(r.rows.every(x=>x.matchedBy==='ADDRESS'));assert(!JSON.stringify(r).includes('DO_NOT_READ'));assert(!JSON.stringify(r).includes('합성로'));});
test('full-address building number is not a prefix of a different building',()=>{assert.equal(fixture().search('서울특별시강남구합성로100').rows[0].customerCode,'S970003');assert.equal(fixture().search('서울 강남구 합성로 1').rows.length,0);});
test('current metadata revision changing mid-read cannot declare no matching customer',()=>assert.throws(()=>fixture([],true).search('없는 주소 55'),/SEARCH_SOURCE_CHANGED/));
test('conflicting current rows are withheld and absence is unverified',()=>{const r=fixture([['S970001','합성 같은건물 A','서울 강남구 다른로 90',now]]).search('서울 강남구 합성로10');assert.equal(r.complete,false);assert.equal(r.conflicts,1);assert.deepEqual(r.rows.map(x=>x.customerCode),['S970002']);});
test('search never reads memo/credential value columns and never returns a bulk source',()=>{const f=fixture();f.search('합성');assert(f.reads.length<15);assert(f.reads.every(r=>!r.includes('!E2')));assert.equal(f.search('()').rows.length,0);});
test('exact known customer remains selectable while the master is unavailable',async()=>{const result=await searchCustomerSummaries({query:'S970001',snapshot:{rows:[{customerCode:'S970001',customerName:'합성',lat:37,lng:127,password:'DO_NOT_RETURN',address:'DO_NOT_RETURN'}]},searchMaster:()=>assert.fail('unneeded source call')});assert.equal(result.data[0].lat,37);assert(!JSON.stringify(result).includes('DO_NOT_RETURN'));});
test('authenticated current address matches join by code without returning private addresses',async()=>{const f=fixture();const r=await searchCustomerSummaries({query:'서울 강남구 합성로10',snapshot:{rows:[{customerCode:'S970001',lat:37,lng:127}]},searchMaster:async q=>({ok:true,data:f.search(q)})});assert.equal(r.meta.customerMatchVerified,true);assert.equal(r.data.length,2);assert.equal(r.data[0].lat,37);assert.equal(r.data[1].lat,null);assert(!JSON.stringify(r).includes('합성로'));});
test('changed address hash cannot reuse a previously verified coordinate',async()=>{const f=fixture();const r=await searchCustomerSummaries({query:'서울 강남구 합성로10',snapshot:{rows:[{customerCode:'S970001',lat:37,lng:127,originalAddressHash:'f'.repeat(64)}]},searchMaster:async q=>({ok:true,data:f.search(q)})});const row=r.data.find(x=>x.customerCode==='S970001');assert.equal(row.lat,null);assert.equal(row.coordinateStatus,'CONFLICT');assert.equal(row.addressChanged,true);});
test('master failure does not break known names or certify unknown addresses',async()=>{const searchMaster=async()=>{throw Error('HUB_TIMEOUT');};const r=await searchCustomerSummaries({query:'합성',snapshot:{rows:[{customerCode:'S970001',customerName:'합성'}]},searchMaster});assert.equal(r.data.length,1);assert.equal(r.meta.customerMatchVerified,false);await assert.rejects(searchCustomerSummaries({query:'서울 미등록로 99',snapshot:{rows:[]},searchMaster}),/HUB_TIMEOUT/);});

test('a failed source lookup cannot substitute a nearby number or a different province', async () => {
 const snapshot={rows:[
  {customerCode:'S970001',address:'경기 광주시 합성로 560'},
  {customerCode:'S970002',address:'전남 광주시 합성로 56'}
 ]};
 const searchMaster=async()=>{throw Error('HUB_TIMEOUT');};
 await assert.rejects(searchCustomerSummaries({query:'경기 광주시 합성로 56',snapshot,searchMaster}),/HUB_TIMEOUT/);
 const matched=await searchCustomerSummaries({query:'경기도 광주시 합성로 560',snapshot,searchMaster});
 assert.deepEqual(matched.data.map(row=>[row.customerCode,row.matchedBy]),[['S970001','ADDRESS']]);
});

test('preparing a private address index coalesces callers and preserves exact matches', async () => {
 const rows=Array.from({length:130},(_,i)=>({customerCode:`S98${String(i).padStart(4,'0')}`,address:`서울 강남구 합성로 ${i+10}`}));
 const snapshot={rows,sourceGeneration:'a'.repeat(64)};
 const preparing=preparePreservedAddressIndex(snapshot);
 assert.equal(preparePreservedAddressIndex(snapshot),preparing);
 await preparing;
 const result=searchPreservedRegistry('서울특별시 강남구 합성로 139',snapshot);
 assert.deepEqual(result.data.map(row=>row.customerCode),['S980129']);
 assert.equal(result.data[0].address,undefined);
});

test('only a verified Stage batch can use preserved address matching without a current source request',async t=>{
 const app=express();let upstream=0;
 const rows=[{customerCode:'S970001',customerName:'합성 A',address:'서울특별시 강남구 합성로 10',lat:37,lng:127},
  {customerCode:'S970002',customerName:'합성 B',address:'서울 강남구 합성로 100',lat:37,lng:127}];
 mountPrivateCustomerSearch({app,allowPreservedBatch:true,
  requireStaff:(req,res,next)=>req.get('x-test-staff')==='1'?next():res.sendStatus(401),
  readSnapshot:async()=>({source:'STAGE_VERIFIED_REGISTRY',rows}),
  searchMaster:async()=>{upstream++;throw Error('HUB_TIMEOUT');}});
 const server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const query=(value,headers)=>fetch(`http://127.0.0.1:${server.address().port}/api/map-phase2b/private/customer-search`,
  {headers:{'x-map-customer-query':encodeURIComponent(value),...headers}});
 assert.equal((await query('서울 강남구 합성로10',{'x-map-search-scope':'new-area'})).status,401);
 const auth={'x-test-staff':'1','x-map-search-scope':'new-area'};
 const exact=await query('서울 강남구 합성로10',auth).then(r=>r.json());
 assert.deepEqual(exact.data.map(row=>row.customerCode),['S970001']);
 assert.equal(exact.data[0].address,undefined);
 assert.equal(exact.meta.customerMatchVerified,false);
 const none=await query('서울 강남구 합성로 1',auth).then(r=>r.json());
 assert.deepEqual(none.data,[]);
 assert.equal(none.meta.currentness,'PRESERVED_VALIDATION');
 assert.equal(upstream,0);
 assert.equal((await query('서울 강남구 없는로 3',{'x-test-staff':'1'})).status,503);
 assert.equal(upstream,1);
});
test('one-address lookup returns the same identities and points before the full index is built',async()=>{
 const {resolvePreservedAddressBatch}=await import('../src/privateCustomerSearch.js');
 const saved={rows:[
  {customerCode:'S970010',address:'충북 충주시 합성로 ７３ − １４',lat:37,lng:127},
  {customerCode:'S970011',address:'충북 충주시 합성로 73-14 (용산동)',lat:37,lng:127},
  {customerCode:'S970012',address:'충북 충주시 합성로 73-140',lat:37.2,lng:127},
  {customerCode:'S970013',address:'충북 충주시 새주소로 2',roadAddress:'충북 충주시 합성로 73-14',addressChanged:true},
 ]};
 const input=[['충청북도 충주시 합성로 73-14']];
 const cold=resolvePreservedAddressBatch(input,saved,null,{includeCustomers:true});
 assert.deepEqual(cold[0].customerCodes,['S970010','S970011']);
 assert.equal(cold[0].status,'STORED');
 await preparePreservedAddressIndex(saved);
 assert.deepEqual(resolvePreservedAddressBatch(input,saved,null,{includeCustomers:true}),cold);
});


test('targeted registration preserves exact ambiguity, verifies address version and omits unrelated/sensitive rows', async()=>{
 const version='a'.repeat(64), currentHash='b'.repeat(64), point={lat:37.1,lng:127.1};
 const active=(customerCode,address)=>({customerCode,basicAddress:address,customerName:'합성 '+customerCode,
   lifecycle:'ACTIVE',centerGroup:'osan',addressHash:currentHash,accessMemo:'DO_NOT_RETURN'});
 const same='경기 오산시 경기대로 10';
 const registry={ref:{version},lastSuccessAt:now,rows:[
  {...active('S16001',same),verifiedLocation:{...point,addressHash:currentHash}},
  {...active('S16002',same),verifiedLocation:{...point,addressHash:'e'.repeat(64)}},
  {...active('S16003',same),lifecycle:'DELETED'},
  active('S16004','경기 오산시 경기대로 100'),
  active('S16006','경기 오산시 궐동 1633번지'),
  active('S16007','경기 오산시 궐동 1633-1번지') ]};
 const snapshot={rows:[{customerCode:'S16003',address:same},{customerCode:'S16005',address:'경기 오산시 경기대로 11',password:'DO_NOT_RETURN'}]};
 const request={groups:[[same],['S16002'],['S16003'],['경기 오산시 경기대로 11'],['경기 오산시 경기대로 1'],
  ['경기도 오산시 궐동 1633'],['경기 오산시 궐동 1633-1'],['경기 오산시 궐동 163']]};
 const data=targetedRegisteredCustomers(request,registry,snapshot,version);
 assert.deepEqual(data.groups.map(g=>g.rows.map(r=>r.customerCode)),
  [['S16001','S16002'],['S16002'],[],['S16005'],[],['S16006'],['S16007'],[]]);
 assert.equal(data.groups[0].rows[0].lat,point.lat);
 assert.equal(data.groups[0].rows[1].lat,undefined);
 assert(!JSON.stringify(data).includes('DO_NOT_RETURN'));
 assert.equal(targetedRegisteredCustomers(request,registry,snapshot,'c'.repeat(64)),null);

 const app=express();let reads=0,checks=0,revokeOnResponse=false;
 const requireStaff=(req,res,next)=>{
  checks++;
  return req.get('x-test-staff')==='1'&&!(revokeOnResponse&&checks===2)?next():res.sendStatus(401);
 };
 mountMapStaffEntryGate(app,requireStaff);
 mountPrivateCustomerSearch({app,requireStaff,
  readKeywordRegistry:async()=>{reads++;return {registry,snapshot};}});
 const server=app.listen(0,'127.0.0.1');
 try {
  if(!server.listening)await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/map-phase2b/private/customer-search/targeted';
  const headers={'Content-Type':'application/json','x-map-known-registry':version};
  assert.equal((await fetch(url,{method:'POST',headers,body:JSON.stringify(request)})).status,401);
  assert.equal(reads,0);
  checks=0;
  const reply=await fetch(url,{method:'POST',headers:{...headers,'x-test-staff':'1'},body:JSON.stringify(request)});
  assert.equal(reply.status,200);
  assert.deepEqual((await reply.json()).data,data);
  assert.equal(reads,1);
  assert.equal(checks,2);
  checks=0;revokeOnResponse=true;
  const revoked=await fetch(url,{method:'POST',headers:{...headers,'x-test-staff':'1'},body:JSON.stringify(request)});
  assert.equal(revoked.status,401);
  assert.equal(checks,2);
 }finally{await new Promise(resolve=>server.close(resolve));}
});
