// Limited, interactive private MIS verification. No job, configuration or archive mutation.
import {readFileSync,writeFileSync,renameSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {loginFreshonOverHttp} from '../src/scraper/freshonHttpSession.js'
import {parseHistoryPage} from '../src/managerHistoryPage.mjs'
import {naverMark,naverReader} from '../src/managerNaver.mjs'
import {localGit,sealedFiles} from '../src/managerLocalGit.mjs'
import {releaseStore} from '../src/managerRelease.mjs'
import {openVault,vault} from '../src/managerVault.mjs'
const origin='https://mis.freshon.co.kr'
const check=(v,code)=>{if(!v)throw Object.assign(Error(),{reviewCode:code})}
const hash=x=>createHash('sha256').update(x).digest('hex')
const root=join(process.env.LOCALAPPDATA,'OpsmapSalesReview27')
function protect(){
 const k=new Date(Date.now()+9*3600000).toISOString().slice(11,16)
 check(!(k>='05:25'&&k<'08:00'||k>='20:30'&&k<'23:45'||existsSync(join(root,'pause'))),'PROTECTED_WINDOW')
}
async function main(){
 protect()
 const [dir,lab,out]=process.argv.slice(2)
 const [k,v,auth]=readFileSync(0,'utf8').trim().split(/\s+/).map(x=>Buffer.from(x,'base64'))
 const store=vault(dir,k),base=openVault(store),git=localGit(join(lab,'journal.git'))
 const src=await releaseStore(git,v).retrieve(base,git.inspect().sha)
 const {files}=store.get('index'),{meta,aliases}=store.get('identity',files.identity)
 const ids=new Map(aliases.map(x=>[x.h,x.id]))
 const folder=join(lab,'naver'),overlays=sealedFiles(folder,v),path=join(folder,'ready.json')
 const refs=existsSync(path)?JSON.parse(readFileSync(path)).refs:[]
 const done=new Set(refs.map(ref=>overlays.read(ref)).filter(d=>d.binding===src.version).map(d=>d.date+d.center))
 const start='2026-09-01',limit=Number(process.argv[5]||12)
 check(Number.isInteger(limit)&&limit>0&&limit<=286,'LIMIT')
 const evidence=JSON.parse(readFileSync(join(out,'naver-evidence.json')))
 check(evidence.version===base.version,'VERSION')
 const {userId,password}=JSON.parse(auth);auth.fill(0)
 let cookie,calls=0,narrow=!refs.some(ref=>overlays.read(ref).mode==='all'),bytes=0
 process.on('exit',()=>console.log('REQUESTS',calls,'BYTES',bytes,'DONE',done.size))
 const end=base.index.end,centers=['오산','영남','호남']
 const span=(Date.parse(end)-Date.parse(start))/86400000
 const offsets=[...new Set([0,1,7,8,...Array.from({length:span+1},(_,i)=>span-i)])]
 for(const offset of offsets)for(const [i,name] of centers.entries()){
  const date=new Date(Date.parse(end)-offset*86400000).toISOString().slice(0,10),center='01'+(1+i)
  const prior=evidence.days.find(x=>x.date===date&&x.center===name)
  if(done.has(date+name))continue
  const current=src.index.summary.find(x=>x.date===date&&x.center===name)
  if(current?.empty&&current.amount===0)continue
  if(calls>=limit)return
  try{
  const key='source/'+date.slice(0,7)+'/'+center
  const d=store.get(key,files[key]).find(t=>t.date===date)
  check(d&&d.total===src.index.summary.find(t=>t.date===date&&t.center===name)?.amount,'VERSION')
  const rows=JSON.parse(gunzipSync(Buffer.from(d.blob,'base64')))
  check(rows.length===d.n&&rows.reduce((a,x)=>a+x[2],0)===d.total,'SOURCE')
  // Verified zero-hit controls need no remote request. Test a narrow keyword first.
  const tags=new Map(),keyOf=x=>JSON.stringify(x.slice(0,6))
  if(prior?.stores!==0){
   await delay(1200);protect()
   if(!cookie)({cookie}=await loginFreshonOverHttp({origin,userId,password,signal:AbortSignal.timeout(20000)}))
   const filter=narrow?'N+':''
   const form=new URLSearchParams({page:'0',isPaging:'true',isCount:'true',size:'3000',sort:'stock_date,ASC',excelFileNm:'baecha_list',logCd:center,calStartDate:date,calEndDate:date,baecha:'2',shipGbn:'1',estCd:'',estName:filter,cboStartCarSeq:'',cboStartCarSeqNm:'',cboEndCarSeq:'',cboEndCarSeqNm:''})
   protect();check(++calls<=limit,'LIMIT')
   const res=await fetch(origin+'/bo/wm/dispatch/baecha_list',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(25000),body:form,headers:{Accept:'application/json',Origin:origin,Referer:origin+'/bo/main#/bo/wm/dispatch/LOTMTR005_list',Cookie:cookie}})
   check(res.status===200&&res.headers.get('content-type')?.includes('application/json'),'HTTP_'+res.status)
   const chunks=[];let size=0
   for await(const chunk of res.body){size+=chunk.length;check(size<=8388608,'SIZE');chunks.push(chunk)}
   bytes+=size
   const payload=JSON.parse(Buffer.concat(chunks).toString('utf8')),marks=[]
   const page=parseHistoryPage(payload,date,center,(code,label)=>{
    const id=ids.get(hash(meta.salt+code))
    check(id&&typeof label==='string'&&label.trim(),'CUSTOMER_BINDING')
    marks.push(naverMark(label));return id
   })
   console.log(date,center,calls,size,page?.rows.length,marks.filter(Boolean).length)
   if(!page&&!prior&&filter&&[payload.status,payload.statusCode].some(x=>String(x)==='200')&&payload.data.length===0){
    check(done.size>0,'KEYWORD_UNKNOWN')
   }else if(filter&&prior&&(!page||page.amount!==prior.amount&&page.amount!==d.total)){
    narrow=false
    console.log('KEYWORD_INCOMPLETE')
    continue
   }
   if(page){
   const complete=page.rows.length===d.n&&page.amount===d.total
   if(complete)narrow=false
   check(complete||filter&&marks.every(Boolean)&&(!prior||page.amount===prior.amount&&new Set(page.rows.map(x=>x[0])).size===prior.stores),'REVISION')
   for(const [j,row] of page.rows.entries()){
    const id=keyOf(row)
    if(!tags.has(id))tags.set(id,[])
    tags.get(id).push(marks[j])
   }
   for(const row of rows){
    const arr=tags.get(keyOf(row))
    check(!complete||arr?.length,'MISMATCH')
    row[6]=arr?.pop()?'네이버':'미분류'
   }
   check([...tags.values()].every(a=>!a.length),'UNBOUND')
   }else{
    check(!prior&&filter&&[payload.status,payload.statusCode].some(x=>String(x)==='200')&&payload.data.length===0,'EMPTY')
    for(const row of rows)row[6]='미분류'
   }
  }else for(const row of rows)row[6]='미분류'
  const hits=rows.filter(x=>x[6]==='네이버')
  const day={date,center:name,rows,total:d.total,amount:hits.reduce((a,x)=>a+x[2],0),stores:new Set(hits.map(x=>x[0])).size,binding:src.version,version:hash(JSON.stringify(rows))}
  check(!prior||prior.stores===day.stores&&prior.amount===day.amount,'CONTROL')
  naverReader([day])
  const {rows:_,...proof}=day
  proof.mode=prior?.stores===0?'prior':narrow?'keyword':'all'
  proof.hitIndexes=rows.flatMap((row,j)=>row[6]==='네이버'?[j]:[])
  proof.sourceHash=hash(d.blob)
  const ref=overlays.put(hash(JSON.stringify(proof)),proof)
  done.add(date+name)
  refs.push(ref)
  writeFileSync(path+'.tmp',JSON.stringify({refs}));renameSync(path+'.tmp',path)
  console.log('VERIFIED',date,center,day.stores,day.amount)
  }catch(e){
   const reason=e.reviewCode||'UNAVAILABLE'
   console.log('PENDING',date,center,reason)
   if(!['CONTROL','MISMATCH','UNBOUND','REVISION','CUSTOMER_BINDING'].includes(reason))throw e
  }
 }
}
main().catch(e=>{console.log('STOP',e.reviewCode||'UNAVAILABLE');process.exitCode=1})
