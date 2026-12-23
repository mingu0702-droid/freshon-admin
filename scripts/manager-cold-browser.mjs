// Browser and Playwright have their own process, like a staff workstation. No network listener.
import {chromium} from 'playwright'
import {gunzipSync} from 'node:zlib'
import {statSync} from 'node:fs'
const b=await chromium.launch({channel:'chrome',headless:true})
const ctx=await b.newContext({serviceWorkers:'block',acceptDownloads:true})
const tabs=[],pending=new Map(),origin='https://review.invalid/'
let seq=0
process.on('message',({id,data})=>{pending.get(id)?.(data);pending.delete(id)})
await ctx.route('**/*',async r=>{
 const req=r.request(),tab=tabs.indexOf(req.frame().page())
 if(tab<0||![origin+'manager-report',origin+'manager-data'].includes(req.url()))return r.abort()
 const body=req.postDataJSON(),id=++seq
 const data=await new Promise(resolve=>{pending.set(id,resolve);process.send({tab,id,body})})
 if(!data)return r.fulfill({status:429,json:{error:'BUSY'}})
 const content=Buffer.isBuffer(data)?gunzipSync(data):typeof data==='string'?data:JSON.stringify(data)
 await r.fulfill({headers:{'cache-control':'private,no-store'},contentType:body?'application/json':'text/html; charset=utf-8',body:content})
})
try{
 await ctx.addInitScript(()=>window.print=()=>document.body.dataset.print='ready')
 for(let i=0;i<5;i++)tabs.push(await ctx.newPage())
 for(const [i,p] of tabs.entries()){
  p.setDefaultTimeout(5000)
  await p.goto(origin+'manager-report')
  await p.waitForSelector('#result:not([hidden]) .big')
  if(!i)process.send({first:true})
  if(i%2){await p.selectOption('#channel','네이버');await p.waitForSelector('#period:has-text("네이버")')}
 }
 process.send({start:true})
 const [excel,pdf]=await Promise.all([
  Promise.all([tabs[0].waitForEvent('download'),tabs[0].click('#excel')]).then(async([dl])=>statSync(await dl.path()).size),
  (async()=>{const p=tabs[1];await p.click('#pdf');await p.waitForFunction(()=>document.body.dataset.print);return (await p.pdf({format:'A4',printBackground:true})).length})(),
  ...tabs.slice(2).map(async(p,i)=>{await p.click('[data-k="'+['year','month','cumulative'][i]+'"]');await p.waitForSelector('#result:not([hidden]) .big')})
 ])
 process.send({excel,pdf})
}catch(e){process.send({failure:e.name})}
finally{await b.close();process.disconnect()}
