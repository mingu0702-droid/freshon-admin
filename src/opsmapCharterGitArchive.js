import {execFile} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';

const exec=promisify(execFile);
const remote='ssh://git@ssh.github.com:443/mingu0702-droid/opsmap-charter-rates.git';
const knownHost='[ssh.github.com]:443 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl\n';
const file='latest.json';
const limit=128*1024;
const oid=/^[a-f0-9]{40}$/;
const fail=code=>Object.assign(Error(code),{code});

export function createOpsmapCharterGitArchive(encoded,{verification=false}={}) {
  const secret=Buffer.from(encoded||'','base64');
  if(secret.length>4096||secret.toString('base64')!==encoded||
      !/^-----BEGIN OPENSSH PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END OPENSSH PRIVATE KEY-----\r?\n$/.test(secret.toString('utf8')))
    throw fail('CHARTER_RATES_GIT_KEY');
  const ref=verification?'refs/heads/verification':'refs/heads/main';
  const env={
    PATH:process.env.PATH??process.env.Path,
    ...(process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{}),
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
    GIT_TERMINAL_PROMPT:'0',GIT_ALLOW_PROTOCOL:'ssh',
    GIT_SSH_COMMAND:'ssh -F none -i deploy-key -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o PasswordAuthentication=no -o ConnectTimeout=5 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=known-hosts -o GlobalKnownHostsFile=none -o HostKeyAlgorithms=ssh-ed25519'
  };

  async function access(handle) {
    const directory=await mkdtemp(join(tmpdir(),'opsmap-charter-'));
    const run=(args,maxBuffer=limit)=>exec('git',args,{cwd:directory,env,timeout:8000,maxBuffer,windowsHide:true});
    try{
      await writeFile(join(directory,'deploy-key'),secret,{mode:0o600});
      await writeFile(join(directory,'known-hosts'),knownHost,{mode:0o600});
      await run(['init','--quiet','--bare']);
      let sha=null;
      try{
        await run(['fetch','--quiet','--depth=1','--no-tags',remote,ref]);
        sha=(await run(['rev-parse','--verify','FETCH_HEAD'])).stdout.trim();
        if(!oid.test(sha))throw fail('CHARTER_RATES_GIT_HEAD');
      }catch(error){
        if(!error.stderr?.includes("couldn't find remote ref "+ref))throw error;
      }
      return await handle(run,sha,directory);
    }catch(error){
      if(/^(?:CHARTER_RATES_GIT_[A-Z_]+|FIXED_STORE_CONFLICT)$/.test(error.code||''))throw error;
      throw fail('CHARTER_RATES_GIT_UNAVAILABLE');
    }finally{await rm(directory,{recursive:true,force:true});}
  }

  async function read(name,max=limit) {
    if(name!==file||!Number.isSafeInteger(max)||max>limit)throw fail('CHARTER_RATES_GIT_SCOPE');
    return access(async(run,sha)=>{
      const value=sha?JSON.parse((await run(['show',sha+':'+file],max)).stdout):null;
      return {value,sha};
    });
  }
  async function write(name,value,expected) {
    const content=JSON.stringify(value);
    if(name!==file||!content||Buffer.byteLength(content)>limit||expected!==null&&!oid.test(expected||''))
      throw fail('CHARTER_RATES_GIT_SCOPE');
    return access(async(run,sha,directory)=>{
      if(sha!==expected)throw fail('FIXED_STORE_CONFLICT');
      // A dedicated root-level file carries only the encrypted payload.
      await writeFile(join(directory,file),content,{mode:0o600});
      const blob=(await run(['hash-object','-w','--',file])).stdout.trim();
      if(!oid.test(blob))throw fail('CHARTER_RATES_GIT_BLOB');
      await run(['update-index','--add','--cacheinfo','100644,'+blob+','+file]);
      const tree=(await run(['write-tree'])).stdout.trim();
      if(!oid.test(tree))throw fail('CHARTER_RATES_GIT_TREE');
      const commit=(await run(['-c','user.name=Opsmap Charter','-c','user.email=opsmap-charter@users.noreply.github.com',
        'commit-tree',tree,...(sha?['-p',sha]:[]),'-m','Update verified charter tariff archive'])).stdout.trim();
      if(!oid.test(commit))throw fail('CHARTER_RATES_GIT_COMMIT');
      try{await run(['push','--porcelain',remote,commit+':'+ref]);}
      catch(error){
        if(/\[(?:remote )?rejected\].*(?:fetch first|non-fast-forward|already exists|failed to update ref)/i.test(
          [error.stdout,error.stderr].join('\n')))throw fail('FIXED_STORE_CONFLICT');
        throw error;
      }
    });
  }
  return {read,readRaw:async(name,max)=>(await read(name,max)).value,write};
}
