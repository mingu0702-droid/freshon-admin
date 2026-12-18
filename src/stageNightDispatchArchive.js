import {createCipheriv,createDecipheriv,createHash,hkdfSync,randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {gzip,gunzip} from 'node:zlib';
import {createPrivateGithubJsonStore} from './fixedVehicleStore.js';
import {datesFor,isDay} from './shadowCoverage/coverageFiles.js';
import {opsmapArchiveSite,opsmapArchiveWriteApproved} from './stageScope.js';

export const nightDispatchCenters=Object.freeze(['osan','yeongnam','honam']);
export const nightDispatchBaselineFrom='2026-08-28';
export const nightDispatchBaselineEnd='2026-11-25';
const baselineFile='recent-operations-v1/night-dispatch-baseline-2026-11-25.json';
const checkpointFile='recent-operations-v1/night-dispatch-checkpoint.json';
const stamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const hash=/^[a-f0-9]{64}$/;
const zip=promisify(gzip),unzip=promisify(gunzip);
const dayMs=86_400_000;
const fail=(code='ARCHIVE_INVALID')=>Object.assign(Error('NIGHT_DISPATCH_'+code),{code:'NIGHT_DISPATCH_'+code});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const archiveFile=date=>'recent-operations-v1/night-dispatch-'+date+'.json';
const context=Buffer.from('opsmap-night-dispatch-v1');
const maxPack=4*1024*1024;
const maxDayPack=256*1024;
const minRoute=/^[0-9A-Za-z가-힣 _().·/-]{1,24}$/u;
const scopeKey=({date,centerKey})=>date+':'+centerKey;
const untracked={through:nightDispatchBaselineEnd,pending:[]};
const recoverScopeLimit=2;
// A calendar rule permits corroboration, never a synthetic zero.
const sunday=date=>new Date(date+'T00:00:00Z').getUTCDay()===0;
const sundayProofs=new WeakSet();
function canSealToday(scope,date){
  return scope.state==='ZERO_VERIFIED'?sunday(date):
    scope.state==='VERIFIED'&&scope.rows.some(([,vehicles])=>vehicles.some(vehicle=>vehicle!=='미배정'));
}

function normalizeCheckpoint(value){
  const {through,pending}=value??{};
  if(value?.version!==1||!isDay(through)||through<nightDispatchBaselineEnd||
      !Array.isArray(pending)||pending.length>90*nightDispatchCenters.length)throw fail('CHECKPOINT_INVALID');
  const start=datesFor(through,90)[0],seen=new Set();
  const entries=pending.map(({date,centerKey,attemptedOn})=>{
    const scope={date,centerKey,attemptedOn};
    const key=scopeKey(scope);
    if(!isDay(date)||date<=nightDispatchBaselineEnd||date<start||date>through||
        !nightDispatchCenters.includes(centerKey)||seen.has(key)||
        attemptedOn!==null&&(!isDay(attemptedOn)||attemptedOn<date||attemptedOn>through))throw fail('CHECKPOINT_INVALID');
    seen.add(key);
    return scope;
  }).sort((a,b)=>scopeKey(a).localeCompare(scopeKey(b)));
  return {version:1,through,pending:entries};
}

export function nightDispatchRow({customerCode,vehicles}={}) {
  if(typeof customerCode!=='string'||!/^[A-Z]\d{1,20}$/.test(customerCode)||
      !Array.isArray(vehicles)||!vehicles.length||vehicles.length>30||
      vehicles.some((v,i)=>typeof v!=='string'||!minRoute.test(v)||!/[0-9A-Za-z가-힣]/u.test(v)||
        v.trim()!==v||v==='합계'||v==='소계'||i>0&&v<=vehicles[i-1]))throw fail();
  return [customerCode,vehicles];
}

function normalizeScope(scope,date,baseline=false){
  const {date:observedDate,centerKey,state,observedAt,sourceSha256,detail,rows}=scope??{};
  if(observedDate!==date||!nightDispatchCenters.includes(centerKey)||!hash.test(sourceSha256??'')||
      !['VERIFIED','ZERO_VERIFIED'].includes(state)||
      observedAt===null&&!baseline||observedAt!==null&&(!stamp.test(observedAt??'')||!Number.isFinite(Date.parse(observedAt)))||
      !Number.isInteger(detail)||detail<0||detail>=3000||!Array.isArray(rows)||rows.length>detail||
      (state==='ZERO_VERIFIED')!==(detail===0)||state==='VERIFIED'&&!rows.length)throw fail();
  let prior='';
  const canonical=rows.map(row=>{
    const checked=Array.isArray(row)&&row.length===2
      ?nightDispatchRow({customerCode:row[0],vehicles:row[1]}):nightDispatchRow(row);
    if(checked[0]<=prior)throw fail();
    prior=checked[0];
    return checked;
  });
  return {date,centerKey,state,observedAt,sourceSha256,detail,rows:canonical};
}

function normalizeArchive(value,date){
  if(value?.version!==1||value.date!==date||!Array.isArray(value.scopes))throw fail();
  const baseline=date===nightDispatchBaselineEnd;
  const expected=3*((Date.parse(nightDispatchBaselineEnd)-Date.parse(nightDispatchBaselineFrom))/dayMs+1);
  if(baseline ? value.scopes.length!==expected : value.scopes.length<1||value.scopes.length>3)throw fail();
  const seen=new Set();
  const scopes=value.scopes.map(row=>{
    const day=baseline?row.date:date;
    if(!isDay(day)||baseline&&(day<nightDispatchBaselineFrom||day>date))throw fail();
    const verified=normalizeScope(row,day,baseline);
    const key=day+':'+row.centerKey;
    if(seen.has(key))throw fail();
    seen.add(key);
    return verified;
  }).sort((a,b)=>a.date.localeCompare(b.date)||a.centerKey.localeCompare(b.centerKey));
  return {version:1,date,scopes};
}

async function encode(archive,key,file,limit){
  const bytes=Buffer.from(JSON.stringify(archive));
  const nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(Buffer.from(file));
  const packed=Buffer.concat([nonce,cipher.update(await zip(bytes)),cipher.final(),cipher.getAuthTag()]).toString('base64');
  if(packed.length>limit-256)throw fail('ARCHIVE_SIZE');
  return {sha256:digest(bytes),packed};
}

async function decode(value,key,file,date,limit){
  try{
    if(!hash.test(value?.sha256??'')||typeof value.packed!=='string'||value.packed.length>limit-256)throw fail();
    const packed=Buffer.from(value.packed,'base64');
    if(packed.length<29||packed.toString('base64')!==value.packed)throw fail();
    const decipher=createDecipheriv('aes-256-gcm',key,packed.subarray(0,12));
    decipher.setAAD(Buffer.from(file));
    decipher.setAuthTag(packed.subarray(-16));
    const bytes=await unzip(Buffer.concat([decipher.update(packed.subarray(12,-16)),decipher.final()]),
      {maxOutputLength:date===nightDispatchBaselineEnd?24*1024*1024:1024*1024});
    if(digest(bytes)!==value.sha256)throw fail();
    return normalizeArchive(JSON.parse(bytes),date);
  }catch{throw fail();}
}

export function createStageNightDispatchArchive({env=process.env,fetchImpl=fetch,write=false,stageReadOnly=false,now=Date.now}={}){
  const site=opsmapArchiveSite(env);
  const stageReader=site==='stage'&&stageReadOnly&&!write;
  if(!stageReader&&(site!=='primary'||env.OPSMAP_STAGE_RECENT_OPERATIONS_SYNC_APPROVED!=='1'||
      write&&!opsmapArchiveWriteApproved(env)))return null;
  const repo='mingu0702-droid/freshon-cache',branch='stage/opsmap-snapshots',prefix='opsmap-stage';
  const root='https://api.github.com/repos/'+repo;
  const token=stageReader?env.OPSMAP_SHADOW_GITHUB_READ_TOKEN:env.OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN;
  const writer=env.OPSMAP_PRIMARY_ARCHIVE_WRITE_TOKEN;
  const encoded=env.OPSMAP_SHADOW_POSTAL_ASSET_KEY_B64;
  if(!token||write&&(!writer||writer===token)||!/^[A-Za-z0-9+/]{43}=$/.test(encoded||''))return null;
  const key=Buffer.from(hkdfSync('sha256',Buffer.from(encoded,'base64'),context,Buffer.from('asset-encryption'),32));
  const client=writable=>createPrivateGithubJsonStore({now,recoverWrites:writable,env:{GITHUB_CACHE_REPO:repo,GITHUB_CACHE_BRANCH:branch,
    GITHUB_CACHE_DIR:prefix,GITHUB_TOKEN:writable?writer:token},fetchImpl:(input,options={})=>{
    const url=new URL(input),method=options.method||'GET',path=url.origin+url.pathname;
    const file=path.startsWith(root+'/contents/'+prefix+'/') ? path.slice((root+'/contents/'+prefix+'/').length):'';
    const allowed=file===baselineFile||file===checkpointFile||/^recent-operations-v1\/night-dispatch-\d{4}-\d{2}-\d{2}\.json$/.test(file)&&
      file>archiveFile(nightDispatchBaselineEnd);
    if(url.username||url.password||url.hash||!(method==='GET'&&((path===root||writable&&path===root+'/git/ref/heads/'+branch)&&!url.search||
        allowed&&url.searchParams.size===1&&(url.searchParams.get('ref')===branch||writable&&file!==baselineFile&&/^[a-f0-9]{40}$/.test(url.searchParams.get('ref')||''))||
        path.startsWith(root+'/git/blobs/')&&/^[a-f0-9]{40}$/.test(path.split('/').at(-1))&&!url.search)||
        writable&&method==='PUT'&&allowed&&!url.search&&JSON.parse(options.body).branch===branch))throw fail('ARCHIVE_SCOPE');
    return fetchImpl(input,{...options,redirect:'error'});
  }});
  const read=client(false), updater=write?client(true):null;
  let bootstrap;
  function readBaseline(){
    bootstrap??=read.readRaw(baselineFile,maxPack).then(value=>{
      if(!value){bootstrap=null;return null;}
      return decode(value,key,baselineFile,nightDispatchBaselineEnd,maxPack);
    }).catch(error=>{bootstrap=null;throw error;});
    return bootstrap;
  }
  const currentKstDay=()=>new Date(now()+9*3_600_000).toISOString().slice(0,10);
  function checkDate(date,{closed=false}={}){
    const today=currentKstDay();
    if(!isDay(date)||date>today||closed&&date===today)throw fail('ARCHIVE_SCOPE');
  }
  async function get(date){
    checkDate(date);
    if(date<nightDispatchBaselineFrom)return [];
    if(date<=nightDispatchBaselineEnd)return (await readBaseline())?.scopes.filter(scope=>scope.date===date)??[];
    const file=archiveFile(date),value=await read.readRaw(file,maxDayPack);
    return value?(await decode(value,key,file,date,maxDayPack)).scopes:[];
  }
  return {readDay:get,readOperatingBaseline:async()=>{
    const value=await read.readRaw(baselineFile,maxPack);
    if(!value)throw fail();
    return (await decode(value,key,baselineFile,nightDispatchBaselineEnd,maxPack)).scopes;
  },...(write?{
    async readCheckpoint(){
      const {value,sha}=await read.read(checkpointFile);
      const checkpoint=value===null?null:normalizeCheckpoint(value);
      if(checkpoint)checkDate(checkpoint.through,{closed:true});
      return {checkpoint,sha};
    },
    async saveCheckpoint(through,pending,sha){
      checkDate(through,{closed:true});
      const next=normalizeCheckpoint({version:1,through,pending});
      await updater.write(checkpointFile,next,sha);
      const saved=await read.readRaw(checkpointFile,64*1024);
      if(!saved||JSON.stringify(normalizeCheckpoint(saved))!==JSON.stringify(next))throw fail('CHECKPOINT_READBACK');
    },
    async saveDay(date,additions){
      checkDate(date);
      if(date<=nightDispatchBaselineEnd)throw fail('ARCHIVE_SCOPE');
      const file=archiveFile(date),{value,sha}=await read.read(file);
      const previous=value?(await decode(value,key,file,date,maxDayPack)).scopes:[];
      const byCenter=new Map(previous.map(item=>[item.centerKey,item]));
      for(const item of additions)if(!byCenter.has(item.centerKey)){
        if(date===currentKstDay()&&item.state==='ZERO_VERIFIED'&&!sundayProofs.has(item))throw fail('ARCHIVE_SCOPE');
        byCenter.set(item.centerKey,normalizeScope(item,date));
      }
      if(byCenter.size===previous.length)return previous;
      // All centers must be independently established before the open day is visible.
      if(date===currentKstDay()&&(byCenter.size!==nightDispatchCenters.length||
        ![...byCenter.values()].every(scope=>canSealToday(scope,date))))
        throw fail('ARCHIVE_SCOPE');
      const next=normalizeArchive({version:1,date,scopes:[...byCenter.values()]},date);
      await updater.write(file,await encode(next,key,file,maxDayPack),sha);
      const saved=await get(date);
      if(JSON.stringify(saved)!==JSON.stringify(next.scopes))throw fail('ARCHIVE_READBACK');
      return saved;
    },
    async storeBaseline(scopes){
      checkDate(nightDispatchBaselineEnd);
      const next=normalizeArchive({version:1,date:nightDispatchBaselineEnd,scopes},nightDispatchBaselineEnd);
      const existing=await readBaseline();
      if(existing){
        if(JSON.stringify(existing)!==JSON.stringify(next))throw fail('ARCHIVE_ALREADY_EXISTS');
        return {state:'REUSED',scopes:next.scopes.length};
      }
      const value=await encode(next,key,baselineFile,maxPack);
      await updater.write(baselineFile,value,null);
      bootstrap=null;
      const saved=await readBaseline();
      if(JSON.stringify(saved)!==JSON.stringify(next))throw fail('ARCHIVE_READBACK');
      return {state:'PUBLISHED',scopes:next.scopes.length,sha256:value.sha256,bytes:value.packed.length};
    }
  }:{})};
}

// Only sealed day packs can unblock a morning repair. Never infer a Sunday
// zero from an absent file. Probe the outstanding day first after a restart.
export async function probeRecoveryDays(archive,date,pendingDay){
  const previous=new Date(Date.parse(date)-86400000).toISOString().slice(0,10);
  const days=pendingDay===previous?[previous,date]:[date,previous];
  const ready=new Map();
  for(const day of days){
    if(day<=nightDispatchBaselineEnd)continue;
    const scopes=await archive.readDay(day);
    if(!Array.isArray(scopes)||new Set(scopes.map(s=>s.centerKey)).size!==scopes.length||
        scopes.some(s=>s.date!==day||!nightDispatchCenters.includes(s.centerKey)||
          !['VERIFIED','ZERO_VERIFIED'].includes(s.state)))throw fail('ARCHIVE_SCOPE');
    if(scopes.length<nightDispatchCenters.length)return {pendingDay:day};
    ready.set(day,scopes);
  }
  // Reuse the two probes in this verification only. All normal window,
  // signature, generation and recent-operations checks remain mandatory.
  return {archive:{...archive,readDay:async day=>{
    if(!ready.has(day))return archive.readDay(day);
    const scopes=ready.get(day);
    ready.delete(day);
    return scopes;
  }}};
}

// Only the sealed FreshOn night-dispatch archive can establish membership or verified zero.
export function createNightDispatchOperatingReader({archive,now=Date.now,previousEndDate}={}){
  if(!archive)return null;
  if(previousEndDate!==undefined&&!isDay(previousEndDate))throw fail('ARCHIVE_SCOPE');
  const previousDays=previousEndDate?datesFor(previousEndDate,90):[];
  const scopes=new Map();
  let baselineLoaded=false, saved, nextRead=0, flight, projectedThrough;
  const localDay=offset=>new Date(now()+9*3_600_000-offset).toISOString().slice(0,10);
  const remember=({date,centerKey,rows,sourceSha256})=>{
    const centers=scopes.get(date)??new Map();
    if(centers.get(centerKey)?.sourceSha256===sourceSha256)return false;
    centers.set(centerKey,{sourceSha256,codes:rows.filter(([,vehicles])=>
      vehicles.some(vehicle=>vehicle!=='미배정')).map(([code])=>code)});
    scopes.set(date,centers);
    return true;
  };

  function project(calendar){
    const startDate=calendar[0],endDate=calendar.at(-1);
    const present=new Map(nightDispatchCenters.map(center=>[center,new Set()]));
    const latest=new Map(), signatures=[];
    let verifiedScopes=0;
    for(const date of calendar)for(const center of nightDispatchCenters){
      const source=scopes.get(date)?.get(center);
      if(!source)continue;
      verifiedScopes++;
      signatures.push([date,center,source.sourceSha256]);
      for(const code of source.codes){
        present.get(center).add(code);
        latest.set(code,date);
      }
    }
    if(!verifiedScopes)return null;
    const version=digest(JSON.stringify([endDate,signatures]));
    if(saved?.version===version)return saved;
    return {ok:true,version,startDate,endDate,complete:verifiedScopes===calendar.length*nightDispatchCenters.length,
      verifiedScopes,centers:Object.fromEntries([...present].map(([center,codes])=>[center,codes.size])),
      rows:[...latest]};
  }

  async function refresh(expectedEndDate){
    // Most runs need one new archive file. Retain verified scopes and revisit
    // only absent centers, including a short lookback for a cold-start fallback.
    const days=datesFor(expectedEndDate,90);
    const lookback=datesFor(days[0],90).slice(-8);
    const oldest=previousDays.length&&previousDays[0]<lookback[0]?previousDays[0]:lookback[0];
    let changed=projectedThrough!==expectedEndDate;
    const loadBaseline=async()=>{
      if(baselineLoaded||oldest>nightDispatchBaselineEnd)return;
      try {
        for(const scope of await archive.readOperatingBaseline())if(scope.date>=oldest&&remember(scope))changed=true;
        baselineLoaded=true;
      } catch {}
    };
    // A long-lived collector may still have yesterday's open-day version.
    // Re-read just that sealed archive on rollover, never splice partial peers.
    const closed=days.at(-2);
    const recheck=projectedThrough&&projectedThrough!==expectedEndDate&&
      closed>nightDispatchBaselineEnd&&scopes.get(closed)?.size===nightDispatchCenters.length;
    let blocked=false;
    const missing=[...new Set([...lookback.slice(0,-1),...days,...previousDays])].filter(date=>
      date>nightDispatchBaselineEnd&&(scopes.get(date)?.size!==nightDispatchCenters.length||recheck&&date===closed));
    let index=0;
    const loadDays=async()=>{
      while(index<missing.length){
        const date=missing[index++];
        let results;
        try{results=await archive.readDay(date);}catch{if(recheck&&date===closed)blocked=true;continue;}
        if(recheck&&date===closed&&(results.length!==nightDispatchCenters.length||
            !nightDispatchCenters.every(key=>results.some(row=>row.date===closed&&row.centerKey===key)))){
          blocked=true;
          continue;
        }
        for(const scope of results)if(remember(scope))changed=true;
      }
    };
    // Baseline plus daily archives share the existing three-read budget.
    // Fold each completed day into the projection without retaining a batch.
    await Promise.all([loadBaseline().then(loadDays),loadDays(),loadDays()]);
    nextRead=now()+60_000;
    if(blocked||!changed)return;
    projectedThrough=expectedEndDate;
    for(const date of scopes.keys())if(date<oldest)scopes.delete(date);
    let candidate=project(days);
    if(!candidate?.complete){
      for(const endDate of days.slice(-8,-1).reverse()){
        const calendar=datesFor(endDate,90);
        if(calendar.every(date=>scopes.get(date)?.size===nightDispatchCenters.length)){
          candidate=project(calendar);
          break;
        }
      }
    }
    if(!candidate)return;
    if(!saved||candidate.complete&&!saved.complete||candidate.complete===saved.complete&&candidate.endDate>=saved.endDate)
      saved=candidate;
  }

  async function read(knownVersion){
    const latestClosed=localDay(6*3_600_000);
    if(now()>=nextRead){
      flight??=refresh(latestClosed).finally(()=>{flight=null;});
      await flight;
    }
    if(!saved)throw fail('OPERATING_UNAVAILABLE');
    // The existing morning collection has through 07:00 KST to finish.
    const due=localDay(7*3_600_000);
    const expectedEndDate=saved.endDate>due?saved.endDate:due;
    return knownVersion===saved.version
      ?{ok:true,notModified:true,version:saved.version,expectedEndDate}
      :{...saved,expectedEndDate};
  }
  read.previousWindow=async()=>{
    await read();
    const previous=previousDays.length?project(previousDays):null;
    return previous?.complete?previous:null;
  };
  read.confirmedWindow=async()=>{
    const {version,endDate}=await read();
    const batches=[];
    for(const date of datesFor(endDate,90)){
      for(const [centerKey,scope] of scopes.get(date)??[])batches.push({date,centerKey,codes:scope.codes});
    }
    return {version,endDate,batches};
  };
  // Select which dated Delivery roster to read. The FreshOn archive never supplies
  // the history rows, driver identity, or a proof of Delivery completeness.
  read.latestCustomerScope=async({customerCode,startDate,endDate})=>{
    const window=await read();
    const latest=window.rows.find(([code])=>code===customerCode)?.[1];
    if(!latest||latest<startDate)return null;
    const end=latest<endDate?latest:endDate;
    const start=startDate>window.startDate?startDate:window.startDate;
    for(let at=Date.parse(end);at>=Date.parse(start);at-=dayMs){
      const date=new Date(at).toISOString().slice(0,10);
      const centers=[...scopes.get(date)??[]].filter(([,source])=>source.codes.includes(customerCode));
      if(centers.length===1)return {date,center:centers[0][0]};
      if(centers.length>1)return null;
    }
    return null;
  };
  return read;
}

export function nightDispatchOperations(scopes){
  return scopes.map(({date,centerKey,rows})=>{
    const confirmed=rows.filter(([,vehicles])=>vehicles.some(vehicle=>vehicle!=='미배정'))
      .map(([customerCode])=>({customerCode,evidence:'dispatch_confirmed'}));
    return {date,centerKey,source:'wms_dispatch',coverage:confirmed.length?'partial':'complete',rows:confirmed};
  });
}

export async function collectStageNightDispatch({date,archive,read,onCenter=()=>{},centerKeys=nightDispatchCenters,
  latestDate=date,durableScopes=false}){
  if(!isDay(date)||!isDay(latestDate)||date>latestDate||!archive?.readDay||!archive?.saveDay||typeof read!=='function'||
      centerKeys.some(center=>!nightDispatchCenters.includes(center)))throw fail('ARCHIVE_SCOPE');
  if(date<=nightDispatchBaselineEnd)return [];
  const before=await archive.readDay(date);
  const savedCenters=new Set(before.map(row=>row.centerKey));
  let current=before;
  const fetched=[];
  const neighbors=new Map();
  async function readNeighbor(centerKey){
    for(const offset of [1,-1,2,-2,3,-3,4,-4]){
      const day=new Date(Date.parse(date)-offset*dayMs).toISOString().slice(0,10);
      // Never send a corroborating FreshOn range that reaches the sealed 90-day baseline.
      if(day<=nightDispatchBaselineEnd||day>latestDate)continue;
      if(!neighbors.has(day))neighbors.set(day,await archive.readDay(day));
      const scope=neighbors.get(day).find(item=>item.centerKey===centerKey&&item.state==='VERIFIED');
      if(scope)return {date:day,centerKey,detail:scope.detail};
    }
    return null;
  }
  for(const centerKey of centerKeys){
    if(savedCenters.has(centerKey))continue;
    if(read.hasCapacity?.()===false){
      onCenter({date,centerKey,state:'DEFERRED_BUDGET'});
      continue;
    }
    try{
      const row=await read(date,centerKey,{neighbor:()=>readNeighbor(centerKey)});
      if(row&&row.centerKey!==centerKey)throw fail();
      if(row){
        const scope=normalizeScope(row,date);
        if(durableScopes){
          for(const wait of [0,250,750]){
            if(wait)await delay(wait);
            try{current=await archive.saveDay(date,[scope]);break;}
            catch(error){
              if(wait===750||!['FIXED_STORE_CONFLICT','FIXED_STORE_NETWORK','FIXED_STORE_READ','FIXED_STORE_WRITE']
                .includes(error.code))throw error;
            }
          }
        }
        else fetched.push(scope);
      }
      else onCenter({date,centerKey,state:'SOURCE_UNCONFIRMED'});
    }catch(error){
      const code=error?.code??error?.message;
      onCenter({date,centerKey,state:'SOURCE_UNAVAILABLE',
        error:/^(?:FRESHON_NIGHT_DISPATCH|NIGHT_DISPATCH|FIXED_STORE)_[A-Z_]+$/.test(code??'')?code:'NIGHT_DISPATCH_READ_FAILED'});
    }
  }
  if(fetched.length)current=await archive.saveDay(date,fetched);
  for(const {centerKey,state,rows,detail} of current){
    const vehicleSet=new Set(rows.flatMap(([,vehicles])=>vehicles.filter(vehicle=>vehicle!=='미배정')));
    onCenter({date,centerKey,state: savedCenters.has(centerKey)?'ALREADY_ARCHIVED':state,
      kind:state,customers:rows.length,vehicles:vehicleSet.size,detail});
  }
  return current;
}

// Empty or unavailable data alone never proves closure.
export async function dispatchDayPending(archive,date,now=Date.now){
  if((await archive.readDay(date)).length)return false;
  const last=await createNightDispatchOperatingReader({archive,now})();
  return last.complete&&last.verifiedScopes===270&&last.endDate===new Date(Date.parse(date)-dayMs).toISOString().slice(0,10);
}

export async function collectTodayNightDispatch({date,archive,read,onCenter=()=>{},recheckMs=0}){
  if(!isDay(date)||date<=nightDispatchBaselineEnd)throw fail('ARCHIVE_SCOPE');
  const previous=await archive.readDay(date);
  const complete=scope=>canSealToday(scope,date);
  const neighbors=new Map();
  async function priorPositive(centerKey){
    for(let offset=1;offset<=4;offset++){
      const day=new Date(Date.parse(date)-offset*dayMs).toISOString().slice(0,10);
      if(day<=nightDispatchBaselineEnd)break;
      if(!neighbors.has(day))neighbors.set(day,await archive.readDay(day));
      const prior=neighbors.get(day).find(s=>s.date===day&&s.centerKey===centerKey&&s.state==='VERIFIED'&&s.detail>0);
      if(prior)return {date:day,centerKey,detail:prior.detail};
    }
    return null;
  }
  const seen=new Map(previous.filter(complete).map(scope=>[scope.centerKey,scope]));
  const additions=[],pending=[],late=new Set();
  async function inspect(centerKey,second=false){
    try {
      let anchor=null;
      const raw=await read(date,centerKey,sunday(date)?{neighbor:async()=>anchor=await priorPositive(centerKey)}:undefined);
      const corroborated=anchor&&raw?.state==='ZERO_VERIFIED';
      if(raw?.centerKey===centerKey&&(raw.state==='VERIFIED'||corroborated)){
        const scope=normalizeScope(raw,date);
        if(corroborated)sundayProofs.add(scope);
        if(complete(scope)){
          additions.push(scope);seen.set(centerKey,scope);
          if(second)late.add(centerKey);
          return;
        }
      }
      if(!second&&(!raw||raw.centerKey===centerKey))pending.push(centerKey);
      onCenter({date,centerKey,state:'SOURCE_UNCONFIRMED',reason:raw?.state==='VERIFIED'?'UNASSIGNED':'EMPTY_PENDING'});
    }catch(error){
      if(!second&&/^FRESHON_NIGHT_DISPATCH_(TRANSPORT|TIMEOUT)$/.test(error?.code))pending.push(centerKey);
      logUnavailable(value=>onCenter({...value,centerKey}),date,error,'SOURCE_UNAVAILABLE');
    }
  }
  for(const key of nightDispatchCenters)if(!seen.has(key))await inspect(key);
  if(pending.length&&recheckMs>0&&read.hasCapacity?.()!==false){
    await new Promise(resolve=>setTimeout(resolve,Math.min(recheckMs,15000)));
    for(const key of pending)if(read.hasCapacity?.()!==false)await inspect(key,true);
  }
  if(seen.size!==nightDispatchCenters.length||previous.some(scope=>!complete(scope))){
    for(const scope of additions)onCenter({date,centerKey:scope.centerKey,state:'CONFIRMED_PENDING_PEERS',customers:scope.rows.length});
    return;
  }
  const saved=additions.length?await archive.saveDay(date,additions):previous;
  if(saved.length!==nightDispatchCenters.length||!saved.every(complete))throw fail('ARCHIVE_READBACK');
  for(const {centerKey,rows,detail,state} of saved){
    const vehicles=new Set(rows.flatMap(([,assigned])=>assigned.filter(vehicle=>vehicle!=='미배정')));
    onCenter({date,centerKey,state:additions.some(scope=>scope.centerKey===centerKey)?state:'ALREADY_ARCHIVED',
      kind:state,customers:rows.length,vehicles:vehicles.size,detail,...(late.has(centerKey)?{reason:'CONFIRMED_ON_RECHECK'}:{})});
  }
}

export async function collectStageNightDispatchRun({date,archive,read,onCenter=()=>{},durableScopes=false}){
  if(!isDay(date)||!archive?.readCheckpoint||!archive?.saveCheckpoint||typeof read!=='function')throw fail('ARCHIVE_SCOPE');
  if(date<=nightDispatchBaselineEnd)return {scopes:[]};
  const {checkpoint,sha}=await archive.readCheckpoint();
  const {through,pending}=checkpoint??untracked;
  if(through>date)throw fail('CHECKPOINT_INVALID');
  const window=datesFor(date,90);
  const remaining=new Map(pending.filter(scope=>scope.date>=window[0]).map(scope=>[scopeKey(scope),scope]));
  for(const missingDate of window.filter(day=>day>through)){
    for(const centerKey of nightDispatchCenters){
      const scope={date:missingDate,centerKey,attemptedOn:null};
      remaining.set(scopeKey(scope),scope);
    }
  }
  const scopes=[];
  async function collect(target,requested){
    const attempted=[];
    const accept=async(day,center,options)=>{
      attempted.push(scopeKey({date:day,centerKey:center}));
      return read(day,center,options);
    };
    accept.hasCapacity=read.hasCapacity;
    try{
      const saved=await collectStageNightDispatch({date:target,archive,read:accept,onCenter,
        centerKeys:requested,latestDate:date,durableScopes});
      for(const scope of saved){
        const key=scopeKey(scope);
        if(target===date||remaining.has(key))scopes.push(scope);
        remaining.delete(key);
      }
    }catch(error){
      logUnavailable(onCenter,target,error);
    }
    for(const key of attempted){
      const scope=remaining.get(key);
      if(scope)scope.attemptedOn=date;
    }
    return attempted.length;
  }
  const eligible=scope=>scope.attemptedOn!==date;
  await collect(date,[...remaining.values()].filter(scope=>scope.date===date&&(durableScopes||eligible(scope))).map(scope=>scope.centerKey));
  const historical=[...remaining.values()].filter(scope=>scope.date<date&&eligible(scope))
    .sort((a,b)=>(a.attemptedOn??'').localeCompare(b.attemptedOn??'')||scopeKey(a).localeCompare(scopeKey(b)));
  let recoveryAttempts=0;
  const examinedDates=new Set();
  for(const {date:target,centerKey} of historical){
    if(recoveryAttempts>=recoverScopeLimit||read.hasCapacity?.()===false)break;
    if(!remaining.has(scopeKey({date:target,centerKey}))||
        !examinedDates.has(target)&&examinedDates.size>=recoverScopeLimit)continue;
    examinedDates.add(target);
    recoveryAttempts+=await collect(target,[centerKey]);
  }
  const pendingScopes=[...remaining.values()].sort((a,b)=>scopeKey(a).localeCompare(scopeKey(b)));
  return {scopes,saveProgress:async()=>{
    // Only clear successful scopes after the public-facing projection was round-tripped.
    if(through!==date||JSON.stringify(pending)!==JSON.stringify(pendingScopes)){
      try{await archive.saveCheckpoint(date,pendingScopes,sha);}
      catch(error){logUnavailable(onCenter,date,error,'CHECKPOINT_UNAVAILABLE');return;}
    }
    onCenter({date,state:'CHECKPOINT',pendingScopes:pendingScopes.length});
  }};
}

function logUnavailable(onCenter,date,error,state='ARCHIVE_UNAVAILABLE'){
  const code=error?.code??error?.message;
  onCenter({date,state,error:/^(?:FRESHON_NIGHT_DISPATCH|NIGHT_DISPATCH|FIXED_STORE)_[A-Z_]+$/.test(code??'')?code:'NIGHT_DISPATCH_UNAVAILABLE'});
}

