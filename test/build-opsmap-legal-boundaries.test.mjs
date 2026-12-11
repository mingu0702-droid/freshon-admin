import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {buildLegalBoundaryRelease} from '../scripts/build-opsmap-legal-boundaries.mjs';

const ring=[[127,37],[127.01,37],[127.01,37.01],[127,37]];
const inner=[[127.003,37.002],[127.004,37.002],[127.004,37.003],[127.003,37.002]];
const island=[[127.02,37],[127.025,37],[127.025,37.01],[127.02,37]];
const feature={type:'Feature',properties:{EMD_CD:'11680106'},geometry:{type:'MultiPolygon',coordinates:[[ring,inner],[island]]}};
const another={type:'Feature',properties:{EMD_CD:'4137010700'},geometry:{type:'Polygon',coordinates:[ring]}};
const proof={sourceDate:'2026-12-01',sourceSha256:'a'.repeat(64),codes:['1168010600','4137010700']};
function build(features,options={}) {
  return buildLegalBoundaryRelease({...proof,geojson:{type:'FeatureCollection',features},...options});
}

test('joins eight-digit geometric code to the verified exact legal code, preserving holes and islands',()=>{
  const a=build([another,feature]), b=build([feature,another]);
  assert.deepEqual(a,b);
  assert.equal(a.regions,2);
  const manifest=JSON.parse(a.manifest);
  assert.equal(manifest.kind,'LEGAL_EMD');
  assert.equal(manifest.sourceSha256,proof.sourceSha256);
  assert.deepEqual(manifest.shards.map(s=>s.file),['emd-11680-1.json','emd-41370-1.json']);
  const hashEntries=[...a.files].map(([file,body])=>[file,createHash('sha256').update(body).digest('hex')]);
  assert.equal(manifest.release,createHash('sha256').update(JSON.stringify(hashEntries)).digest('hex'));
  assert.notEqual(manifest.release,build([{...feature,geometry:{type:'Polygon',coordinates:[ring]}}]).release);
  const [dong]=JSON.parse(a.files.get(manifest.shards[0].file)).rows;
  assert.deepEqual(dong,{code:'1168010600',box:[127,37,127.025,37.01],rings:[ring,inner,island]});
});

test('rejects unknown, ambiguous, administrative-format, and retired legal codes',()=>{
  assert.throws(()=>build([feature,feature]),/CODE_JOIN/);
  assert.throws(()=>build([feature],{codes:['4137010700']}),/CODE_JOIN/);
  const invalid={...feature,properties:{EMD_CD:'1168069'}};
  assert.throws(()=>build([invalid]),/CODE_JOIN/);
  assert.throws(()=>build([feature],{codes:['1168010601']}),/CODE_LIST/);
  assert.throws(()=>build([feature],{sourceDate:'2026-02-30'}),/SOURCE/);
});

test('rejects unclosed, projected, degenerate, or oversize geometry without dropping vertices',()=>{
  const polygon=coordinates=>({...feature,geometry:{type:'Polygon',coordinates}});
  assert.throws(()=>build([polygon([ring.slice(0,-1).concat([[128,37]])])]),/OPEN_RING/);
  assert.throws(()=>build([polygon([ring.map(([x,y])=>[x*10000,y*10000])])]),/WGS84/);
  assert.throws(()=>build([polygon([[[127,37],[127.01,37],[127.02,37],[127,37]]])]),/DEGENERATE_RING/);
  const large=ring.flatMap(point=>new Array(20001).fill(point));
  assert.throws(()=>build([polygon([large])]),/OVERSIZED_GEOMETRY/);
});

test('accepts the new official Jeonnam-Gwangju legal province prefix',()=>{
  const feature12={...feature,properties:{EMD_CD:'1211010100'}};
  const [name]=build([feature12],{codes:['1211010100']}).files.keys();
  assert.match(name,/^emd-12110-1\.json$/);
});
