import test from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createOperatingRegistrationView} from '../src/opsmapOperatingRegistrationView.js';
import {buildOperatingRegistryOverlay} from '../src/operatingRegistrationOverlay.js';
import {createStageNationalRegistryReader} from '../src/stageNationalRegistry.js';
import {customerRegistryAddressHash} from '../src/customerRegistry.js';
import {verifiedKeywordCustomerCodes,targetedRegisteredCustomers} from '../src/privateCustomerSearch.js';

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
