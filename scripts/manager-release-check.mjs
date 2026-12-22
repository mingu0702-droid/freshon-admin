import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {vault,openVault} from '../src/managerVault.mjs'
import {localGit,sealedFiles} from '../src/managerLocalGit.mjs'
import {privateBranch} from '../src/managerPrivateBranch.mjs'
import {projectedRange} from '../src/managerProjection.mjs'
import {releaseStore} from '../src/managerRelease.mjs'
import {stageReview} from '../src/managerReviewFeed.mjs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const [key,second]=readFileSync(0,'utf8').trim().split(/\s+/).map(x=>Buffer.from(x,'base64'))
const [dir,lab]=process.argv.slice(2)
const git=localGit(join(lab,'journal.git')),files=sealedFiles(join(lab,'data'),key)
const base=openVault(vault(dir,key)),j=await privateBranch({key,git})
const view=files.read('ready-'+j.head().published)
const cut=new Date(Date.parse(base.index.end)-86400000).toISOString().slice(0,10)
const release=releaseStore(git,second)
const rev=await release.publish(base,view,files,cut,git.inspect().sha)
console.log('publication',git.stats)
const after=localGit(join(lab,'journal.git'))
const src=await releaseStore(after,second).retrieve(base,rev)
console.log('startup',after.stats)
const centers=['오산','영남','호남']
for(const k of ['year','cumulative','day','week','month']){
 const item=await src.input(k),w=item.packet.window
 const t=performance.now()
 const now=await projectedRange(src.index,src.read,w.start,w.end,centers)
 const before=w.noComparison?null:await projectedRange(src.index,src.read,w.prevStart,w.prevEnd,centers)
 assert.equal(now.a.amount,item.packet.metrics.now_amount)
 if(before)assert.equal(before.a.amount,item.packet.metrics.prev_amount)
 console.log(k,Math.round(performance.now()-t))
}
for(const keys of [['오산'],centers])for(const path of [[],['경기도'],['경기도','화성시']]){
 const a=await projectedRange(base.index,base.read,'2023-01-01',base.index.end,keys,path,path.length===2)
 const b=await projectedRange(src.index,src.read,'2023-01-01',base.index.end,keys,path,path.length===2)
 assert.deepEqual(b.a,a.a)
 assert.deepEqual(new Map(b.shops),new Map(a.shops))
}
console.log('total',after.stats,process.resourceUsage().maxRSS/1024)

const feed=localGit(join(lab,'ai.git'),true)
const commit=execFileSync('git',['rev-parse','HEAD']).toString().trim()
const opts={ready:()=>process.memoryUsage().rss<320*1048576,privacy:p=>{
 const text=JSON.stringify(p)
 return !/S[0-9]{6}|@|01[016789]-[0-9]{3,4}-[0-9]{4}|customerCode|password|token|address/i.test(text)
}}
const checkpoint=await stageReview(feed,src,commit,opts)
assert.equal(await stageReview(feed,src,commit,opts),checkpoint)
assert.ok(feed.stats.commits<=1)
console.log('private review',feed.stats)

const {followup}=await import('../src/managerFollowup.mjs')
const next=followup({queue:sealedFiles(join(lab,'queue'),key),openJournal:()=>privateBranch({key,git}),
 ready:()=>({requiredPublished:true,coordinateIdle:true,lockHeld:false,rssMiB:process.memoryUsage().rss/1048576,until:Date.now()+90000}),
 base,files,cut,key,release,feed,commit,privacy:opts.privacy})
const before=git.stats.writes+feed.stats.writes
assert.equal(await next(),'REVIEW_READY')
assert.equal(before,git.stats.writes+feed.stats.writes)
console.log('restart verified')

const bad={...after,async read(...args){
 const b=await after.read(...args)
 if(!args[2].endsWith('active-v2.bin'))b[0]^=1
 return b
}}
await assert.rejects(releaseStore(bad,second).retrieve(base,rev))
await assert.rejects(stageReview(feed,src,commit,{...opts,privacy:()=>false}))
await assert.rejects(release.publish(base,view,files,cut,'0'.repeat(40)))
assert.equal(before,git.stats.writes+feed.stats.writes)
console.log('corrupt block, privacy rejection and stale commit blocked')
