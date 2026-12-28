import assert from 'node:assert/strict';
import {readProductionManualPinCustomer} from '../src/productionOpsmapCandidate.js';
import {coordinateAddressHash} from '../src/opsmap-abc/opsmapAutoCoordinates.js';
let pass=0;
const code='S999999',address='경기도 테스트시 테스트로 12',current={customerCode:code,address,source:'FRESHON_CUSTOMER',sourceBasis:'CURRENT_CUSTOMER_LOOKUP'};
const row={customerCode:code,customerName:'테스트 매장',basicAddress:address,addressHash:coordinateAddressHash(address),lifecycle:'ACTIVE'};
const scope=(rows=[row],codes=new Set([code]),version='v1')=>({codes,dispatchVersion:'v1',registry:{dispatchVersion:version,rows}});
const readers=(s=scope(),c=current)=>({readManualPinScope:async()=>s,readFreshonCurrentDetail:async()=>c,readPhase2bSnapshot:async()=>{throw Error('old snapshot');},readManualPinCustomer:async()=>{throw Error('old hub');}});
async function run(n,test){await test();pass++; console.log('PASS '+n);}
await run('registry read no legacy hub',async()=>assert.equal((await readProductionManualPinCustomer(readers(),code,{env:{}})).address,address));
await run('fresh exact address',async()=>assert.equal((await readProductionManualPinCustomer(readers(),code,{env:{},requireFresh:true})).source,'FRESHON_CUSTOMER_VERIFIED_AGAINST_OPERATING_REGISTRY'));
for(const [name,s,c] of [['missing code',scope([row],new Set()),current],['duplicate code',scope([row,row]),current],['inactive',scope([{...row,lifecycle:'DELETED'}]),current],['bad hash',scope([{...row,addressHash:'wrong'}]),current],['wrong dispatch version',scope([row],new Set([code]),'v2'),current],['changed current address',scope(),{...current,address:'다른 주소 13'}],['wrong current code',scope(),{...current,customerCode:'S999998'}],['wrong source',scope(),{...current,source:'CACHE'}],['wrong source basis',scope(),{...current,sourceBasis:'DATED_CUSTOMER_LOOKUP'}]])await run(name,async()=>assert.rejects(readProductionManualPinCustomer(readers(s,c),code,{env:{},requireFresh:true})));
await run('missing current reader fail closed',async()=>{let r=readers();delete r.readFreshonCurrentDetail;await assert.rejects(readProductionManualPinCustomer(r,code,{env:{},requireFresh:true}));});
await run('legacy read unchanged',async()=>assert.equal((await readProductionManualPinCustomer({readPhase2bSnapshot:async()=>({rows:[{customerCode:code,address}]})},code,{env:{}})).address,address));
console.log('TOTAL '+pass);
