import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {driverVehicle,createDriverContactReader,createDriverAssignmentReader} from '../src/privateDriverContact.js';
import {isDedicatedRoute} from '../public/opsmap/fixed-delivery-weekdays.mjs';

const script = readFileSync(new URL('../public/opsmap/map-driver-contact.js', import.meta.url),'utf8');
const base = {customerCode:'T123', context:'BASE', date:'2026-12-17'};
function fixture(wait = async () => {},hasBaseAssignment) {
  const target = {dataset:{}, replaceChildren(){this.textContent='';}, removeAttribute(){}};
  const window = {addEventListener(){}, MapFixedDeliveryWeekdays:{isDedicatedRoute}};
  const document = {body:{dataset:{mapStaffState:'authenticated'}}};
  runInNewContext(script, {window,document,URLSearchParams,AbortController});
  const requests = [];
  const contact = window.MapDriverContact.create({
    getTarget:()=>target, refreshMs:0,hasBaseAssignment,
    fetcher:async (url, options)=>{
      const context = Object.fromEntries(new URL(url,'https://example.invalid').searchParams);
      requests.push({context,signal:options.signal});
      await wait();
      return {ok:true,json:async()=>({ok:true,meta:{...context,state:'UNREGISTERED'}})};
    }
  });
  return {contact,target,requests};
}

test('정규 기사 조회는 서버가 처리하는 기준호차만 전송하고 주기 갱신에도 같은 조건을 적용한다', async()=>{
  for(const vehicle of ['오산신규','오산직송','오산보류','척12','_','123456','108','용17','척척12','101호','３４']) {
    const {contact,requests,target} = fixture();
    for(let i=0;i<3;i++) await contact.load({...base,vehicle});
    assert.equal(requests.length,driverVehicle(vehicle)?3:0);
    if(vehicle==='오산신규') assert.equal(target.dataset.state,'NO_REGULAR_ROUTE');
    if(vehicle==='오산직송') assert.equal(target.dataset.state,'DEDICATED');
    if(vehicle==='척12') assert.equal(target.dataset.state,'ASSIGNMENT_UNCONFIRMED');
  }
});

test('고객 전환 시 이전 요청을 취소하고 늦은 기사 응답을 버린다', async()=>{
  let release;
  const {contact,target,requests} = fixture(()=>new Promise(resolve=>{release=resolve;}));
  const first=contact.load({...base,vehicle:'108'});
  await contact.load({...base,customerCode:'T124',vehicle:'오산신규'});
  assert.equal(requests[0].signal.aborted,true);
  release();
  await first;
  assert.equal(requests.length,1);
  assert.equal(target.dataset.state,'NO_REGULAR_ROUTE');
});

test('일자별 배정기사 조회에 기준호차 필터를 적용하지 않는다', async()=>{
  const {contact,requests} = fixture();
  const dated={...base,context:'DATE_ROUTE',vehicle:'용12',deliveryId:'123',center:'osan'};
  await contact.load({...base,vehicle:'오산신규'});
  await contact.load(dated);
  assert.deepEqual(requests.map(x=>x.context),[dated]);
});

test('척은 당일 기준호차와 기사 원장의 동일 표기만 허용하며 다른 호차로 변환하지 않는다',async()=>{
  const {contact,requests}=fixture(undefined,(vehicle,date)=>vehicle==='척01'&&date===base.date);
  for(const vehicle of ['척1','척02','척01']) await contact.load({...base,vehicle});
  assert.deepEqual(requests.map(r=>r.context.vehicle),['척01']);
  const readAssignment=createDriverAssignmentReader({readBaseVehicles:async()=>({ok:true,data:[{
    customerCode:base.customerCode,baseVehicle:'척01',baseVehicleState:'VERIFIED_MASTER',
    baseVehicleVersion:'a'.repeat(64),baseVehicleSource:'FIXED_DISPATCH_PRIMARY',baseVehicleGroup:'osan'
  }]})});
  const read=createDriverContactReader({readAssignment,readDriverMaster:async()=>({sheetName:'검증용',
    vehicles:['1','척1','척척01','척01'].map(vehicle=>({vehicle,driverName:vehicle}))})});
  assert.equal((await read({...base,vehicle:'척01'})).data.driverName,'척01');
  for(const vehicle of ['1','척1','척척01'])await assert.rejects(read({...base,vehicle}),{status:409});
  await assert.rejects(read({...base,context:'DATE_ROUTE',vehicle:'척01'}),{status:400});
});
