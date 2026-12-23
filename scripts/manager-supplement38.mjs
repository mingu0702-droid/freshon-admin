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

 const {userId,password}=JSON.parse(auth);auth.fill(0)
 const db=sealedFiles(join(lab,'review37'),v)
 const {tagOf}=await import('../src/managerChannel38.mjs')
 const end=base.index.end
 let calls=0,bytes=0,cookie
 for(const offset of [0,1,7,8,3,4,5,6])for(const center of ['012','013']){
 const date=new Date(Date.parse(end)-86400000*offset).toISOString().slice(0,10)
 const key='source/'+date.slice(0,7)+'/'+center
 const d=store.get(key,files[key]).find(t=>t.date===date)
 const ref='fresh38-'+hash(d.blob)
 if(db.has(ref)||db.has('diff-'+ref))continue
 const rows=JSON.parse(gunzipSync(Buffer.from(d.blob,'base64')))
 const limit=16,narrow=false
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

 marks.push(tagOf(label));return id
 })
 if(!page||page.amount!==d.total||rows.length!==page.rows.length){const diff=[page?.amount-d.total,page?.rows.length-rows.length];console.log(date,center,'REVISION',...diff);db.put('diff-'+ref,{date,center,diff});continue}
 const lookup=new Map(),keyFor=r=>JSON.stringify([r[0],r[2],r[3]])
 page.rows.forEach((r,i)=>{const k=keyFor(r);if(!lookup.has(k))lookup.set(k,[]);lookup.get(k).push([marks[i],r])})
 const counts=new Map()
 for(const r of rows)counts.set(keyFor(r),(counts.get(keyFor(r))||0)+1)
 let diff=0
 const tags=rows.map(r=>{
 const a=lookup.get(keyFor(r))
 if(!a||a.length!==counts.get(keyFor(r))||!a.every(([t])=>t===a[0][0]))return -1
 if(!a.some(([,x])=>JSON.stringify(x)===JSON.stringify(r)))diff++
 return a[0][0]})
 db.put(ref,{date,center,tags,diff})
 console.log(date,center,'미일치',tags.filter(t=>t<0).length,'호차지역 차이',diff)
 console.log(date,center,rows.length,page.amount,tags.filter(x=>x===1).length,tags.filter(x=>x>2).length)
 }
 console.log({calls,bytes})
}
main().catch(e=>{console.error(e.reviewCode||'SOURCE_UNAVAILABLE');process.exitCode=1})
