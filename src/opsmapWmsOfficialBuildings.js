import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {officialAddressKey,OFFICIAL_BUSINESS_SOURCE} from './opsmapOfficialAddressLookup.js';

const directory=new URL('./data/wms-official-buildings/',import.meta.url);
const manifestSha256='ad69f6f90236052ad41a8eeb4631d2d04dccb7a4bfc2f2227eb77d178e6fcd28';
const sha=value=>createHash('sha256').update(value).digest('hex');
const digest=/^[a-f0-9]{64}$/;
const approvedRegions=new Set(['서울특별시','경기도','인천광역시','강원특별자치도','충청남도','충청북도','대전광역시']);
const recordBytes=40;
const cacheLimit=8;

export function createWmsOfficialBuildingIndex({readFile=readFileSync,expected=manifestSha256}={}) {
  const raw=readFile(new URL('manifest.json',directory));
  if(!Buffer.isBuffer(raw)||raw.length>64*1024||sha(raw)!==expected)throw Error('WMS_BUILDING_MANIFEST_INTEGRITY');
  const manifest=JSON.parse(raw.toString('utf8'));
  if(manifest.schema!=='opsmap-wms-official-building-index-v1'||manifest.source!==OFFICIAL_BUSINESS_SOURCE||
    !digest.test(manifest.businessSha256||'')||!digest.test(manifest.postalSha256||'')||
    !Array.isArray(manifest.files)||!manifest.files.length||manifest.files.length>256||
    !Array.isArray(manifest.regions)||!manifest.regions.length||new Set(manifest.regions).size!==manifest.regions.length||
    manifest.regions.some(value=>!approvedRegions.has(value)))throw Error('WMS_BUILDING_MANIFEST_CONTRACT');
  const files=new Map();
  for(const {prefix,sha256,count} of manifest.files){
    if(!/^[a-f0-9]{2}$/.test(prefix||'')||!digest.test(sha256||'')||
      !Number.isSafeInteger(count)||count<1||count>5000||files.has(prefix))throw Error('WMS_BUILDING_MANIFEST_CONTRACT');
    files.set(prefix,{sha256,count});
  }
  const cached=new Map();
  function shard(prefix){
    if(cached.has(prefix)){
      const bytes=cached.get(prefix);
      cached.delete(prefix);
      cached.set(prefix,bytes);
      return bytes;
    }
    const file=files.get(prefix);
    if(!file)return null;
    let bytes=null;
    try {
      const candidate=readFile(new URL(prefix+'.bin',directory));
      if(Buffer.isBuffer(candidate)&&candidate.length===file.count*recordBytes&&sha(candidate)===file.sha256)bytes=candidate;
    } catch { /* The point is unavailable if its exact shard cannot be verified. */ }
    if(cached.size>=cacheLimit)cached.delete(cached.keys().next().value);
    cached.set(prefix,bytes);
    return bytes;
  }
  function resolveSha256(addressSha256){
    if(!digest.test(addressSha256||''))return null;
    const address=Buffer.from(addressSha256,'hex');
    const bytes=shard(addressSha256.slice(0,2));
    if(!bytes)return null;
    let low=0,high=bytes.length/recordBytes-1;
    while(low<=high){
      const index=Math.floor((low+high)/2), offset=index*recordBytes;
      const order=bytes.compare(address,0,32,offset,offset+32);
      if(order===0){
        const lat=bytes.readUInt32BE(offset+32)/1e6,lng=bytes.readUInt32BE(offset+36)/1e6;
        return lat>=33&&lat<=39.5&&lng>=124&&lng<=132?{lat,lng,addressSha256}:null;
      }
      if(order<0)low=index+1;else high=index-1;
    }
    return null;
  }
  return Object.freeze({resolveSha256,resolve(query){
    const key=officialAddressKey(query);
    return key&&manifest.regions.some(region=>key.startsWith(region)) ? resolveSha256(sha(key)) : null;
  }});
}
