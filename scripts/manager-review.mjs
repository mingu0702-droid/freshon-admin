import fs from 'node:fs'
import {join,resolve,relative} from 'node:path'
import {createRequire} from 'node:module'
import {chromium} from 'playwright'
import {gzipSync} from 'node:zlib'
import {display} from '../src/salesPublication.mjs'
import {digest} from '../src/salesPacket.mjs'
import {managerService,managerPacket} from '../src/managerReport.mjs'
const [input,out]=process.argv.slice(2)
if(![input,out].every(f=>relative(process.cwd(),resolve(f)).startsWith('..')))throw Error('PRIVATE_PATH')
fs.mkdirSync(out,{recursive:true})
const read=p=>fs.readFileSync(new URL(p,import.meta.url))
const geo='../public/opsmap/assets/franchise-boundaries-v1/'
const national=JSON.parse(read(geo+'national.json'))
function fixture(){
 const data=[],totals=[]
 for(let i=0;i<65;i++){
  const date=new Date(Date.UTC(2025,9,29+i)).toISOString().slice(0,10)
  for(let j=0;j<42;j++){
   const province=['서울특별시','경기도','인천광역시'][j%3],seoul=j%3===0
   data.push({date,center:'합성',province,district:province+' '+(seoul?'강남구':j%3===1?'광명시':'연수구'),town:'가상동',code:'예시 '+(j+1),
    channel:j%4===1?'일반':'네이버',vehicle:String(100+j%4),amount:25000+(i+j)%11*7800,deliveries:1,confirmed:true,lat:37.5+Math.sin(j)*.01,lng:127.04+Math.cos(j)*.01})
  }
  totals.push({date})
 }
 return {data,totals}
}
const browser=await chromium.launch({channel:'chrome',headless:true})
try{
for(const demo of [false,true]){
 const pack=demo?fixture():JSON.parse(fs.readFileSync(input))
 const version=digest(pack)
 const query=managerService({verify:async()=>({active:true,staffId:'isolated',sessionId:'preview',expiresAt:Date.now()+60000,grants:['sales.all','sales.summary','sales.detail','sales.excel','sales.pdf']}),
 source:async()=>({version,load:async()=>pack}),
 approved:async(_,r)=>{
  const p=managerPacket(r,new Set([...national.map(x=>x[0]),'네이버','오산']))
  const view=display(join(out,'approved',digest(r.filters)),p)
  return {...view,binding:p.version}
 }})
 const page=await browser.newPage({viewport:{width:1550,height:1100},serviceWorkers:'block'})
 page.setDefaultTimeout(6000)
 page.on('pageerror',e=>console.log('화면 오류',e.name))
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=decodeURIComponent(u.pathname),headers={'Cache-Control':'no-store'}
  if(u.origin!=='http://manager.invalid')return route.abort()
  const response=(body,contentType='application/json')=>route.fulfill({body,headers,contentType})
  if(p==='/')return response(read('manager24.html'),'text/html; charset=utf-8')
  if(p==='/view.js')return response(read('manager24.js'),'application/javascript; charset=utf-8')
  if(p==='/xlsx.js')return response(fs.readFileSync(createRequire(import.meta.url).resolve('xlsx/dist/xlsx.full.min.js')),'application/javascript')
  if(p==='/meta')return response(JSON.stringify({name:demo?'합성 시연 · 실제 실적 아님':'오산센터 · 확보분 · 내부 검토',basis:demo?'위치·판매채널 합성자료':'보관 지역 기준 · 배송 당시 주소 여부 미확인',end:pack.totals.at(-1).date}))
  if(p.startsWith('/geo/')){
   const n=national.findIndex(t=>t[0]===p.slice(5))
   return response(n<0?JSON.stringify(p.endsWith('/all')?national:[]):read(geo+'province-'+(n+1)+'.json'))
  }
  if(p==='/report'){
   const q=JSON.parse(req.postData())
   try{
    const start=performance.now(),body=await query(null,q)
    console.log(q.kind,q.action,Math.round(performance.now()-start),gzipSync(body).length)
    return response(body)
   }catch(e){console.log('조회 제한',e.name);return route.fulfill({status:403,body:'{}'})}
  }
  return route.abort()
 })
 await page.addInitScript(()=>window.print=()=>document.body.dataset.print='yes')
 const ready=()=>page.waitForSelector('#result:not([hidden])')
 const snap=async n=>{await ready();await page.screenshot({fullPage:true,path:join(out,n+'.png')})}
 await page.goto('http://manager.invalid/')
 await ready()
 if(demo){await page.selectOption('#channel','네이버');await ready()}
 for(const kind of demo?['week','month']:['day','week','month']){
  const q={kind,end:pack.totals.at(-1).date,filters:demo?{channel:'네이버'}:{},path:[]}
  const packet=managerPacket(JSON.parse(await query(null,q)),new Set([...national.map(x=>x[0]),'네이버','오산']))
  const filename=(demo?'naver-demo-':'')+kind
  fs.writeFileSync(join(out,filename+'-input.json'),JSON.stringify(packet))
  await page.click('[data-k='+kind+']')
  await snap(filename)
  if(kind==='day')continue
  const [dl]=await Promise.all([page.waitForEvent('download'),page.click('#excel')])
  await dl.saveAs(join(out,filename+'.xlsx'))
  await page.evaluate(()=>delete document.body.dataset.print)
  await page.click('#pdf');await page.waitForSelector('body[data-print=yes]')
  const pdf=await page.pdf({preferCSSPageSize:true,printBackground:true,path:join(out,filename+'.pdf')})
  console.log('pages',pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length)
 }
 await page.click('[data-k=week]');await ready()
 const pick=async v=>{await page.locator('#regions tr[data-i]').filter({hasText:v}).first().click();await ready()}
 await pick('서울특별시')
 if(!demo){await page.click('#shops');await page.waitForSelector('#detail table');await snap('seoul')}
 else{await pick('강남구');await pick('가상동');await page.waitForSelector('#town circle');await snap('shop-demo')}
 if(!demo){
  const at=performance.now()
  const baseline=process.memoryUsage().rss
  const jobs=['summary','excel','pdf'].map(action=>query(null,{kind:'week',end:pack.totals.at(-1).date,action,path:[],page:0,filters:{}}))
  const [a,b,c]=await Promise.all(jobs)
  if([a,b,c].some(v=>JSON.parse(v).version!==version))throw Error('MISMATCH')
  console.log('combined',Math.round(performance.now()-at),Math.round(baseline/1048576),Math.round(process.memoryUsage().rss/1048576),Math.round(process.resourceUsage().maxRSS/1024))
 }
 await page.close()
}
}finally{await browser.close()}
