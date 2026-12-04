import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

// Compare the full local authenticated HTTP path. The only real network
// destination is the local listener. Kakao, GitHub and the addresses are fixtures.
const baseline = process.argv[2];
if (!baseline) throw Error('Pass the baseline checkout directory as the first argument');
const current = fileURLToPath(new URL('../', import.meta.url));
const sha = value => createHash('sha256').update(value).digest('hex');
const rows = [1, 2, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
  .map(number => '경기도 오산시 합성로 ' + number);
const sample = [];

async function measure(directory) {
  const open = file => import(pathToFileURL(path.join(directory,file)));
  const [{createStageVerificationApp},{createKakaoGeocodeLedger,KAKAO_EXPECTED_APP_ID},
    {createStaffPasswordHash},{createProductionStaffSessionStore},{PRIMARY_ORIGIN,PRIMARY_SERVICE}] = await Promise.all([
    open('src/stageVerificationEntry.js'),open('src/opsmap-abc/kakaoCoordinateConnection.js'),
    open('src/opsmap-abc/mapStaffAuth.js'),open('src/opsmap-abc/staffSessionStore.js'),open('src/stageScope.js')
  ]);
  const key = 'a'.repeat(32), password = 'fixture-staff-password';
  const evidence = JSON.stringify({schema:1,destination:PRIMARY_ORIGIN,
    operationsArchive:'1'.repeat(40),wmsArchive:'2'.repeat(40),legacySnapshotArchive:'3'.repeat(40),
    legacyAuthArchive:'4'.repeat(40),legacyPinsArchive:'5'.repeat(40),stagePinsArchive:'6'.repeat(40),
    legacyRegistryChecked:1,legacyFixedChecked:1,legacyRegistryVerified:true,
    legacyRegistryUnconfirmed:0,legacyFixedUnconfirmed:0,stagePinsUnconfirmed:0});
  const env = {
    RENDER_SERVICE_ID:PRIMARY_SERVICE,RENDER_EXTERNAL_URL:PRIMARY_ORIGIN,
    OPSMAP_PRIMARY_CUTOVER_APPROVED:'1',OPSMAP_PRIMARY_ARCHIVE_READ_APPROVED:'1',
    OPSMAP_PRIMARY_ARCHIVE_READ_TOKEN:'synthetic-reader',OPSMAP_PRIMARY_PRESERVATION_JSON:evidence,
    OPSMAP_PRIMARY_PRESERVATION_SHA256:sha(evidence),OPSMAP_PRODUCTION_SESSION_ENABLED:'1',
    GITHUB_CACHE_REPO:'mingu0702-droid/freshon-cache',GITHUB_TOKEN:'synthetic-writer',
    OPSMAP_MANUAL_PIN_GITHUB_BRANCH:'production/opsmap-auth',MAP_STAFF_ID:'fixture',
    MAP_STAFF_SESSION_SECRET:'b'.repeat(48),MAP_STAFF_PASSWORD_HASH:await createStaffPasswordHash(password),
    KAKAO_MAP_JAVASCRIPT_KEY:'c'.repeat(32),KAKAO_REST_API_KEY:key,KAKAO_MAP_APP_ID:KAKAO_EXPECTED_APP_ID,
    OPSMAP_KAKAO_REST_KEY_SHA256:sha(key),OPSMAP_KAKAO_FREE_QUOTA_VERIFIED:'1',
    OPSMAP_KAKAO_PAID_API_DISABLED:'1',OPSMAP_KAKAO_GEOCODING_ENABLED:'1',
    OPSMAP_KAKAO_GEOCODING_DAILY_LIMIT:'12',OPSMAP_PRIMARY_KAKAO_ADDRESS_BATCH_APPROVED:'1'
  };
  let sessionFile, authReads=0;
  const sessions=createProductionStaffSessionStore({env,async fetchImpl(input,options){
    const url=new URL(input);
    assert.equal(url.origin,'https://api.github.com');
    if(options?.method==='PUT'){
      assert.match(url.pathname,/staff-sessions-v1\.json$/);
      sessionFile=JSON.parse(options.body).content;
      return Response.json({});
    }
    authReads++;
    await delay(330);
    if(url.pathname==='/repos/mingu0702-droid/freshon-cache')return Response.json({private:true,permissions:{push:true}});
    assert.match(url.pathname,/staff-sessions-v1\.json$/);
    return sessionFile?Response.json({encoding:'base64',content:sessionFile,size:sessionFile.length,sha:'1'.repeat(40)}):
      new Response(null,{status:404});
  }});

  let ledger={...createKakaoGeocodeLedger(),diagnosticUsed:true,diagnosticPassed:true};
  let writes=0, tail=Promise.resolve(), activeProviders=0, peakProviders=0;
  const starts=[];
  const geocodeBudget={
    durable:true,supportsAddressPermits:true,
    transaction(work){
      const operation=tail.then(async()=>{
        await delay(280);
        return work(structuredClone(ledger),async state=>{
          await delay(1520);
          ledger=state;
          return String(++writes);
        },String(writes));
      });
      tail=operation.catch(()=>{});
      return operation;
    }
  };
  const app=createStageVerificationApp({
    env,syncReaders:{},primaryServices:{sessions,geocodeBudget,roadRouteService:{}},
    async fetchImpl(input){
      const url=new URL(input);
      assert.equal(url.origin,'https://dapi.kakao.com');
      assert.equal(url.pathname,'/v2/local/search/address.json');
      assert.equal(url.searchParams.get('analyze_type'),'similar');
      starts.push(performance.now());
      peakProviders=Math.max(peakProviders,++activeProviders);
      await delay(185);
      activeProviders--;
      return Response.json({meta:{is_end:true},documents:[
        {x:'127.07',y:'37.15',road_address:{address_name:url.searchParams.get('query')}}
      ]});
    }
  });
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const headers={origin:PRIMARY_ORIGIN,'content-type':'application/json'};
  try{
    const unauthorized=await fetch(base+'/api/map-phase2b/private/address-lookup',{
      method:'POST',headers,body:JSON.stringify({query:rows[0],mode:'address'})
    });
    assert.equal(unauthorized.status,401);
    assert.equal(starts.length,0);
    const login=await fetch(base+'/api/map-phase2b/auth/login',{
      method:'POST',headers,body:JSON.stringify({id:'fixture',password})
    });
    assert.equal(login.status,200);
    headers.cookie=login.headers.get('set-cookie').split(';')[0];
    const configResponse=await fetch(base+'/api/map-phase2b/private/map-sdk-config',{headers});
    const config=await configResponse.json();
    assert.equal(config.allowExternalBatchAddressLookup,true);
    await tail;
    authReads=0;
    const browser={KAKAO_MAP_CONFIG:config};
    const requestTimings=[];
    const context=vm.createContext({window:browser,AbortController,performance,setTimeout,clearTimeout,fetch:async(url,opts)=>{
      assert.equal(url,'/api/map-phase2b/private/address-lookup');
      const response=await fetch(base+url,{...opts,headers});
      const time=new Map((response.headers.get('server-timing')||'').split(',').map(part=>part.trim().split(';dur=')));
      requestTimings.push([Number(time.get('session')),Number(time.get('geocodeLedger')),Number(time.get('opsmap-kakao-provider'))]);
      return response;
    }});
    for(const file of ['new-area-requests.js','kakao-maps-adapter.js']){
      vm.runInContext(await readFile(path.join(directory,'public/opsmap',file),'utf8'),context);
    }
    const geocoder=browser.KakaoMapsAdapter.geocoder(), requests=browser.NewAreaRequests;
    const batch=requests.createBatchAddressLookup({enabled:()=>browser.KAKAO_MAP_CONFIG.allowExternalBatchAddressLookup===true,
      lookup:(address,signal)=>requests.lookup(geocoder,address,{signal,mode:'address'})});
    let offset=0;
    const ordered=new Array(rows.length);
    const started=performance.now();
    await Promise.all(Array.from({length:3},async()=>{
      while(offset<rows.length){
        const index=offset++,address=rows[index];
        ordered[index]=(await batch(address,[address])).rows[0].address_name;
      }
    }));
    const elapsedMs=performance.now()-started;
    assert.deepEqual(ordered,rows);
    assert.equal(starts.length,12);assert.equal(peakProviders,1);
    assert(starts.slice(1).every((at,i)=>at-starts[i]>=239));
    assert.equal(ledger.used,12);assert.equal(writes,4);
    const med=index=>requestTimings.map(item=>item[index]).sort((a,b)=>a-b).at(Math.floor(requestTimings.length/2));
    return {elapsedMs:Math.round(elapsedMs),providerCalls:starts.length,peakProviders,ledgerUsed:ledger.used,ledgerWrites:writes,authReads,
      medianSessionMs:Math.round(med(0)),medianReservationMs:Math.round(med(1)),medianProviderMs:Math.round(med(2))};
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}

for(const [label,dir] of [['baseline',path.resolve(baseline)],['candidate',current]]){
  const result=await measure(dir);
  sample.push(result);
  console.log(JSON.stringify({label,...result}));
}
console.log(JSON.stringify({improvementPercent:Math.round((1-sample[1].elapsedMs/sample[0].elapsedMs)*100)}));
