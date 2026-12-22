import {loginFreshonOverHttp} from '../src/scraper/freshonHttpSession.js'
import {parseHistoryPage} from '../src/managerHistoryPage.mjs'
import {DatabaseSync} from 'node:sqlite'
import {gzipSync,gunzipSync} from 'node:zlib'
import {createHash,randomBytes} from 'node:crypto'
import {readFileSync,mkdirSync,existsSync,statfsSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
const root=join(process.env.LOCALAPPDATA,'OpsmapSalesReview27')
const hash=x=>createHash('sha256').update(x).digest('hex')
const safe=code=>{throw {reviewCode:code}}
const origin='https://mis.freshon.co.kr'
const log=x=>console.log(JSON.stringify(x))
function protect(){
 const k=new Date(Date.now()+9*3600000).toISOString().slice(11,16)
 if(k>='05:25'&&k<'08:00'||k>='20:30'&&k<'23:45')safe('PROTECTED_WINDOW')
 if(existsSync(join(root,'pause')))safe('PAUSE')
 const f=statfsSync(root)
 if(f.bavail*f.bsize<1024**3)safe('DISK')
}
async function confirmZeros(db,cookie,limit,find,salt,end){
 db.exec('CREATE TABLE IF NOT EXISTS corroboration(date TEXT,center TEXT,anchor TEXT,digest TEXT,ts TEXT,PRIMARY KEY(date,center))')
 const days=db.prepare('SELECT date,center,state,version,chk,n,total FROM d WHERE date<=? ORDER BY center,date').all(end)
 const saved=JSON.parse(readFileSync(process.argv[4]))
 const legacyCheck=rows=>hash(JSON.stringify(rows.map(([,v,n,k])=>JSON.stringify([v,n,k])).sort()))
 for(const t of saved.totals){
  if(t.date>end||days.some(d=>d.center==='011'&&d.date===t.date))continue
  const rows=saved.data.filter(x=>x.date===t.date).map(x=>[null,x.vehicle||'미배정',x.amount,x.deliveries])
  if(!rows.length||rows.reduce((s,x)=>s+x[2],0)!==t.sum)safe('LEGACY')
  days.push({center:'011',date:t.date,total:t.sum,n:rows.length,state:'OK',legacy:true,chk:legacyCheck(rows)})
 }
 days.sort((a,b)=>a.center.localeCompare(b.center)||a.date.localeCompare(b.date))
 const sample=days.find(d=>d.state==='EMPTY_PENDING')
 if(!sample)return
 let remaining=limit
 const fetchPage=async(center,start,finish)=>{
  if(--remaining<0)safe('LIMIT')
  protect()
  const date=start
  const t=Date.now()
  const form=new URLSearchParams({page:'0',isPaging:'true',isCount:'true',size:'3000',sort:'stock_date,ASC',excelFileNm:'baecha_list',logCd:center,calStartDate:start,calEndDate:finish,baecha:'2',shipGbn:'1',estCd:'',estName:'',cboStartCarSeq:'',cboStartCarSeqNm:'',cboEndCarSeq:'',cboEndCarSeqNm:''})
  const res=await fetch(origin+'/bo/wm/dispatch/baecha_list',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(25000),body:form,headers:{Accept:'application/json',Origin:origin,Referer:origin+'/bo/main#/bo/wm/dispatch/LOTMTR005_list',Cookie:cookie}})
  if(res.status===429)safe('RATE')
  if(res.status!==200||!res.headers.get('content-type')?.includes('application/json'))safe('AUTH_OR_STATUS')
  const bytes=Buffer.from(await res.arrayBuffer())
  if(bytes.length>8388608)safe('SIZE')
  const payload=JSON.parse(bytes.toString('utf8'))
  if(!Array.isArray(payload.data)||[payload.status,payload.statusCode,payload.code].some(x=>[401,403].includes(Number(x))))safe('AUTH_OR_FORMAT')
  db.prepare('INSERT INTO attempts VALUES(?,?,?,?,?)').run(date,center,'EVIDENCE_READ',new Date().toISOString(),Date.now()-t)
  await delay(950)
  return {payload,digest:hash(bytes)}
 }
 const priorProof=db.prepare("SELECT version FROM d WHERE state='ZERO_VERIFIED' AND version=? LIMIT 1").get(sample.version)
 const proof=priorProof?{digest:priorProof.version}:await fetchPage(sample.center,sample.date,sample.date)
 if(!priorProof&&(proof.digest!==sample.version||proof.payload.data.length||![proof.payload.status,proof.payload.statusCode].some(x=>String(x)==='200')))safe('EMPTY_FORMAT')
 const known=k=>find.get(hash(salt+k))?.id??safe('UNKNOWN')
 let count=0
 for(let i=0;i<days.length;i++){
  const first=days[i],{center}=first
  if(first.state!=='EMPTY_PENDING'||first.version!==proof.digest)continue
  const gap=(a,b)=>Date.parse(b.date)-Date.parse(a.date)===86400000&&a.center===b.center
  let j=i
  while(days[j+1]?.state==='EMPTY_PENDING'&&days[j+1].version===proof.digest&&gap(days[j],days[j+1])&&j-i<5)j++
  const group=days.slice(i,j+1),prior=days[i-1],next=days[j+1]
  const left=prior?.state==='OK'&&gap(prior,first)?prior:null
  const right=next?.state==='OK'&&gap(days[j],next)?next:null
  const anchor=priorProof&&!left?.legacy?(right||left):(left||right)
  i=j
  if(!anchor)continue
  const [lo,,hi]=[first.date,anchor.date,days[j].date].sort()
  const {payload,digest}=await fetchPage(center,lo,hi)
  let result
  try{result=parseHistoryPage(payload,anchor.date,center,anchor.legacy?()=>1:known)}catch(e){log({date:first.date,reason:e.reviewCode||'EVIDENCE'});continue}
  if(!result||result.amount!==anchor.total||result.rows.length!==anchor.n){log({date:first.date,reason:'ANCHOR',amount:result?.amount===anchor.total,rows:result?.rows.length===anchor.n});continue}
  if(anchor.legacy){
   if(legacyCheck(result.rows)!==anchor.chk){log({date:first.date,reason:'LEGACY_ROWS'});continue}
  }else{
   const {blob}=db.prepare('SELECT blob FROM d WHERE date=? AND center=?').get(anchor.date,center)
   const canonical=rows=>hash(JSON.stringify(rows.map(row=>JSON.stringify(row)).sort()))
   if(hash(blob)!==anchor.chk||canonical(JSON.parse(gunzipSync(blob)))!==canonical(result.rows))continue
  }
  db.exec('BEGIN IMMEDIATE')
  for(const d of group){
   if(db.prepare("UPDATE d SET state='ZERO_VERIFIED', total=0 WHERE date=? AND center=? AND state='EMPTY_PENDING' AND version=?").run(d.date,center,d.version).changes!==1)safe('CONFLICT')
   db.prepare('INSERT INTO corroboration VALUES(?,?,?,?,?)').run(d.date,center,anchor.date,digest,new Date().toISOString())
   count++
  }
  db.exec('COMMIT')
 }
 log({confirmed:count,requests:limit-remaining})
}
async function main(){
 mkdirSync(root,{recursive:true})
 const db=new DatabaseSync(join(root,'history.sqlite'))
 db.exec('PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS d(date TEXT,center TEXT,state TEXT,ts TEXT,version TEXT,bytes INTEGER,ms INTEGER,n INTEGER,total INTEGER,blob BLOB,chk TEXT,PRIMARY KEY(date,center)); CREATE TABLE IF NOT EXISTS aliases(id INTEGER PRIMARY KEY,h TEXT UNIQUE);CREATE TABLE IF NOT EXISTS meta(salt TEXT);CREATE TABLE IF NOT EXISTS attempts(date TEXT,center TEXT,state TEXT,ts TEXT,ms INTEGER);')
 db.exec('PRAGMA busy_timeout=3000;CREATE TABLE IF NOT EXISTS single_worker(id INTEGER PRIMARY KEY, pid INTEGER)')
 const pid=db.prepare('SELECT pid FROM single_worker WHERE id=1').get()?.pid
 if(pid){
  try{process.kill(pid,0);safe('BUSY')}catch(e){if(e.code!=='ESRCH')safe('BUSY')}
  db.prepare('DELETE FROM single_worker WHERE id=1 AND pid=?').run(pid)
 }
 db.prepare('INSERT INTO single_worker VALUES(1,?)').run(process.pid)
 process.once('exit',()=>{try{const guard=new DatabaseSync(join(root,'history.sqlite'));guard.prepare('DELETE FROM single_worker WHERE pid=?').run(process.pid);guard.close()}catch{}})
 const salt=db.prepare('SELECT salt FROM meta').get()?.salt||randomBytes(32).toString('hex')
 if(!db.prepare('SELECT 1 FROM meta').get())db.prepare('INSERT INTO meta VALUES(?)').run(salt)
 const find=db.prepare('SELECT id FROM aliases WHERE h=?'),add=db.prepare('INSERT INTO aliases(h) VALUES(?)')
 const alias=key=>{const h=hash(salt+key);return find.get(h)?.id??add.run(h).lastInsertRowid}
 const {userId,password}=JSON.parse(readFileSync(0,'utf8').trim().replace(/^\uFEFF/,''))
 const plan=[],start='2023-01-01',end=process.argv[2],limit=Number(process.argv[3])
 if(!/^20\d\d-\d\d-\d\d$/.test(end)||end>new Date().toISOString().slice(0,10)||!Number.isSafeInteger(limit)||limit<1)safe('PLAN')
 const old=JSON.parse(readFileSync(process.argv[4])).totals.map(t=>t.date)
 const done=db.prepare('SELECT state FROM d WHERE date=? AND center=?')
 for(let i=Date.parse(start);i<=Date.parse(end);i+=86400000){
  const date=new Date(i).toISOString().slice(0,10)
  for(const center of ['011','012','013']){
   if(center==='011'&&old.includes(date)&&process.argv[5]!=='uniform'||done.get(date,center))continue
   plan.push([date,center])
  }
 }
 const evidence=process.argv[5]==='evidence'
 if(!plan.length&&!evidence)return
 protect()
 const {cookie}=await loginFreshonOverHttp({origin,userId,password,signal:AbortSignal.timeout(20000)}).catch(()=>safe('LOGIN'))
 if(evidence)return confirmZeros(db,cookie,limit,find,salt,end)
 const status=db.prepare('INSERT INTO attempts VALUES(?,?,?,?,?)')
 let consecutive=0,count=0
 for(const [date,center] of plan.slice(0,limit)){
  for(let attempt=0;attempt<2;attempt++){
   protect()
   const t=Date.now()
   try{
    const form=new URLSearchParams({page:'0',isPaging:'true',isCount:'true',size:'3000',sort:'stock_date,ASC',excelFileNm:'baecha_list',logCd:center,calStartDate:date,calEndDate:date,baecha:'2',shipGbn:'1',estCd:'',estName:'',cboStartCarSeq:'',cboStartCarSeqNm:'',cboEndCarSeq:'',cboEndCarSeqNm:''})
    const res=await fetch(origin+'/bo/wm/dispatch/baecha_list',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(25000),body:form,headers:{Accept:'application/json',Origin:origin,Referer:origin+'/bo/main#/bo/wm/dispatch/LOTMTR005_list',Cookie:cookie}})
    if(res.status===429)safe('RATE')
    if(res.status>=500)safe('TRANSIENT')
    if(res.status!==200||!res.headers.get('content-type')?.includes('application/json'))safe('AUTH')
    const chunks=[];let size=0
    for await(const chunk of res.body){size+=chunk.length;if(size>8388608)safe('SIZE');chunks.push(chunk)}
    const bytes=Buffer.concat(chunks),payload=JSON.parse(bytes.toString('utf8'))
    if([payload.status,payload.statusCode,payload.code].some(x=>[401,403].includes(Number(x)))||!Array.isArray(payload.data))safe('AUTH_OR_FORMAT')
    const ms=Date.now()-t
    db.exec('BEGIN IMMEDIATE')
    const parsed=parseHistoryPage(payload,date,center,alias)
    const blob=gzipSync(JSON.stringify(parsed?.rows||[])),check=hash(blob)
    const state=parsed?'OK':'EMPTY_PENDING'
    db.prepare('INSERT INTO d VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(date,center,state,new Date().toISOString(),hash(bytes),size,ms,parsed?.rows.length||0,parsed?.amount??null,blob,check)
    const saved=db.prepare('SELECT blob,chk FROM d WHERE date=? AND center=?').get(date,center)
    if(hash(saved.blob)!==saved.chk||JSON.parse(gunzipSync(saved.blob)).reduce((s,x)=>s+x[2],0)!==(parsed?.amount??0))safe('SAVE')
    status.run(date,center,state,new Date().toISOString(),ms);db.exec('COMMIT')
    consecutive=0;count++
    if(limit<=12||count%100===0)log({date,center,state,count,ms,size,gz:blob.length,rows:parsed?.rows.length||0,total:parsed?.amount??null})
    break
   }catch(e){
    if(db.isTransaction)db.exec('ROLLBACK')
    const code=e.reviewCode||(['TimeoutError','TypeError'].includes(e.name)?'TRANSIENT':'LOCAL')
    status.run(date,center,code,new Date().toISOString(),Date.now()-t)
    log({date,center,code})
    if(['AUTH','RATE','AUTH_OR_FORMAT','SAVE','LOCAL'].includes(code))safe(code)
    if(code==='TRANSIENT'&&!attempt){await delay(5000);continue}
    if(++consecutive>=6)safe('REVIEW')
    break
   }
  }
  if(count<limit)await delay(850)
 }
 db.close()
}
main().catch(e=>{log({stop:e.reviewCode||'LOCAL'});process.exitCode=1})
