import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import test from 'node:test';

const source=readFileSync(new URL('../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8');
const work=source.slice(source.indexOf('function scheduleMapAddressWork('),source.indexOf('function deferMapAddressWork('));
const allowed=source.slice(source.indexOf('const liveAddressLocations=')).match(/enabled:(.*),\r?\n/)[1];

test('직원 지도는 검색 인덱스를 준비하되 등록 사업장 위치를 초기화나 선택으로 요청하지 않는다',()=>{
  let queued=0,indexed=0;
  const row={customerCode:'X1234',lat:null,lng:null,coordinateSearch:{}};
  const context={primaryStartup:true,dateReady:true,state:{map:{},currentRows:[row]},
    document:{hidden:false,body:{dataset:{mapStaffState:'authenticated'}}},
    window:{KAKAO_MAP_CONFIG:{allowExternalAddressLookup:true},MapManualPins:{verified:()=>true}},
    scheduleVisibleAddressRows:()=>queued++,prepareStageSearchIndex:()=>indexed++};
  const enabled=runInNewContext('('+allowed+')',context);
  const run=runInNewContext('('+work+')',context);
  for(const selected of [null,row,null]){
    context.state.selected=selected;
    run({advance:true});
    assert.equal(enabled(),false);
  }
  assert.equal(indexed,3);
  assert.equal(queued,0);
  context.primaryStartup=false;
  assert.equal(enabled(),true);
  run();
  assert.equal(queued,1);
});
