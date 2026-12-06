import assert from 'node:assert/strict';
import test from 'node:test';
import {verifyStagePilotReadCredential} from '../src/opsmapStagePilotTransport.js';

const repository='mingu0702-droid/freshon-cache';
const privateRepository={full_name:repository,private:true};
const ownerRole={...privateRepository,permissions:{pull:true,push:true,admin:true}};
const denial=()=>Response.json({message:'Resource not accessible by personal access token'},
  {status:403,headers:{'x-accepted-github-permissions':'administration=read'}});

function github({info=ownerRole,repositories=[privateRepository],links,administration=denial}={}) {
  return (input,init)=>{
    const url=new URL(input);
    assert.equal(url.origin,'https://api.github.com');
    assert.equal(init.method,'GET');
    assert.equal(init.redirect,'error');
    if(url.pathname==='/repos/'+repository)return Response.json(info);
    if(url.pathname==='/repos/'+repository+'/actions/permissions')return administration();
    assert.equal(url.pathname+url.search,'/user/repos?visibility=private&per_page=2');
    return Response.json(repositories,{headers:links?{link:links}:{}});
  };
}

test('an explicit fine-grained token can have a repository owner role and read-only token access',async()=>{
  await verifyStagePilotReadCredential('github_pat_stage_fixture',true,Date.now()+5_000,github());
});

test('an explicit token fails closed if repository scope or GitHub denial is inconclusive',async()=>{
  const ambiguous=[
    github({repositories:[privateRepository,{full_name:'other/private',private:true}]}),
    github({links:'<https://api.github.com/user/repos?page=2>; rel="next"'}),
    github({info:{...ownerRole,allow_merge_commit:false}}),
    github({administration:()=>Response.json({enabled:true})}),
    github({administration:()=>Response.json({message:'API rate limit exceeded'},{status:403})})
  ];
  for(const fetch of ambiguous){
    await assert.rejects(verifyStagePilotReadCredential('github_pat_stage_fixture',true,Date.now()+5_000,fetch),
      {code:'OPSMAP_PILOT_READ_CREDENTIAL_UNVERIFIED'});
  }
});

test('the fine-grained path is unavailable to a fallback credential or classic token',async()=>{
  for(const [token,explicit] of [['github_pat_stage_fixture',false],['ghp_fixture',true]]){
    await assert.rejects(verifyStagePilotReadCredential(token,explicit,Date.now()+5_000,github()),
      {code:'OPSMAP_PILOT_READ_CREDENTIAL_UNVERIFIED'});
  }
});

test('an independently read-only repository role remains supported',async()=>{
  await verifyStagePilotReadCredential('ghs_fixture',false,Date.now()+5_000,
    github({info:{...privateRepository,permissions:{pull:true,push:false,admin:false}}}));
});
