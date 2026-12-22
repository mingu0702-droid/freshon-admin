// Isolated report exchange. No network or scheduling, no credentials.
import {readFileSync,writeFileSync,existsSync,mkdirSync,realpathSync} from 'node:fs'
import {resolve,dirname,relative,join,isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'
import {packet} from '../src/salesPacket.mjs'
import {publish,display,verify,headings,rollback} from '../src/salesPublication.mjs'
const [op,folder,kind,end,file,previous]=process.argv.slice(2)
const read=f=>JSON.parse(readFileSync(f,'utf8'))
const repo=realpathSync(fileURLToPath(new URL('../',import.meta.url)))
function save(path,v){
 mkdirSync(dirname(path),{recursive:true})
 const bytes=JSON.stringify(v,null,2)+'\n'
 if(existsSync(path)&&readFileSync(path,'utf8')===bytes)return
 writeFileSync(path,bytes,{flag:'wx',mode:0o600})
}
try{
 if(op==='fixtures'){
  for(const mode of ['week','month']){
   const dates=Array.from({length:59},(_,i)=>new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10))
   const data=dates.map((date,i)=>({date,center:'A',vehicle:'101',code:'sample',amount:10000+i*100,deliveries:1}))
   const totals=data.map(x=>({date:x.date,sum:x.amount,rows:1,n:1,observedAt:x.date+'T08:00:00Z'}))
   const p=packet({data,totals},mode,dates.at(-1))
   const out={kind:mode,window:p.window,version:p.version,writtenAt:'2025-03-01T00:00:00.000Z',
    sections:headings.map((title,i)=>[{text:i===0?'합성 배송금액은 {now_total}원입니다.':title+' 합성 시험 문장입니다.',refs:['now_total']}])}
   verify(p,out)
   const base=join(repo,'review/sales-reports')
   save(join(base,'input',mode+'ly','sample.json'),p)
   save(join(base,'analysis',mode+'ly','sample.json'),out)
  }
 }else{
  const root=realpathSync(folder),dir=relative(repo,root)
  if(!isAbsolute(dir)&&!dir.startsWith('..'+(process.platform==='win32'?'\\':'/'))&&dir!=='..')throw Error()
  const p=packet(read(join(root,'anon.json')),kind,end,{catalog:read(join(root,'approved.json')).catalog})
  if(op==='prepare')save(join(root,'input',kind+'ly',end,p.version+'.json'),p)
  else if(op==='verify')verify(p,read(file))
  else if(op==='approve')console.log(publish(join(root,'analysis'),p,read(file),{approved:true,previous:previous||null}))
  else if(op==='rollback')console.log(rollback(join(root,'analysis'),p,file,previous))
  else if(op==='status')console.log(display(join(root,'analysis'),p).state)
  else throw Error()
 }
 console.log('OK')
}catch{process.exitCode=1;console.error('REPORT_REJECTED')}
