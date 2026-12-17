import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {declaration} from './audit/ops17-search-snapshot.mjs';

test('대표좌표는 위치 확보에만 합산하고 고객코드와 센터, 주소 변경, 미연결 상태를 구분한다',()=>{
  const rows=['BUILDING','CAMPUS','ADDRESS_APPROXIMATE','ADDRESS_APPROXIMATE','BUILDING'].map((accuracy,i)=>({
    customerCode:'T'+i,customerName:'점포',centerGroup:i===1?'honam':'osan',coordinateAccuracy:accuracy,
    coordinateSource:'STAGE_REGISTERED_OFFICIAL',lat:i===4?null:36,lng:127,coordinateStatus:'CONFIRMED',
    originalAddressHash:'a'.repeat(64),currentAddressHash:(i===3?'b':'a').repeat(64),coordinateEvidence:'STAGE_REGISTRY_POINT'
  }));
  const state={mode:'BASE_60D',centerFilter:''};
  const c=vm.createContext({state,allStores:rows,registrationCounts:null,newAreaLocationsMemo:null,newAreaFullRegistry:null,
    searchNeighborhood:null,dateReady:true,newAreaLocality:null,nationalRegistryPublished:()=>true,archiveView:false,snapshotMeta:{sourceGeneration:'gen'},
    recentOperationsReport:{latest:new Map([...rows.map(r=>[r.customerCode,true]),['T5',true]])},
    MapPeriodUi:{spatialIndex:valid=>({valid,byCode:new Map(valid.map(r=>[r.customerCode,r]))}),areaMissingLocationEnvelope:()=>null},
    customerRegistry:{operatingOnly:()=>true,isRetired:()=>false},
    newAreaRegistryRows:()=>rows,newAreaSourceVersion:()=>1,nightOperatingRows:x=>x,registrationCenter:r=>r.centerGroup,
    hasVerifiedStageLocations:()=>true,decisionWindowReady:()=>true,stageRegistrationOnly:()=>true,usesNightDispatchOperating:()=>true});
  vm.runInContext(['hasMapCoordinates','hasVerifiedStageStorePoint','displayOnlyRepresentative','newAreaLocations','staffRegistrationScope'].map(n=>declaration(n)).join('\n'),c);
  const all=c.staffRegistrationScope();
  assert.deepEqual([all.operating,all.operatingVerified,all.operatingRepresentatives,all.operatingLocated,all.operatingUnlinked],[6,1,2,3,1]);
  assert.equal(c.newAreaLocations().locationRows.length,1);
  state.centerFilter='honam';
  assert.equal(c.staffRegistrationScope().operatingLocated,1);
  assert.equal(c.staffRegistrationScope().operatingVerified,0);
});
