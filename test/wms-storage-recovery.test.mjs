import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {PRIMARY_ORIGIN,STAGE_ORIGIN,STAGE_SERVICE} from '../src/stageScope.js';
import {createStageWmsReleaseStore} from '../src/stageWmsExportIndex.js';

const hash=(value,algo='sha256')=>createHash(algo).update(value).digest('hex');
const preservation=JSON.stringify({schema:1,destination:PRIMARY_ORIGIN,legacyRegistryVerified:true,legacyRegistryUnconfirmed:0,
  legacyFixedUnconfirmed:0,stagePinsUnconfirmed:0,legacyRegistryChecked:1,legacyFixedChecked:1,
  ...Object.fromEntries(['operationsArchive','wmsArchive','legacySnapshotArchive','legacyAuthArchive','legacyPinsArchive','stagePinsArchive']
    .map(key=>[key,'a'.repeat(40)]))});
const env={RENDER_SERVICE_ID:STAGE_SERVICE,RENDER_EXTERNAL_URL:STAGE_ORIGIN,OPSMAP_PRIMARY_COLLECTOR_APPROVED:'1',
  OPSMAP_PRIMARY_CUTOVER_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN:'fixture-read',
  OPSMAP_PRIMARY_SYNC_OWNER:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN:'fixture-write',
  OPSMAP_PRIMARY_PRESERVATION_JSON:preservation,OPSMAP_PRIMARY_PRESERVATION_SHA256:hash(preservation),
  OPSMAP_STAGE_WMS_DISPATCH_EXPORT_APPROVED:'1',OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_REF:'d'.repeat(40),
  OPSMAP_STAGE_WMS_DISPATCH_EXPORT_ARCHIVE_KEY_B64:Buffer.alloc(32,1).toString('base64'),
  OPSMAP_STAGE_SYNC_WRITE_TOKEN:'fixture-write',OPSMAP_STAGE_WMS_DISPATCH_EXPORT_PUBLISH_APPROVED:'1',
  OPSMAP_STAGE_WMS_OFFICIAL_ROUND_PUBLISH_APPROVED:'1'};
const branch='stage/opsmap-wms-exports',commit='e'.repeat(40),old='a'.repeat(40);
for(const official of [false,true])test((official?'공식':'일반')+' WMS 색인 응답 유실 확인과 동일 CAS 보호',async()=>{
  const file='opsmap-stage/wms-dispatch-v1/'+(official?'official-round':'release')+'-index-v1.json';
  const refs=[],bodies=[];
  const store=createStageWmsReleaseStore({env,write:true,official,fetchImpl:async(input,options)=>{
    const url=new URL(input);
    if(url.pathname.endsWith('/freshon-cache'))return Response.json({private:true});
    if(url.pathname.endsWith('/git/ref/heads/'+branch))
      return Response.json({ref:'refs/heads/'+branch,object:{type:'commit',sha:commit}});
    if(!url.pathname.endsWith('/contents/'+file))return Response.json({}, {status:403});
    if(options.method==='PUT'){
      bodies.push(JSON.parse(options.body));
      return Response.json({}, {status:bodies.length===1?503:200});
    }
    refs.push(url.searchParams.get('ref'));
    const bytes=Buffer.from(bodies[0].content,'base64');
    const sha=official?hash(Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]),'sha1'):old;
    return Response.json({path:file,type:'file',sha});
  }});
  await store.writeIndex([],old);
  assert.deepEqual(refs,[commit,branch]);
  assert.equal(bodies.length,official?1:2);
  assert.equal(bodies[0].sha,old);
  assert.equal(bodies[0].branch,branch);
  assert.ok(bodies.every(b=>b.sha===old&&b.content===bodies[0].content));
});
