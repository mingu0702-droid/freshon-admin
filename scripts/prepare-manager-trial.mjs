import {writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {buildReport} from '../src/managerReport.mjs'
import {languagePacket} from '../src/managerLanguage.mjs'
const root=process.argv[2],data=[],totals=[]
for(let i=0;i<60;i++){
 const date=new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10)
 const rows=['101','102','미배정','직송'].map((vehicle,j)=>({date,vehicle,code:'예시'+j,center:'합성',province:'가상지역',amount:(j+1)*100+(i%4+1)*13,deliveries:1}))
 totals.push({date,rows:4,n:4,sum:rows.reduce((s,x)=>s+x.amount,0)})
 data.push(...rows)
}
for(const kind of ['day','week','month']){
 const freq=kind==='day'?'daily':kind+'ly'
 const p=languagePacket({...buildReport({data,totals},{end:'2025-02-28',kind}),version:'synthetic-semantic-v3'},new Set(['가상지역']))
 const dir=join(root,'input',freq)
 mkdirSync(dir,{recursive:true})
 writeFileSync(join(dir,'sample.json'),JSON.stringify(p,null,2),{flag:'wx'})
 console.log(freq,p.version.slice(0,8),p.metrics.now_pending,p.metrics.now_excluded)
}
