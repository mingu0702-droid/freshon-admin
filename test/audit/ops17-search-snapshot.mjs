// In-memory audit only. The caller supplies previously authorized rows.
// Never serialize customer details or the controller context.
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import '../../public/opsmap/customer-registry.js';
import '../../public/opsmap/phase2b-ui-helpers.js';

const runtime=readFileSync(new URL('../../public/opsmap/map-phase2b-runtime.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
export function declaration(name,source=runtime){
  const at=source.search(new RegExp('^  (?:async )?function\\*? '+name+'\\(','m'));
  if(at<0)throw Error('MISSING_FUNCTION_'+name);
  let end=source.indexOf('\n',at);
  if(!source.slice(at,end).trimEnd().endsWith('}'))end=source.indexOf('\n  }\n',end)+4;
  if(end<=at)throw Error('MISSING_END_'+name);
  return source.slice(at,end)+'\n';
}
export function createIndexHarness(rows,customerRegistry,source=runtime){
  const c={Phase2bUi,customerRegistry,generalRegistryRows:new Map(rows.map(r=>[r.customerCode,r])),
    stageRegistrationOnly:()=>true,stageAddressBatchEnabled:()=>true,periodRows:[],latestSnapshotRows:[],
    snapshotMeta:{sourceGeneration:'local'},state:{mode:'BASE_60D',searchRequestId:1},performance,
    searchIndex:null,pendingSearchIndex:null,naturalCompare:(a,b)=>a.localeCompare(b,'ko'),allStores:rows};
  const funcs=['storeSearchAddresses','normalizeSearchText','normalizeSearchAddress','rankSearchRow','searchIndexCurrent',
    'buildSearchIndex','searchIndexWork','advanceSearchIndex','getSearchIndex','rankLocalStoreNames','unifiedAddressQuery',
    'currentSearchStore','renderResults','executePeriodSearch','completeAddressRegion'];
  vm.runInNewContext(funcs.map(f=>declaration(f,source)).join(''),c);
  return c;
}

// Execute the actual staff handler up to the first local result list or the
// address branch. No server call, DOM injection or customer text output.
export async function probeLocal(c,query,code){
  let matches,opened=false,addressBranch=false;
  const directAddress=new Error('DIRECT_ADDRESS');
  const ctx={primaryStartup:true,window:{},dateReady:true,
    startupStoreRowsReady:()=>true,setSearchState(){},
    NewAreaRequests:{addressQuery:x=>{
      if(/^\d{19}$/.test(x)||c.completeAddressRegion(x))throw directAddress;
      return x;
    }},
    findStoredSearchRows:async()=>[],
    searchExternalAddress:async(_,opts)=>{
      addressBranch=true;
      matches=await opts.findLocalCandidates?.();
    },
    renderResults(rows,{alwaysList}){matches=rows;opened=!alwaysList&&rows.length===1;}};
  const previous={};
  for(const key of Object.keys(ctx)){
    previous[key]=c[key];c[key]=ctx[key];
  }
  try{
    await c.executePeriodSearch(query,{mark(){},count(){},finish(){}},1,new AbortController());
    return {found:!!matches?.some(r=>r.customerCode===code),opened,addressBranch};
  }catch(error){
    if(error!==directAddress)throw error;
    return {found:false,opened:false,addressBranch:true};
  }finally{Object.assign(c,previous);}
}
export async function auditOperating({operating,baseline,registry,version='a'.repeat(64),priorSource}){
  const current=operating.filter(r=>r.lifecycle==='ACTIVE');
  const customerRegistry=MapCustomerRegistry.create({});
  await customerRegistry.installVerifiedComplete({contract:'customer-registry-v1',mode:'FULL',scope:'OPERATING',
    version,complete:true,deletionPolicy:'EXPLICIT_ONLY',total:current.length,
    rows:current.map(r=>({...r,nationalRegistry:true}))},()=>true,{scope:'OPERATING'});
  const previous=new Map(baseline.map(r=>[r.customerCode,r]));
  const rows=customerRegistry.merge(baseline).filter(r=>r.customerRegistryStatus==='ACTIVE');
  const c=createIndexHarness(rows,customerRegistry);
  const {records,byAddress}=c.getSearchIndex();
  const before=priorSource?createIndexHarness(rows,customerRegistry,priorSource.replaceAll('\r\n','\n')):null;
  before?.getSearchIndex();
  const norm=x=>String(x??'').normalize('NFKC').replace(/\s/g,'');
  const detail=r=>!!String(r?.detailAddress||r?.addressDetail||'').trim();
  const count={active:current.length,merged:rows.length,indexed:records.size,paired:0,nameChanged:0,addressChanged:0,both:0,
    flagged:0,flaggedMismatch:0,missingIndex:0,nameMismatch:0,addressMismatch:0,codeMismatch:0,
    exactNameRankMiss:0,classifiedAsAddress:0,shortQuery:0,missingAddressLookup:0,
    previousAddressBranch:0,nowListed:0,stillAddressBranch:0,
    operatingDetail:0,oldDetail:0,currentTimestamp:0,oldTimestamp:0,sameTimestamp:0,oldRegistryDetail:0};
  let focus=null;
  for(const item of current){
    const code=item.customerCode,old=previous.get(code),entry=records.get(code),prior=registry?.get(code);
    const nameChanged=!!old&&norm(old.customerName)!==norm(item.customerName);
    const addressChanged=!!old&&(prior?prior.addressHash!==item.addressHash:norm(old.address)!==norm(item.basicAddress));
    if(old){
      count.paired++;count.nameChanged+=+nameChanged;count.addressChanged+=+addressChanged;
      count.both+=+(nameChanged&&addressChanged);count.flagged+=+(nameChanged||addressChanged);
      count.oldDetail+=+detail(old);count.oldRegistryDetail+=+detail(prior);
      count.oldTimestamp+=+!!old.sourceUpdatedAt;
      count.sameTimestamp+=+(!!old.sourceUpdatedAt&&item.sourceUpdatedAt===old.sourceUpdatedAt);
    }
    count.operatingDetail+=+detail(item);count.currentTimestamp+=+!!item.sourceUpdatedAt;
    if(!entry){count.missingIndex++;continue}
    const row=entry.row;
    const nameMismatch=row.customerName!==item.customerName,addressMismatch=row.address!==item.basicAddress;
    count.nameMismatch+=+nameMismatch;count.addressMismatch+=+addressMismatch;
    count.codeMismatch+=+(row.customerCode!==code||c.currentSearchStore(code)!==row);
    count.flaggedMismatch+=+((nameChanged||addressChanged)&&(nameMismatch||addressMismatch));
    count.exactNameRankMiss+=+(c.rankSearchRow(item.customerName)(row,entry)>1);
    count.missingAddressLookup+=+!byAddress.get(c.normalizeSearchAddress(item.basicAddress))?.has(code);
    count.classifiedAsAddress+=+c.unifiedAddressQuery(item.customerName);
    if(c.unifiedAddressQuery(item.customerName)){
      if(before)count.previousAddressBranch+=+(await probeLocal(before,item.customerName,code)).addressBranch;
      const now=await probeLocal(c,item.customerName,code);
      count.nowListed+=+now.found;count.stillAddressBranch+=+now.addressBranch;
    }
    count.shortQuery+=+(c.normalizeSearchText(item.customerName).length<2);
    if(code==='S252787'){
      const name=item.customerName,s=c.normalizeSearchText(name).replace(/\s/g,'');
      focus={nameChanged,addressChanged,classifiedAsAddress:c.unifiedAddressQuery(name),compactLength:s.length,
        updated:!nameMismatch&&!addressMismatch,hasLocation:!!item.verifiedLocation};
      for(const [kind,query] of Object.entries({code,full:name,prefix1:name.slice(0,-1),prefix2:name.slice(0,-2),compact:s,spaced:s.split('').join(' '),
        punctuation:'('+s+')',prefix:s.slice(0,Math.max(2,s.length-2)),suffix:s.slice(2),old:old?.customerName})){
        if(!query)continue;
        const result=c.rankLocalStoreNames(query);
        focus[kind]={shown:result.length,index:result.findIndex(r=>r.customerCode===code)};
        if(c.unifiedAddressQuery(query)||['full','prefix1','prefix2'].includes(kind)){
          focus[kind].now=await probeLocal(c,query,code);
          if(before)focus[kind].previous=await probeLocal(before,query,code);
        }
      }
    }
  }
  return {count,focus};
}
