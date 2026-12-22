import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {vault,openVault} from '../src/managerVault.mjs'
import {enrichInputs} from '../src/managerLongInputs.mjs'
const [dir,out]=process.argv.slice(2)
const [k,scope]=readFileSync(0,'utf8').trim().split(/\s+/)
const key=Buffer.from(k,'base64'),store=vault(dir,key)
const {files,index}=store.get('index')
const {meta,aliases}=store.get('identity',files.identity)
const ids=new Map(aliases.map(x=>[x.h,x.id]))
const r=JSON.parse(Buffer.from(scope,'base64')).rows
const brand=new Set()
for(const x of r)if(x.brand==='척척밥상'){
 const id=ids.get(createHash('sha256').update(meta.salt+x.customerCode.trim().toUpperCase()).digest('hex'))
 if(id)brand.add(id)
}
const inputs=['day','week','month','year','cumulative'].map(k=>JSON.parse(readFileSync(join(out,k+'.json'))))
const {feed,finish}=enrichInputs(inputs,index,brand,key)
for(const key of Object.keys(files).filter(k=>k.startsWith('source/'))){
 for(const d of store.get(key,files[key]))feed(d.date,d.center,JSON.parse(gunzipSync(Buffer.from(d.blob,'base64'))))
}
console.log('checked',brand.size)
for(const record of finish()){
 const p=record.packet
 writeFileSync(join(out,p.kind+'-v4.json'),JSON.stringify(record))
 console.log(p.kind,Object.keys(p.metrics).length,JSON.stringify(p).length,[...new Set(Object.values(p.dictionary).map(d=>d.unit))].join(','))
}
