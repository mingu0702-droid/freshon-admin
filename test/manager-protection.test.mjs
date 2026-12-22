import test from 'node:test'
import assert from 'node:assert/strict'
import {mountManager} from '../src/managerBoundary.mjs'
import express from 'express'
test('manager router refuses ordinary users, forged headers, missing export, cross origin and revoked identity',async()=>{
 const app=express(),origin='https://review.invalid'
 app.use(express.json())
 let grants=[],individual=false,n=0
 mountManager(app,{origin,requireStaff:(req,res,next)=>{
  res.locals.sensitiveAuthenticated=true
  res.locals.staffSession={key:'fixture',expiresAt:Date.now()+60000,idleExpiresAt:Date.now()+30000}
  next()
 },resolveStaff:async key=>({individual,staffId:'a',active:true,sessionId:key,expiresAt:Date.now()+60000,grants}),
 source:()=>{n++;return {version:'v'}}})
 const server=app.listen(0,'127.0.0.1')
 await new Promise(r=>server.once('listening',r))
 try{
  const url='http://127.0.0.1:'+server.address().port
  const request=(action,site=origin)=>fetch(url+'/manager-data',{method:'POST',headers:{Origin:site,'Content-Type':'application/json','X-Admin':'1'},body:JSON.stringify({query:{action},version:'v'})})
  assert.equal((await fetch(url+'/manager-report')).status,403)
  assert.equal((await request('excel')).status,403)
  individual=true;grants=['sales.summary','sales.all']
  assert.equal((await request('excel')).status,403)
  assert.equal(n,0)
  grants.push('sales.pdf')
  assert.equal((await request('pdf','https://third.invalid')).status,403)
  const reply=await request('pdf')
  assert.equal(reply.status,200);assert.match(reply.headers.get('cache-control'),/no-store/)
  individual=false
  assert.equal((await request('pdf')).status,403)
 }finally{server.close()}
})

import {managerGateway} from '../src/managerGateway.mjs'
test('pressure permits only bound compressed hits, restores slowly and honors revocation',async()=>{
 let rss=300,t=0,reads=0,active=true
 const end='2025-05-03',body={version:'v',query:{kind:'cumulative',end}}
 const ref=JSON.stringify(['2023-01-01',end,['오산','영남','호남']])
 const gateway=managerGateway({now:()=>t,rss:()=>rss,verify:()=>({active,sessionId:'a',staffId:'a',expiresAt:Date.now()+5000,grants:['sales.summary','sales.all','sales.pdf']}),
  head:()=>({version:'v',approval:null}),source:()=>({version:'v',index:{end,summary:[],prepared:{[ref]:[1]}},read:()=>{reads++;return {observations:1}}})})
 const before=await gateway(1,body,'gzip')
 rss=425
 assert.equal(await gateway(1,body,'gzip'),before)
 assert.equal(reads,1)
 await assert.rejects(gateway(1,{version:'v',query:{action:'pdf'}}),/BUSY/)
 active=false
 await assert.rejects(gateway(1,body,'gzip'),/DENIED/)
 active=true;rss=365
 await assert.rejects(gateway(1,{version:'v',query:{action:'pdf'}}),/BUSY/)
 t=30001
 assert.deepEqual(await gateway(1,{version:'v',query:{action:'pdf'}}),{ok:true})
 rss=440
 await assert.rejects(gateway(1,body,'gzip'),/BUSY/)
})

import {followup} from '../src/managerFollowup.mjs'
test('collector defers across retries, holds partial centers and retries only failed AI handoff',async()=>{
 let rss=321,published=false,sends=0
 const state=followup({ready:()=>({requiredPublished:true,coordinateIdle:true,lockHeld:false,until:Date.now()+60000,rssMiB:rss}),
  queue:{peek:()=>null},files:{has:()=>true,read:()=>({version:'a'})},
  openJournal:()=>({head:()=>({version:'a',published:published?'a':null})}),
  release:{publish:()=>++sends,retrieve:()=>{throw Error('OFFLINE')}}})
 assert.equal(await state(),'DEFERRED')
 rss=310
 assert.equal(await state(),'DEFERRED')
 rss=300
 assert.equal(await state(),'WAIT_CENTERS')
 assert.equal(sends,0)
 published=true
 assert.equal(await state(),'REVIEW_RETRY')
 assert.equal(sends,1)
})
test('response rejects a revocation during final revision refresh',async()=>{
 let active=true,reads=0
 const gateway=managerGateway({verify:()=>({active,sessionId:'a',staffId:'a',expiresAt:Date.now()+5000,grants:['sales.summary','sales.all','sales.pdf']}),
 source:()=>{if(++reads===2)active=false;return {version:'v'}}})
 await assert.rejects(gateway(1,{version:'v',query:{action:'pdf'}}),/DENIED/)
})
