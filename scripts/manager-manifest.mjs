import {inputSchema,resultSchema,kinds,validateInput,sha} from '../src/managerContract.mjs'
import {digest} from '../src/salesPacket.mjs'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join,dirname} from 'node:path'
const [dir,repo,commit]=process.argv.slice(2)
if(!/^[a-f0-9]{40}$/.test(commit))throw Error('COMMIT')
const outputs=new Map()
function stage(path,value){
 const b=Buffer.from(JSON.stringify(value)+'\n')
 outputs.set(path,b)
 return sha(b)
}
const inputs=[]
let source,asOf
for(const kind of kinds){
 const record=JSON.parse(readFileSync(join(dir,kind+'-v4.json')))
 const p=record.packet
 validateInput(p)
 source??=record.source;asOf??=p.window.end
 if(!/^[a-f0-9]{64}$/.test(source)||record.source!==source||record.check!==digest([source,p])||p.kind!==kind||asOf!==p.window.end)throw Error('SOURCE')
 const name=asOf+'-'+p.version.slice(0,12)+'.json'
 const path='long-v4/input/'+kind+'/'+name
 inputs.push({kind,path,source,window:p.window,version:p.version,sha256:stage(path,p),inbox:'long-v4/inbox/'+kind+'/'+name,complete:true,observations:p.current.observations,missing:[],active:p.metrics.now_active,noDispatch:p.metrics.now_zero,holiday:null})
}
stage('long-v4/schema/input.schema.json',inputSchema)
stage('long-v4/schema/result.schema.json',resultSchema)
stage('long-v4/manifest.json',{ready:true,scope:'PRIVATE_REVIEW_ONLY',asOf,source,validator:{schema:4,commit},privacy:'aggregates only, small district and brand buckets merged, pseudonymous rounded contributors',createdAt:new Date().toISOString(),inputs})
for(const [path,b] of outputs){
 const f=join(repo,path)
 mkdirSync(dirname(f),{recursive:true})
 writeFileSync(f,b,{flag:'wx',mode:0o600})
}
console.log('verified',inputs.length,[...outputs.values()].reduce((a,b)=>a+b.length,0))
