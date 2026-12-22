import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {planAnalysis} from '../src/managerCadence.mjs'
import {sha,validateInput} from '../src/managerContract.mjs'
const [repo,pin]=process.argv.slice(2)
const manifest=readFileSync(join(repo,'long-v4/manifest.json'))
if(sha(manifest)!==pin)throw Error('PIN')
const m=JSON.parse(manifest),inbox={}
for(const e of m.inputs){
 const file=readFileSync(join(repo,e.path))
 if(sha(file)!==e.sha256)throw Error('DIGEST')
 const p=JSON.parse(file)
 validateInput(p)
 if(p.kind!==e.kind||p.version!==e.version||JSON.stringify(p.window)!==JSON.stringify(e.window))throw Error('BINDING')
 if(existsSync(join(repo,e.inbox)))inbox[e.kind]={path:e.inbox}
}
const plan=planAnalysis(m,{inbox})
const dir=join(repo,'long-v4/periods')
mkdirSync(dir,{recursive:true})
const out=join(dir,m.asOf+'-'+pin.slice(0,12)+'.json')
writeFileSync(out,JSON.stringify({manifestSha256:pin,generatedAt:new Date().toISOString(),mode:'REVIEW_ONLY_NO_SCHEDULE',...plan},null,2)+'\n',{flag:'wx'})
console.log(plan.periods.map(x=>x.kind+' '+x.reason).join(', '))
