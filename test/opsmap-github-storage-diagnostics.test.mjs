import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {createPrivateGithubJsonStore} from '../src/fixedVehicleStore.js';

test('records GitHub 409 and 422 separately without printing rejected content',async()=>{
  const statuses=[
    [409,'cannot lock ref: is at '+'a'.repeat(40)+' but expected '+'b'.repeat(40),'FIXED_STORE_CONFLICT','BRANCH_REF_CONFLICT'],
    [409,'sha does not match PRIVATE_CUSTOMER','FIXED_STORE_CONFLICT','FILE_SHA_REJECTED'],
    [422,'Validation Failed: PRIVATE_CUSTOMER','FIXED_STORE_UNPROCESSABLE','VALIDATION_REJECTED']
  ];
  for(const [status,message,code,reason] of statuses){
    let recorded;
    const storage=createPrivateGithubJsonStore({
      env:{GITHUB_CACHE_REPO:'fixture/private',GITHUB_CACHE_BRANCH:'snapshots',GITHUB_TOKEN:'fixture'},
      logStorageFailure:event=>{recorded=event;},
      fetchImpl:async(_url,options)=>options.method==='PUT'
        ?Response.json({message,errors:[]},{status,headers:{'x-github-request-id':'ABCD:123456'}})
        :Response.json({private:true})
    });
    await assert.rejects(storage.write('fixed-master/projection-'+'c'.repeat(64)+'.json',{private:'PRIVATE_CUSTOMER'},null),
      error=>error.code===code&&error.fixedDiagnostic.status===status);
    assert.equal(recorded.reason,reason);
    assert.equal(recorded.status,status);
    assert.equal(recorded.requestId,'ABCD:123456');
    assert.equal(recorded.objectVersion,'c'.repeat(12));
    assert.ok(!JSON.stringify(recorded).includes('PRIVATE_CUSTOMER'));
    if(reason==='BRANCH_REF_CONFLICT'){
      assert.equal(recorded.currentRef,'a'.repeat(12));
      assert.equal(recorded.expectedRef,'b'.repeat(12));
    }
  }
});

test('compares full and incremental storage with shared branch writes grouped or serialized',t=>{
  const scratch=resolve(tmpdir());
  const cwd=mkdtempSync(join(scratch,'opsmap-archive-write-test-'));
  assert.equal(dirname(resolve(cwd)),scratch);
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const git=(args,input)=>{
    const result=spawnSync('git',['-c','user.name=fixture','-c','user.email=fixture@example.invalid',...args],
      {cwd,input,encoding:'utf8'});
    return {status:result.status,out:result.stdout.trim(),error:result.stderr.trim()};
  };
  const run=(args,input)=>{
    const result=git(args,input);
    assert.equal(result.status,0,result.error);
    return result.out;
  };
  run(['init','--bare','--quiet']);
  const blob=value=>run(['hash-object','-w','--stdin'],value);
  const commit=(files,parent)=>{
    const tree=run(['mktree'],[...files].sort(([a],[b])=>a.localeCompare(b))
      .map(([file,sha])=>'100644 blob '+sha+'\t'+file+'\n').join(''));
    return run(['commit-tree',tree,...(parent?['-p',parent]:[]),'-m','isolated storage write']);
  };
  const paths=['coordinate','delivery','dispatch','fixed','national','orders','postal','wms'];
  const baseline=new Map([['queue.json',blob('initial queue')],...paths.map(path=>[path+'.json',blob('previous '+path)])]);
  const baselineCommit=commit(baseline);
  const nextFiles=new Map(paths.map(path=>[path+'.json',blob('verified '+path)]));
  const allJobs=paths.filter(path=>path!=='national').map(path=>[path+'.json',nextFiles.get(path+'.json')]);
  const checkpoints=Array.from({length:3},(_,i)=>['national-checkpoint-'+i+'.json',blob('completed scope '+i)]);
  const modes={full:[...allJobs,['national.json',nextFiles.get('national.json')]],
    incremental:[...allJobs,...checkpoints,['national.json',nextFiles.get('national.json')]]};

  const stats={};
  for(const [mode,writes] of Object.entries(modes))for(const serialize of [false,true]){
    const ref='refs/heads/'+mode+'-'+(serialize?'serialized':'concurrent');
    run(['update-ref',ref,baselineCommit]);
    const independentPaths=new Set(['postal.json','wms.json']);
    const splitRefs=new Map([...independentPaths].map(file=>[file,ref+'-'+file.slice(0,-5)]));
    for(const other of splitRefs.values())run(['update-ref',other,baselineCommit]);
    let head=baselineCommit, files=new Map(baseline), conflicts=0, survivors=0;
    for(const [i,[file,sha]] of writes.entries()){
      const oldHead=head, initial=new Map(files);
      const update=blob('lease renewal '+i);
      files.set('queue.json',update);
      head=commit(files,head);
      run(['update-ref',ref,head,oldHead]);
      if(independentPaths.has(file)){
        const state=new Map(baseline);
        state.set(file,sha);
        const separate=splitRefs.get(file);
        run(['update-ref',separate,commit(state,baselineCommit),baselineCommit]);
        assert.equal(run(['rev-parse',separate+':'+file]),sha);
        survivors++;
        continue;
      }
      const state=new Map(serialize?files:initial);
      state.set(file,sha);
      const parent=serialize?head:oldHead;
      const candidate=commit(state,parent);
      const updateResult=git(['update-ref',ref,candidate,parent]);
      if(serialize){
        assert.equal(updateResult.status,0,updateResult.error);
        head=candidate;files=state;survivors++;
      }else{
        assert.match(updateResult.error,/is at [0-9a-f]+ but expected [0-9a-f]+/);
        assert.equal(run(['rev-parse',ref]),head);
        assert.equal(run(['ls-tree',ref,file]),run(['ls-tree',baselineCommit,file]));
        conflicts++;
      }
    }
    if(serialize)for(const [file,sha] of nextFiles)assert.equal(run(['rev-parse',(splitRefs.get(file)??ref)+':'+file]),sha);
    assert.equal(files.get('queue.json'),blob('lease renewal '+(writes.length-1)));
    stats[mode+'-'+(serialize?'serialized':'concurrent')]={writes:writes.length,conflicts,survivors};
  }
  assert.deepEqual(stats,{
    'full-concurrent':{writes:8,conflicts:6,survivors:2},
    'full-serialized':{writes:8,conflicts:0,survivors:8},
    'incremental-concurrent':{writes:11,conflicts:9,survivors:2},
    'incremental-serialized':{writes:11,conflicts:0,survivors:11}
  });
  t.diagnostic(JSON.stringify(stats));
});
