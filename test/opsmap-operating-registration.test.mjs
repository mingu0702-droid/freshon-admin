import test from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import '../public/opsmap/map-period-ui.js';
import '../public/opsmap/phase2b-ui-helpers.js';
import express from 'express';
import {createOperatingRegistrationView} from '../src/opsmapOperatingRegistrationView.js';
import {buildOperatingRegistryOverlay} from '../src/operatingRegistrationOverlay.js';
import {createStageNationalRegistryReader} from '../src/stageNationalRegistry.js';
import {customerRegistryAddressHash} from '../src/customerRegistry.js';
import {mountPrivateCustomerSearch,verifiedKeywordCustomerCodes,targetedRegisteredCustomers} from '../src/privateCustomerSearch.js';

const day='2026-12-11T07:00:00+09:00';
const row=(customerCode,customerName)=>({customerCode,customerName,centerGroup:'osan',lifecycle:'ACTIVE',
  basicAddress:'경기 오산시 성호대로 1',addressHash:customerRegistryAddressHash('경기 오산시 성호대로 1'),
  sourceUpdatedAt:day});

test('operating views remove an exited registration from both the address and customer search inputs',async()=>{
  const keep=row('S10001','운영매장'), exit=row('S10002','이탈매장');
  const registry={ref:{version:'a'.repeat(64),count:2,checkedAt:day},lastSuccessAt:day,rows:[keep,exit]};
  let report={complete:true,verifiedScopes:270,version:'b'.repeat(64),rows:[[keep.customerCode],[exit.customerCode]]};
  const view=createOperatingRegistrationView({readRegistry:async()=>registry,readDispatch:async()=>report});
  const snapshot={rows:[{...keep,address:keep.basicAddress},{...exit,address:'경기 오산시 경기대로 199'}]};
  const first=await view.read();
  report={...report,version:'c'.repeat(64),rows:[[keep.customerCode]]};
  const next=await view.read();
  const scoped=view.filterSnapshot(snapshot,next);
  assert.notEqual(next.registry.ref.version,first.registry.ref.version);
  assert.equal(next.registry.ref.count,1);
  assert.deepEqual(verifiedKeywordCustomerCodes('이탈매장',next.registry,scoped,next.registry.ref.version).customerCodes,[]);
  const {groups}=targetedRegisteredCustomers({groups:[['S10002'],['경기 오산시 경기대로 199']]},next.registry,scoped,next.registry.ref.version);
  assert.ok(groups.every(group=>group.rows.length===0));
  assert.equal(snapshot.rows.length,2);
  assert.equal(registry.rows.length,2);
});

test('primary reader verifies compact registration objects and keeps the postal archive version available',async()=>{
  const key=Buffer.alloc(32,13), objects=new Map(), reads=[];
  function persist(data){
    const bytes=Buffer.from(JSON.stringify(data)),version=createHash('sha256').update(bytes).digest('hex');
    const nonce=Buffer.alloc(12,objects.size+1),cipher=createCipheriv('aes-256-gcm',key,nonce);
    cipher.setAAD(Buffer.from('opsmap-stage/stage-national-registry-v1'));
    const packed=Buffer.concat([nonce,cipher.update(gzipSync(bytes)),cipher.final(),cipher.getAuthTag()]).toString('base64');
    objects.set(version,{version,packed});
    return version;
  }
  const keep=row('S10001','기존매장'), addition=row('S10002','신규매장');
  const baseRows=[keep], baseVersion=persist(baseRows), dispatchVersion='d'.repeat(64);
  const overlay=buildOperatingRegistryOverlay({baseVersion,dispatchVersion,baseRows,rows:[keep,addition],
    operatingCodes:new Set([addition.customerCode])});
  const current={version:baseVersion,count:1,checkedAt:day};
  const operating={version:persist(overlay),count:2,checkedAt:day,baseVersion,dispatchVersion,
    publishedAt:day,incrementalThrough:'2026-12-11T06:45:00+09:00'};
  const store={key,readHead:async()=>({sha:'a'.repeat(40),
    value:{schema:1,current,previous:null,lastSuccessAt:day,attempt:null,operating}}),
    async readObject(version){reads.push(version);return objects.get(version);}};
  const reader=createStageNationalRegistryReader({store});
  assert.deepEqual((await reader.read()).rows.map(row=>row.customerCode),['S10001','S10002']);
  assert.equal((await reader.readArchive()).ref.version,baseVersion);
  assert.deepEqual(reads,[operating.version,baseVersion]);
});

test('the staff operating endpoint returns a verified empty result for an exited code and address',async t=>{
  const included=row('S10001','운영매장');
  const registry={ref:{version:'a'.repeat(64)},lastSuccessAt:day,rows:[included]};
  const app=express();
  mountPrivateCustomerSearch({app,operatingOnly:true,
    requireStaff:(req,res,next)=>req.get('x-test-staff')==='1'?next():res.sendStatus(401),
    readKeywordRegistry:()=>({registry,snapshot:{rows:[]}}),
    searchMaster:()=>assert.fail('scoped search must stay on the verified publication')});
  const server=await new Promise(resolve=>{const listener=app.listen(0,'127.0.0.1',()=>resolve(listener));});
  t.after(()=>{server.closeAllConnections();server.close();});
  const lookup=(query,scope)=>fetch(`http://127.0.0.1:${server.address().port}/api/map-phase2b/private/customer-search`,{
    headers:{'x-test-staff':'1','x-map-customer-query':encodeURIComponent(query),...(scope&&{'x-map-search-scope':scope})}});
  for(const [query,scope,expected] of [['S10002',null,[]],['경기 오산시 경기대로 199','new-area',[]],
    ['S10001',null,['S10001']],[included.basicAddress,null,['S10001']]]){
    const response=await lookup(query,scope);
    assert.equal(response.status,200);
    const result=await response.json();
    assert.equal(result.meta.complete,true);
    assert.deepEqual(result.data.map(item=>item.customerCode),expected);
  }
});

function mapRuntimeFunctions(names) {
  const text=readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
  return names.map(name=>{
    const start=text.search(new RegExp('^  (?:async )?function '+name+'\\(','m'));
    assert(start>=0,name);
    const end=text.indexOf('\n  }\n',start);
    assert(end>=0,name);
    return text.slice(start,end+5);
  }).join('\n');
}

test('the staff controller ends normal, absent and out-of-90 code searches on the pinned result',async()=>{
  const normal='S10001',absent='S99999',exited='S10002',version='a'.repeat(64);
  const active=[row(normal,'운영매장')];
  const registry={ref:{version},lastSuccessAt:day,rows:active};
  const requests=[],results=[],statuses=[];
  const state={searchRequestId:1,mode:'BASE_60D'};
  const context={state,primaryStartup:false,window:{},searchIndex:null,snapshotMeta:null,snapshotRetryAfter:0,
    normalizeSearchText:x=>x,unifiedAddressQuery:()=>false,stageAddressBatchEnabled:()=>false,
    searchIndexCurrent:()=>true,findStoredSearchRows:async()=>[],
    customerRegistry:{currentVersion:()=>version,operatingOnly:()=>true},currentSearchStore:()=>null,
    setSearchState:text=>statuses.push(text),renderResults:rows=>results.push(...rows.map(row=>row.customerCode)),
    fetchJson:async(url,options)=>{
      requests.push(url);
      const data=targetedRegisteredCustomers(JSON.parse(options.body),registry,{rows:[]},options.headers['x-map-known-registry']);
      return {data};
    },
    searchExternalAddress:()=>assert.fail('a customer-code miss must not reach other providers')};
  runInNewContext(mapRuntimeFunctions(['targetedSearchRow','lookupTargetedCustomers','executePeriodSearch']),context);
  const trace={count(){},mark(){},finish(){}};
  for(const query of [normal,absent,exited,exited]){
    await context.executePeriodSearch(query,trace,state.searchRequestId,new AbortController());
  }
  assert.deepEqual(results,[normal]);
  assert.equal(new Set(statuses.slice(1)).size,1);
  assert.equal(statuses.length,4);
  assert.deepEqual(requests,Array(4).fill('/api/map-phase2b/private/customer-search/targeted'));
});

test('thirteen distinct address misses are composed into two protected bundle requests',async()=>{
  const calls=[],timings=[];
  const makeAddress=index=>'서울 종로구 합성로 '+(10+index);
  const context={performance,TextEncoder,window:{KAKAO_MAP_CONFIG:{allowExternalPlaceLookup:false}},
    unifiedAddressQuery:()=>true,interactiveProviderPoint:({rows})=>rows[0],
    fetchJson:async(url,{body})=>{
      const {areaBatch}=JSON.parse(body);
      calls.push({url,count:areaBatch.length});
      return {ok:true,requests:areaBatch.length,rows:areaBatch.map(({addresses})=>({
        mode:'address',data:{status:'EXACT',documents:[{address:addresses[0]}]}
      }))};
    }};
  runInNewContext(mapRuntimeFunctions(['areaProviderPlan','areaAddressChunks','areaAddressTransport','areaProviderResult','preloadAreaAddresses']),context);
  const input=Array.from({length:13},(_,index)=>({address:makeAddress(index),queries:[makeAddress(index)]}));
  const lookup=context.preloadAreaAddresses(input,new AbortController().signal,1,(_ms,requests)=>timings.push(requests));
  const results=await Promise.all(input.map(({address,queries})=>lookup(address,queries)));
  assert.deepEqual(results.map(result=>result.address),input.map(row=>row.address));
  assert.deepEqual(calls.map(call=>call.count),[12,1]);
  assert.deepEqual(timings,[12,1]);
  assert(calls.every(call=>call.url==='/api/map-phase2b/private/address-lookup'));
});

test('new-area verification revisits only unresolved nearby stores and retains all other proof gaps',async()=>{
  const MapPeriodUi=globalThis.MapPeriodUi, Phase2bUi=globalThis.Phase2bUi;
  const near={customerCode:'S10001',lat:37.5,lng:127.003};
  const outside={customerCode:'S10002',lat:37.5,lng:127.022};
  const unresolved={customerCode:'S10003'};
  const existing={customerCode:'S10004',lat:37.51,lng:127.003};
  const box=[127,37.498,127.024,37.502], distantBox=[128,37.8,128.01,37.81];
  const origin={address:'서울 합성로 1',originalAddress:'서울 합성로 1',lat:37.5,lng:127.0,
    lookupStatus:'SUCCESS',coordinateSource:'OFFICIAL_PUBLIC_BUILDING',resolvedAddress:'합성 실제 기준 주소',
    decision:'검토',locationReviewGaps:{nearbyUnlocated:3}};
  const evidence={locationRows:[existing],locationIndex:MapPeriodUi.spatialIndex([existing]),dispatchFacts:new Map(),dispatchFor:()=>null,
    localCoverage:{dispatchComplete:true,missingEnvelopes:new Map([[box,3],[distantBox,1]]),unlocatedRegion:0},
    unlocatedStores:new Map([... [near,outside,unresolved].map(store=>[store.customerCode,{registered:{...store,address:'합성 등록 주소'},box}]),
      ['S10005',{registered:{customerCode:'S10005',address:'먼 등록 주소'},box:distantBox}]])};
  const asked=[];
  let recovered=[];
  const context={MapPeriodUi,Phase2bUi,newAreaWorkflow:'area',state:{rangeStart:'2026-09-12',rangeEnd:'2026-12-10'},
    window:{},legacyException:()=>'',facilityReview:()=>'',newAreaCoordinate:x=>x,usesNightDispatchOperating:()=>true,
    distanceKm:Phase2bUi.distanceKm,
    confirmDecisionStoreLocations:async candidates=>{
      asked.push([...candidates.keys()]);
      const located=new Map(recovered.map(row=>[row.customerCode,row]));
      const checked=new Map([...candidates.keys()].map(code=>[code,located.has(code)?'공식 좌표 확인':'공식 자료에 일치 주소 없음']));
      return {checked,located,verifiedLocations:{index:MapPeriodUi.spatialIndex([existing,...located.values()]),codes:located}};
    }};
  runInNewContext(mapRuntimeFunctions(['areaLocationState','administrativeReference','areaBoundaryCheck',
    'newAreaDispatchFacts','displayOnlyRepresentative','judgeNewAreaPoint','confirmNewAreaStoreLocations']),context);
  const signal=new AbortController().signal, batch={evidence};
  const previous=[origin,origin,{...origin,decision:'O',locationReviewGaps:undefined}];
  recovered=[outside];
  const stillReview=await context.confirmNewAreaStoreLocations([0,1,2],previous,batch,signal,1,()=>true);
  assert.deepEqual(asked,[['S10001','S10002','S10003']]);
  assert.equal(stillReview.get(0).decision,'검토');
  assert.equal(stillReview.get(0).locationReviewGaps.nearbyUnlocated,2);
  assert.match(stillReview.get(0).reason,/S10001 공식 자료에 일치 주소 없음/);
  assert.match(stillReview.get(0).reason,/S10003 공식 자료에 일치 주소 없음/);
  assert.doesNotMatch(stillReview.get(0).reason,/S10002|S10005/);
  assert.equal(stillReview.has(2),false);
  recovered=[outside,near];
  // An O still needs location evidence while a nearby store could extend the delivery week.
  const partial=await context.confirmNewAreaStoreLocations([0],previous,batch,signal,2,()=>true);
  assert.equal(partial.get(0).decision,'O');
  assert.equal(partial.get(0).nearestStoreCode,near.customerCode);
  assert.equal(partial.get(0).fixedNearbyWeekdays.length,0);
  assert.equal(partial.get(0).locationReviewGaps.nearbyUnlocated,1);
  recovered=[outside,near,{...unresolved,lat:37.5,lng:127.021}];
  const proven=await context.confirmNewAreaStoreLocations([0],[partial.get(0)],batch,signal,3,()=>true);
  assert.equal(proven.get(0).decision,'O');
  assert.equal(proven.get(0).nearestStoreCode,near.customerCode);
  assert.equal(proven.get(0).resolvedAddress,origin.resolvedAddress);
  assert.equal(proven.get(0).locationReviewGaps,undefined);
  assert.equal(previous[0].decision,'검토');
  recovered=[outside,{...near,lng:127.020},{...unresolved,lat:37.5,lng:127.021}];
  const outsideOnly=await context.confirmNewAreaStoreLocations([0],previous,batch,signal,4,()=>true);
  assert.equal(outsideOnly.get(0).decision,'X');
  const unbounded={...batch,evidence:{...evidence,localCoverage:{...evidence.localCoverage,unlocatedRegion:1}}};
  const hold=await context.confirmNewAreaStoreLocations([0],previous,unbounded,signal,5,()=>true);
  assert.equal(hold.get(0).decision,'검토');
  assert.equal(hold.get(0).locationReviewGaps.unlocatedRegion,1);
  assert.equal(await context.confirmNewAreaStoreLocations([0],previous,batch,signal,6,()=>false),undefined);
});

test('logistics batches four aliases without repeating a query shared by different plans',async()=>{
  const calls=[];
  const names=['primary','old','road','lot'].map(name=>'서울 합성 '+name);
  const exact=names[3], terminal=names[2]+' 불일치';
  const context={performance,TextEncoder,window:{KAKAO_MAP_CONFIG:{allowExternalPlaceLookup:true}},
    unifiedAddressQuery:()=>true,interactiveProviderPoint:({rows})=>rows[0],NewAreaRequests:{stopsExternal:()=>false},
    fetchJson:async(_url,{body})=>{
      const {areaBatch}=JSON.parse(body);
      const keys=areaBatch.map(({addresses,place})=>addresses[0]||place);
      assert(areaBatch.every(plan=>plan.addresses.length<=1));
      calls.push(keys);
      const rows=keys.map(query=>query===exact?{mode:'address',data:{status:'OK',documents:[{address:query}]}}:
        query===terminal?{mode:'address',data:{status:'ZERO_RESULT',resolution:{kind:'ADDRESS_OR_COORDINATE_MISMATCH'}}}:null);
      return {ok:true,requests:keys.length,rows};
    }};
  runInNewContext(mapRuntimeFunctions(['areaProviderPlan','areaAddressChunks','areaAddressTransport',
    'areaProviderResult','preloadLogisticsAddresses']),context);
  const a={address:names[0],queries:names};
  const b={address:names[1],queries:[names[1],names[2],exact]};
  const c={address:terminal,queries:[terminal,exact]};
  const lookup=context.preloadLogisticsAddresses([a,b,a,c],new AbortController().signal,1,()=>{},()=>true);
  const result=await Promise.allSettled([a,b,a,c].map(({address,queries})=>lookup(address,queries)));
  assert.deepEqual(result.slice(0,3).map(item=>item.value.address),[exact,exact,exact]);
  assert.equal(result[3].reason.code,'GEOCODER_ADDRESS_MISMATCH');
  assert.deepEqual(calls.flat(),[names[0],names[1],terminal,names[2],exact]);
});

test('logistics stops later protected chunks and fallback after a quota rejection',async()=>{
  let requests=0;
  const context={performance,TextEncoder,window:{KAKAO_MAP_CONFIG:{allowExternalPlaceLookup:true}},
    unifiedAddressQuery:()=>true,NewAreaRequests:{stopsExternal:()=>false},
    fetchJson:async(_url,{body})=>{
      const {areaBatch}=JSON.parse(body);
      requests++;
      assert.equal(areaBatch.length,12);
      const rows=Array(areaBatch.length).fill(null);
      rows[1]={error:'GEOCODE_DAILY_LIMIT',status:429};
      return {ok:true,requests:2,rows};
    }};
  runInNewContext(mapRuntimeFunctions(['areaProviderPlan','areaAddressChunks','areaAddressTransport',
    'areaProviderResult','preloadLogisticsAddresses']),context);
  const input=Array.from({length:13},(_,index)=>{
    const address='서울 종로구 합성로 '+index;
    return {address,queries:[address]};
  });
  const lookup=context.preloadLogisticsAddresses(input,new AbortController().signal,1,()=>{},()=>true);
  const results=await Promise.allSettled(input.map(({address,queries})=>lookup(address,queries)));
  assert.equal(requests,1);
  assert(results.every(result=>result.reason?.code==='GEOCODE_DAILY_LIMIT'));
});

test('malformed protected address responses fail every pending plan with a safe error',async()=>{
  let requests=0;
  const context={performance,TextEncoder,window:{KAKAO_MAP_CONFIG:{allowExternalPlaceLookup:true}},unifiedAddressQuery:()=>true,
    fetchJson:async()=>{requests++;return {ok:true,requests:0,rows:{invalid:true}};}};
  runInNewContext(mapRuntimeFunctions(['areaProviderPlan','areaAddressChunks','areaAddressTransport',
    'areaProviderResult','preloadLogisticsAddresses']),context);
  const inputs=Array.from({length:13},(_,index)=>{
    const address='서울 종로구 합성로 '+index;
    return {address,queries:[address]};
  });
  const lookup=context.preloadLogisticsAddresses(inputs,new AbortController().signal,1,()=>{},()=>true);
  const settled=await Promise.allSettled(inputs.map(({address,queries})=>lookup(address,queries)));
  assert.equal(requests,1);
  assert(settled.every(item=>item.reason?.code==='GEOCODER_FAILED'));
});

test('logistics registration setup packs 292 groups and bounds UTF-8 body bytes',()=>{
  const context={TextEncoder};
  runInNewContext(mapRuntimeFunctions(['logisticsRegistrationChunks']),context);
  const groups=Array.from({length:292},(_,index)=>['서울 종로구 합성로 '+index]);
  const normal=context.logisticsRegistrationChunks(groups,queries=>queries);
  assert.deepEqual(Array.from(normal,chunk=>chunk.length),[100,100,92]);
  assert.deepEqual(Array.from(normal).flatMap(chunk=>Array.from(chunk,item=>item.item)),groups);
  const long=Array.from({length:100},(_,index)=>Array.from({length:6},(_,part)=>'가'.repeat(190)+index+'-'+part));
  const bounded=context.logisticsRegistrationChunks(long,queries=>queries);
  assert(bounded.length>1);
  for(const chunk of bounded){
    assert(new TextEncoder().encode(JSON.stringify({groups:chunk.map(row=>row.queries)})).length<=120*1024);
  }
  assert.deepEqual(Array.from(bounded).flatMap(chunk=>Array.from(chunk,item=>item.item)),long);
});
