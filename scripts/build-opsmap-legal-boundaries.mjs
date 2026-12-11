import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';

const schema='opsmap-legal-boundaries-v1';
const sourceUrl='https://www.data.go.kr/data/15029173/standard.do';
const provinces=new Set(['11','12','26','27','28','29','30','31','36','41','43','44','46','47','48','50','51','52']);
const legalCode=code=>typeof code==='string' && /^\d{8}00$/.test(code) &&
  provinces.has(code.slice(0,2)) && code.slice(2,5)!=='000' && code.slice(5,8)!=='000';
const exactDate=value=>typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(Date.parse(value)||0).toISOString().slice(0,10)===value;
const invalid=reason=>Error('LEGAL_BOUNDARY_IMPORT_'+reason);
const json=doc=>JSON.stringify(doc)+'\n';
const size=text=>Buffer.byteLength(text,'utf8');

function envelope(rows) {
  return rows.reduce((box,{box:row})=>[
    Math.min(box[0],row[0]),Math.min(box[1],row[1]),Math.max(box[2],row[2]),Math.max(box[3],row[3])
  ],[Infinity,Infinity,-Infinity,-Infinity]);
}

function geometryRings(geometry) {
  const polygons=geometry?.type==='Polygon'?[geometry.coordinates]:
    geometry?.type==='MultiPolygon'?geometry.coordinates:null;
  if (!Array.isArray(polygons) || !polygons.length || polygons.some(polygon=>!Array.isArray(polygon)||!polygon.length)) {
    throw invalid('GEOMETRY');
  }
  const rings=polygons.flat();
  const box=[Infinity,Infinity,-Infinity,-Infinity];
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length<4) throw invalid('RING');
    const first=ring[0], last=ring.at(-1);
    if (!Array.isArray(first)||!Array.isArray(last)||first[0]!==last[0]||first[1]!==last[1]) throw invalid('OPEN_RING');
    let twiceArea=0;
    for (const [index,point] of ring.entries()) {
      if (!Array.isArray(point)||point.length!==2) throw invalid('WGS84');
      const [x,y]=point;
      if (!Number.isFinite(x)||!Number.isFinite(y)||x<124||x>132||y<32||y>40) throw invalid('WGS84');
      box[0]=Math.min(box[0],x);
      box[1]=Math.min(box[1],y);
      box[2]=Math.max(box[2],x);
      box[3]=Math.max(box[3],y);
      if(index>0)twiceArea+=(ring[index-1][0]-first[0])*(y-first[1])-(x-first[0])*(ring[index-1][1]-first[1]);
    }
    if(twiceArea===0)throw invalid('DEGENERATE_RING');
  }
  return {rings,box};
}

function boundedGroups(rows,header) {
  const body=json({...header,rows});
  const vertices=rows.reduce((total,row)=>total+row.rings.reduce((count,ring)=>count+ring.length,0),0);
  if (rows.length<=400 && vertices<=80000 && size(body)<=2*1024*1024) return [{box:envelope(rows),body}];
  if (rows.length===1) throw invalid('OVERSIZED_GEOMETRY');
  const box=envelope(rows);
  const axis=(box[2]-box[0])*0.80 >= box[3]-box[1]?0:1;
  const ordered=[...rows].sort((a,b)=>(a.box[axis]+a.box[axis+2])-(b.box[axis]+b.box[axis+2])||a.code.localeCompare(b.code));
  const middle=Math.ceil(ordered.length/2);
  return [...boundedGroups(ordered.slice(0,middle),header),...boundedGroups(ordered.slice(middle),header)];
}

export function buildLegalBoundaryRelease({geojson,codes,sourceDate,sourceSha256,codeField='EMD_CD'}) {
  if (!exactDate(sourceDate) || !/^[a-f\d]{64}$/.test(sourceSha256??'') ||
      !['EMD_CD','emd_cd'].includes(codeField)) throw invalid('SOURCE');
  if (!Array.isArray(codes) || !codes.length || codes.some(code=>!legalCode(code)) ||
      new Set(codes).size!==codes.length) throw invalid('CODE_LIST');
  if (geojson?.type!=='FeatureCollection' || !Array.isArray(geojson.features) ||
      !geojson.features.length || geojson.features.length>10000 || geojson.crs!==undefined) throw invalid('GEOJSON');
  const allowed=new Set(codes), seen=new Set(), groups=new Map();
  for (const feature of geojson.features) {
    const original=feature?.properties?.[codeField];
    const code=typeof original==='string' && /^\d{8}$/.test(original)?original+'00':original;
    if (feature?.type!=='Feature' || !legalCode(code) || !allowed.has(code) || seen.has(code)) throw invalid('CODE_JOIN');
    seen.add(code);
    const division=code.slice(0,5);
    if (!groups.has(division)) groups.set(division,[]);
    groups.get(division).push({code,...geometryRings(feature.geometry)});
  }
  const header={schema,kind:'LEGAL_EMD',sourceDate};
  const files=new Map(), shards=[];
  for (const [division,rows] of [...groups].sort(([a],[b])=>a.localeCompare(b))) {
    rows.sort((a,b)=>a.code.localeCompare(b.code));
    const generated=boundedGroups(rows,header);
    for (const [index,{box,body}] of generated.entries()) {
      const file='emd-'+division+'-'+String(index+1)+'.json';
      files.set(file,body);
      shards.push({file,box,bytes:size(body)});
    }
  }
  const release=createHash('sha256').update(JSON.stringify([...files].map(([file,body])=>
    [file,createHash('sha256').update(body).digest('hex')]))).digest('hex');
  const manifest=json({...header,state:'VERIFIED',release,source:'국토교통부 전국법정구역(읍면동)정보표준데이터',
    sourceUrl,license:'KOGL-1',sourceSha256,shards});
  if (shards.length>500 || size(manifest)>96*1024) throw invalid('OVERSIZED_RELEASE');
  return {manifest,files,release,regions:seen.size};
}

async function sha256File(file) {
  const hash=createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

async function main() {
  const [geometryPath,codesPath,originalZip,expectedSha,sourceDate,destination,codeField]=process.argv.slice(2);
  if (!destination || !originalZip?.toLowerCase().endsWith('.zip') ||
      !/^[a-f\d]{64}$/.test(expectedSha??'')) throw invalid('ARGUMENTS');
  if (await sha256File(originalZip)!==expectedSha) throw invalid('ZIP_SHA256');
  const [geometry,codes]=await Promise.all([readFile(geometryPath),readFile(codesPath)]);
  const {manifest,files,release,regions}=buildLegalBoundaryRelease({geojson:JSON.parse(geometry.toString('utf8')),codes:JSON.parse(codes.toString('utf8')),
    sourceDate,sourceSha256:expectedSha,codeField});
  // The target must be new. The manifest is published only once all its referenced files exist.
  await mkdir(destination);
  const releaseDir=join(destination,release);
  await mkdir(releaseDir);
  for (const [file,body] of files) await writeFile(join(releaseDir,file),body,{flag:'wx'});
  const provenance={geometrySha256:createHash('sha256').update(geometry).digest('hex'),
    activeCodesSha256:createHash('sha256').update(codes).digest('hex')};
  await writeFile(join(destination,'manifest.json'),json({...JSON.parse(manifest),...provenance}),{flag:'wx'});
  console.info(JSON.stringify({regions,shards:files.size,sourceDate,sourceSha256:expectedSha}));
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main().catch(error=>{
  console.error(/^LEGAL_BOUNDARY_IMPORT_[A-Z0-9_]+$/.test(error?.message)?error.message:'LEGAL_BOUNDARY_IMPORT_FAILED');
  process.exitCode=1;
});
