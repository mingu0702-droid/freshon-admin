import {vault,openVault} from '../src/managerVault.mjs'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,openSync,readSync,closeSync} from 'node:fs'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {projectedRange} from '../src/managerProjection.mjs'
const hash=b=>createHash('sha256').update(b).digest('hex')
const [mode,root,base,dir]=process.argv.slice(2)
const store=vault(root,Buffer.from(readFileSync(0,'utf8').trim(),'base64'))
const names=['오산','영남','호남']
const code=c=>'01'+(names.indexOf(c)+1)
const check=ok=>{if(!ok)throw Error('CHECK')}
async function save(){
 const files={}
 const put=(k,v)=>{files[k]=store.put(k,v)}
 const db=new DatabaseSync(join(base,'history.sqlite'),{readOnly:true})
 const ref=JSON.parse(readFileSync(join(dir,'history.json'))).index
 const fd=openSync(join(dir,'장기검산.mis'),'r')
 function bytes([p,n,h]){
  const b=Buffer.alloc(n)
  check(readSync(fd,b,0,n,p)===n&&hash(b)===h)
  return b
 }
 const index=JSON.parse(gunzipSync(bytes(ref)))
 const evidence=db.prepare('SELECT * FROM corroboration').all()
 put('evidence',evidence)
 put('identity',{meta:db.prepare('SELECT * FROM meta').get(),aliases:db.prepare('SELECT * FROM aliases').all()})
 const prepared={}
 function pack(block,dest,name){
  dest[block[0]]=bytes(block).toString('base64')
  block.push(name)
 }
 for(const block of Object.values(index.prepared))pack(block,prepared,'prepared')
 put('prepared',prepared)
 const source=db.prepare('SELECT * FROM d WHERE center=? AND substr(date,1,7)=? ORDER BY date')
 const keys=[...new Set(index.summary.map(x=>x.date.slice(0,7)+'/'+code(x.center)))]
 for(const id of keys){
  const [m,c]=id.split('/')
  const records=source.all(c,m)
  check(records.length&&records.every(t=>['OK','ZERO_VERIFIED'].includes(t.state)&&hash(t.blob)===t.chk))
  put('source/'+id,records.map(t=>({...t,blob:Buffer.from(t.blob).toString('base64')})))
  const totals={},details={}
  for(const month of index.months.filter(t=>t.start.startsWith(m)&&code(t.center)===c)){
   for(const [a,b,shops] of Object.values(month.scopes)){
    pack(a,totals,'rollup/'+id);pack(b,totals,'rollup/'+id)
    for(const v of Object.values(shops||{}))pack(v,details,'detail/'+id)
   }
  }
  put('rollup/'+id,totals);put('detail/'+id,details)
 }
 db.close();closeSync(fd)
 store.put('index',{files,index,version:ref[2]})
}
async function verify(){
 const {files,index}=store.get('index')
 const evidence=new Set(store.get('evidence',files.evidence).map(x=>x.date+x.center))
 const ids=new Set(store.get('identity',files.identity).aliases.map(x=>x.id))
 const rows=new Map(index.summary.map(t=>[t.date+code(t.center),t]))
 check(rows.size===index.summary.length)
 let count=0,total=0,parts=0,days=0
 for(const [name,digest] of Object.entries(files)){
  const v=store.get(name,digest)
  if(!name.startsWith('source/'))continue
  parts++
  for(const d of v){
   const k=d.date+d.center,p=rows.get(k),b=Buffer.from(d.blob,'base64')
   check(p&&hash(b)===d.chk&&p.amount===d.total&&p.amount===p.assigned+p.pending+p.excluded)
   const a=JSON.parse(gunzipSync(b))
   check(a.length===d.n&&a.every(x=>ids.has(x[0]))&&a.reduce((s,x)=>s+x[2],0)===d.total)
   if(!a.length)check(evidence.has(k)&&p.empty)
   days++;rows.delete(k);count+=a.length;total+=d.total
  }
 }
 const data=openVault(store)
 const x=await projectedRange(data.index,data.read,'2023-01-01',index.end,names)
 check(rows.size===0&&!x.missing&&x.a.amount===total&&x.a.stores===ids.size)
 console.log(JSON.stringify({parts,days,count,total,proof:evidence.size,files:Object.keys(files).length+1}))
}
try{if(mode==='save')await save();await verify()}catch{console.error('PRIVATE_VALIDATION_FAILED');process.exitCode=1}
