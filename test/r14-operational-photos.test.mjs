import test from 'node:test';
import assert from 'node:assert/strict';
import {createOperationalPhotoMetadataReader} from '../src/opsmapOperationalPhotos.js';

const record = {customerCode:'S990001', date:'2026-11-04', deliveryId:'990001'};
const task = (id=record.deliveryId, code=record.customerCode) => ({id,customer:{erpCode:code},carrier:{enteringDatedAt:record.date+'T00:00:00+09:00'},taskAttachments:[
  {typeText:'냉장고 문은 잘 닫았나요?',images:[{url:'https://static.chabyulhwa.com/synthetic-fridge.jpg'}]},
  {typeText:'매장 출입문은 잘 잠궜나요?',images:[{url:'https://static.chabyulhwa.com/synthetic-door.jpg'}]}
]});
test('metadata rejects malformed selected identities and filters other customers/dates without scanning',async()=>{
  let count=0;const read=createOperationalPhotoMetadataReader({readTaskRows:async date=>{count++;assert.equal(date,record.date);return [task(),task('990002','S990002')];}});
  assert.deepEqual(await read(record),[record]);assert.equal(count,1);
  assert.deepEqual(await read(record),[record]);assert.equal(count,1);
  await assert.rejects(read({...record,date:'2026-02-30'}),{code:'INVALID_DATE'});assert.equal(count,1);
  const partial=[];Object.defineProperty(partial,'sourceObservation',{value:{complete:false}});
  await assert.rejects(createOperationalPhotoMetadataReader({readTaskRows:async()=>partial})(record),{code:'SOURCE_UNAVAILABLE'});
});
