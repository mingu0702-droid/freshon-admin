import {claim,verify39} from '../src/managerVerify39.mjs'
import {digest,topics} from '../src/managerVerify38.mjs'
import fs from 'node:fs'
import {join} from 'node:path'
const dir=process.argv[2],list=JSON.parse(fs.readFileSync(join(dir,'manifest.json'))).inputs
for(const x of list){
 const input=fs.readFileSync(join(dir,x.path)),p=JSON.parse(input)
 if(digest(input)!==x.sha)throw Error('판본')
 const seen=new Set()
 const sections=topics.map(topic=>{
 for(const i of Object.keys(p.policy)){
 for(const k of p.columns){
 const ref='r'+i+'.'+k
 if(seen.has(ref))continue
 try{
 const c=claim(p,ref,topic)
 seen.add(ref)
 return {topic,claims:[c],interpretation:'검증용 해설로 실제 게시를 금지합니다.'}
 }catch{}
 }}
 return {topic,claims:[],unavailable:true,interpretation:'근거 부족으로 해석을 보류합니다.'}
 })
 for(const [i,row] of p.rows.entries()){
 const v=k=>row[p.columns.indexOf(k)+1]
 if(!p.policy[i])continue
 if(p.policy[i].hold&&v('delta')!=null)throw Error('판단 보류 누출')
 if(v('direct')!=null&&v('direct')+v('ref')+v('unknown')+v('conflict')!==v('a'))throw Error('근거 합계')
 if(v('previousDirect')!=null&&v('previousDirect')+v('previousRef')+v('previousUnknown')+v('previousConflict')!==v('y'))throw Error('비교 합계')
 }
 const r=verify39(input,{schema:p.schema,inputSha:x.sha,kind:p.kind,scope:p.scope,classification:p.classification,sourceDigest:p.sourceDigest,window:p.window,writtenAt:new Date().toISOString(),sections},x.sha)
 console.log(p.kind,p.rows.length,r.facts.filter(x=>x.unavailable).map(x=>x.topic),p.holds)
}
