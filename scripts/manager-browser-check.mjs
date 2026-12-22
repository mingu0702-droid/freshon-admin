import {gunzipSync} from 'node:zlib'
import {managerGateway} from '../src/managerGateway.mjs';import {openVault,vault} from '../src/managerVault.mjs'
import {chromium} from 'playwright';import {pathToFileURL} from 'node:url';import fs from 'node:fs'
const dir=process.argv[3]+"/",b=await chromium.launch({channel:'chrome'}),ctx=await b.newContext({viewport:{width:1536,height:864}}),p=await ctx.newPage()
p.on('pageerror',e=>console.log('PAGE_ERROR'))
p.setDefaultTimeout(15000)
try{await p.addInitScript(()=>window.print=()=>document.body.dataset.print='ready')
const begin=Date.now()
const src=openVault(vault(process.argv[2],Buffer.from(fs.readFileSync(0,'utf8').trim(),'base64')))
const gateway=managerGateway({verify:async()=>({staffId:'demo',sessionId:'demo',active:true,expiresAt:Date.now()+60000,grants:['sales.summary','sales.detail','sales.all','sales.excel','sales.pdf']}),source:()=>src})
await p.context().route('**/*',async r=>{
 if(!r.request().url().startsWith('https://review.invalid/'))return r.abort()
 try{const body=r.request().postDataJSON()
 const val=await gateway(1,body,'gzip')
 await r.fulfill(body?(Buffer.isBuffer(val)?{json:JSON.parse(gunzipSync(val))}:{json:val}):{contentType:'text/html; charset=utf-8',body:val})}catch(e){await r.abort()}
})
const cd=await p.context().newCDPSession(p)
const heap=async()=>{await cd.send('HeapProfiler.collectGarbage');return Math.round((await cd.send('Runtime.getHeapUsage')).usedSize/1048576)}
await p.goto('https://review.invalid/report')
await p.waitForSelector('.big')
console.log('startms',Date.now()-begin)
await p.screenshot({path:dir+'누계.png'})
await p.click('#expand')
await p.screenshot({path:dir+'상세.png',fullPage:true})
await p.click('#expand')
await p.click('#zoom')
await p.screenshot({path:dir+'권역.png'})
await p.click('#zoom')
const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#excel')])
await dl.saveAs(dir+'누계.xlsx')
await p.click('#pdf');await p.waitForFunction(()=>document.body.dataset.print)
await p.pdf({path:dir+'누계.pdf',format:'A4',printBackground:true})
await p.evaluate(()=>delete document.body.dataset.print);await p.click('#full');await p.waitForFunction(()=>document.body.dataset.print)
await p.pdf({path:dir+'상세.pdf',format:'A4',printBackground:true})
console.log('heap',await heap());const k=await p.evaluate(async()=>{
 const click=async kind=>{
 const t=performance.now()
 document.querySelector('[data-k='+kind+']').click()
 while(document.querySelector('#result').hidden)await new Promise(res=>requestAnimationFrame(res))
 await new Promise(res=>requestAnimationFrame(res))
 return Math.round(performance.now()-t)}
 const arr={}
 for(const key of ['year','month','cumulative']){
 const list=[]
 for(let i=0;i<10;i++)list.push(await click(key))
 list.sort((a,b)=>a-b)
 arr[key]=[(list[4]+list[5])/2,list[9]]}
 return arr})
console.log('ui',k)
await p.locator('#regions tbody tr').first().click()
await p.waitForSelector('#regions tbody tr')
await p.locator('#regions tbody tr').first().click()
await p.waitForSelector('#detail tbody tr')
console.log('district',await p.locator('#detail tbody tr').count()>0)
await p.click('#home');await p.waitForSelector('.big')
console.log('after',await heap())
const p2=await p.context().newPage()
await p2.addInitScript(()=>window.print=()=>document.body.dataset.print='ready')
await p2.goto('https://review.invalid/report')
await p2.waitForSelector('.big')
const t=Date.now()
const [download]=await Promise.all([p.waitForEvent('download'),p.click('#excel'),p2.click('#pdf'),p2.waitForFunction(()=>document.body.dataset.print)])
console.log('exports',Date.now()-t,await download.failure(),(await p2.pdf({format:'A4'})).length)
await p.goto('about:blank');console.log('exit',await heap())
}catch(e){console.log('UI_FAILED');process.exitCode=1}finally{await b.close()}
