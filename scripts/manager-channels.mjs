// Offline, read-only source. The delivery rows carry no historical sales-channel field.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join,relative,resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import X from 'xlsx'
import {vault} from '../src/managerVault.mjs'
const [dir,review]=process.argv.slice(2)
const check=x=>{if(!x)throw Error('CHANNEL_CHECK')}
check(relative(process.cwd(),resolve(review)).startsWith('..'))
const [s,k]=readFileSync(0,'utf8').trim().split(/\s+/)
const store=vault(dir,Buffer.from(k,'base64'))
const {files,index,version}=store.get('index')
const {meta,aliases}=store.get('identity',files.identity)
const lookup=new Map(aliases.map(x=>[x.h,x.id]))
const scope=JSON.parse(Buffer.from(s,'base64')).rows
const brands=new Set()
for(const x of scope)if(x.brand==='척척밥상'){
 const id=lookup.get(createHash('sha256').update(meta.salt+x.customerCode.trim().toUpperCase()).digest('hex'))
 if(id)brands.add(id)
}
const end=index.end,start=new Date(Date.parse(end)-(new Date(end).getUTCDay()+6)%7*86400000).toISOString().slice(0,10)
const prev=d=>new Date(Date.parse(d)-7*86400000).toISOString().slice(0,10)
const prevStart=prev(start),prevEnd=prev(end),names=['오산','영남','호남']
const book=X.readFile(join(review,'source24','센터별_현행판_검산.xlsx'))
const [_,header,...entries]=X.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,defval:''})
check(header[18]==='N+ 표기 고객'&&header[19]==='N+ 표기 금액')
const sample={date:end,rows:names.map(center=>{
 const r=entries.find(row=>row[0]===end&&row[1]===center)
 check(r&&r[5]===r[6]&&r[5]===index.summary.find(d=>d.center===center&&d.date===end).amount&&r[7]===0&&r[11]===0&&Number.isSafeInteger(r[18])&&Number.isSafeInteger(r[19]))
 return {center,stores:r[18],amount:r[19]}
})}
const maps=[new Map(),new Map()]
const want=new Set()
for(let d=start;d<=end;d=new Date(Date.parse(d)+86400000).toISOString().slice(0,10)){
 want.add(d);want.add(prev(d))
}
for(const [i,center] of names.entries()){
 const pending=new Set(want)
 for(const month of new Set([...want].map(d=>d.slice(0,7)))){
  const path='source/'+month+'/01'+(i+1)
  check(files[path])
  for(const d of store.get(path,files[path])){
   if(!want.has(d.date))continue
   check(d.center==='01'+(i+1)&&pending.delete(d.date))
   const rows=JSON.parse(gunzipSync(Buffer.from(d.blob,'base64'),{maxOutputLength:8388608}))
   check(rows.length===d.n&&rows.reduce((a,x)=>a+x[2],0)===d.total&&d.total===index.summary.find(t=>t.center===center&&t.date===d.date).amount)
   const tag=d.date>=start?'now':'prev'
   for(const [id,,v,,province,district] of rows){
    const map=maps[brands.has(id)?0:1],key=JSON.stringify([center,province,district])
    if(!map.has(key))map.set(key,{center,province,district,now:0,prev:0,seen:{now:new Set(),prev:new Set()}})
    const b=map.get(key)
    b[tag]+=v;b.seen[tag].add(id)
   }
  }
 }
 check(!pending.size)
}
const entriesOf=map=>[...map.values()].map(({seen,...x})=>({...x,stores:seen.now.size,prevStores:seen.prev.size}))
const channels=[
 {name:'척척밥상',basis:'현행 등록 브랜드로 재분류한 배송금액. 배송 당시 판매유형과 구분',rows:entriesOf(maps[0])},
 {name:'RS',basis:'배송일 기준 공식 분류 미확보',rows:[]},
 {name:'브랜드 미분류',basis:'현행 척척밥상 연결 외 모든 거래. 일반 거래로 단정하지 않음',rows:entriesOf(maps[1])}]
for(const channel of channels)console.log(channel.name,channel.rows.length,...['now','prev'].map(k=>channel.rows.reduce((a,b)=>a+b[k],0)))
const output=join(review,'manager31')
mkdirSync(output,{recursive:true})
writeFileSync(join(output,'channels-v2.json'),JSON.stringify({version,start,end,prevStart,prevEnd,channels,sample}),{mode:0o600,flag:'wx'})