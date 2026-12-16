// SYNTHETIC ONLY. Never logs in, calls Delivery Admin, or reads operational data.
// R14_QA_TARGET_ROOT allows independent review against an integration worktree.
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root=resolve(process.env.R14_QA_TARGET_ROOT||fileURLToPath(new URL('..',import.meta.url)));
const load=path=>import(pathToFileURL(resolve(root,path)).href);
const {createOperationalPhotoMetadataReader}=await load('src/opsmapOperationalPhotos.js');
const identity={customerCode:'S990091',date:'2026-11-04',deliveryId:'990091'};
const task=(changes={})=>({id:identity.deliveryId,customer:{erpCode:identity.customerCode},carrier:{enteringDatedAt:identity.date+'T00:00:00+09:00'},taskAttachments:[{typeText:'냉장고 문은 잘 닫았나요?',images:[{url:'https://static.chabyulhwa.com/qa-synthetic.jpg?signature=SYNTHETIC_SECRET'}]}],...changes});
const observed=(rows,complete)=>Object.defineProperty(rows,'sourceObservation',{value:{complete,requestedDate:identity.date}});
test('SYNTHETIC: metadata requires affirmative completeness before declaring no records',async()=>{
  for(const rows of [[],observed([],undefined),observed([],false)]){
    const read=createOperationalPhotoMetadataReader({readTaskRows:async()=>rows});
    await assert.rejects(read(identity),{code:'SOURCE_UNAVAILABLE'});
  }
  assert.deepEqual(await createOperationalPhotoMetadataReader({readTaskRows:async()=>observed([],true)})(identity),[]);
});
test('SYNTHETIC: partial metadata can prove only the exact customer/date/task identity',async()=>{
  const read=createOperationalPhotoMetadataReader({readTaskRows:async()=>observed([task(),task({id:'990092',customer:{erpCode:'S990092'}})],false)});
  assert.deepEqual(await read(identity),[identity]);
  const wrongDate=createOperationalPhotoMetadataReader({readTaskRows:async()=>observed([task({carrier:{enteringDatedAt:'2026-11-03T00:00:00+09:00'}})],false)});
  await assert.rejects(wrongDate(identity),{code:'PHOTO_IDENTITY_UNVERIFIED'});
});
test('SYNTHETIC: malformed exact identities do not become empty-photo success',async()=>{
  for(const changes of [{id:'990091/../../1'},{id:undefined},{carrier:{}},{carrier:{enteringDatedAt:'2026-11-04T00:00:00'}}]){
    const read=createOperationalPhotoMetadataReader({readTaskRows:async()=>observed([task(changes)],true)});
    await assert.rejects(read(identity),{code:'PHOTO_IDENTITY_UNVERIFIED'});
  }
});
