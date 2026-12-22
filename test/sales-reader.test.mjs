import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {reportReader} from '../src/salesReportReader.mjs'
import {publish,rollback} from '../src/salesPublication.mjs'
const sample=k=>JSON.parse(readFileSync(new URL('../review/sales-reports/'+k+'/weekly/sample.json',import.meta.url)))
const p=sample('input'),doc=sample('analysis'),query={kind:p.kind,end:p.window.end,version:p.version}
test('미승인 차단과 승인·교체·원복의 실시간 반영',async t=>{
 const root=mkdtempSync(join(tmpdir(),'report-'))
 t.after(()=>rmSync(root,{recursive:true,force:true}))
 let count=0,mode='',user='가'
 const lookup=reportReader({authorize:async(req,action)=>req&&action==='sales.read.all'?user:null,
  resolvePacket:()=>({root,p}),read:async(file,enc)=>{
   count++
   if(file.endsWith('index.json'))return readFile(file,enc)
   if(mode==='철회')user=null
   if(mode==='일시')throw Object.assign(Error(),{code:'EIO'})
   return mode==='손상'?'{}':readFile(file,enc)
  }})
 const result=()=>lookup(true,query)
 assert.equal((await lookup(false,query)).state,'권한 없음')
 assert.equal(count,0)
 assert.equal((await result()).state,'생성 전')
 const a=publish(root,p,doc,{approved:true})
 assert.equal((await result()).state,'검증 완료')
 assert.equal((await lookup(true,{...query,end:'2025-02-27'})).state,'재분석 필요')
 assert.equal((await lookup(true,{...query,kind:'month'})).state,'재분석 필요')
 assert.equal((await lookup(true,{...query,version:'a'.repeat(64)})).state,'재분석 필요')
 mode='일시'
 assert.equal((await result()).previous,true)
 const next={...doc,writtenAt:new Date().toISOString()}
 const b=publish(root,p,next,{approved:true,previous:a})
 assert.equal((await result()).state,'분석 실패')
 mode=''
 assert.equal((await result()).writtenAt,next.writtenAt)
 rollback(root,p,a,b)
 assert.equal((await result()).writtenAt,doc.writtenAt)
 mode='손상'
 assert.equal((await result()).state,'분석 실패')
 mode='철회'
 assert.equal((await result()).state,'권한 없음')
})
