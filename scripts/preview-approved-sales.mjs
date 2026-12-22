// Private isolated browser. No listening port, no network and no production sessions.
import {chromium} from 'playwright'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {reportReader} from '../src/salesReportReader.mjs'
export async function preview(page,dir,{synthetic=false}={}){
 const lookup=reportReader({
  authorize:req=>req.frame()===page.mainFrame()?'isolated-reviewer':null,
  resolvePacket:(kind,end)=>{
   const bytes=synthetic?readFileSync(new URL('../review/sales-reports/input/'+kind+'ly/sample.json',import.meta.url)):
    readFileSync(join(dir,'packets',kind+'-'+end+'.json'))
   const p=JSON.parse(bytes)
   if(p.window.end!==end)return null
   return {root:join(dir,'analysis'),p}
  }
 })
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url())
  if(u.origin!=='http://review.invalid'||req.method()!=='GET')return route.abort()
  const headers={'Cache-Control':'no-store'}
  if(u.pathname==='/approved'){
   const json=await lookup(req,Object.fromEntries(u.searchParams))
   return route.fulfill({headers,json})
  }
  if(u.pathname!=='/')return route.abort()
  const body=synthetic?syntheticPage():readFileSync(join(dir,'combined.html'),'utf8')
  return route.fulfill({body,headers,contentType:'text/html; charset=utf-8'})
 })
 await page.goto('http://review.invalid/')
}
function syntheticPage(){
 const list=['weekly','monthly'].map(k=>JSON.parse(readFileSync(new URL('../review/sales-reports/input/'+k+'/sample.json',import.meta.url)))).map(p=>({kind:p.kind,end:p.window.end,version:p.version}))
 return `<!doctype html><meta charset=utf-8><style>body{max-width:860px;margin:40px auto;color:#253647;font:16px/1.6 sans-serif}button{padding:10px 24px;margin-right:10px}h2{font-size:17px;color:#63458e}</style><h1>합성자료 승인본 검토</h1><button>주간</button><button>월간</button><main></main><script>
 const data=${JSON.stringify(list)},body=document.querySelector('main')
 let sequence=0
 document.querySelectorAll('button').forEach((b,i)=>b.onclick=async()=>{
  const key=++sequence
  body.textContent='조회 중'
  const r=await fetch('/approved?'+new URLSearchParams(data[i])).then(x=>x.json()).catch(()=>({state:'읽기 실패'}))
  if(sequence!==key)return
  body.textContent=data[i].end+' · '+r.state+(r.previous?' · 이전 승인본':'')
  for(const g of r.sections||[]){
   const title=document.createElement('h2');title.textContent=g.title;body.append(title)
   for(const l of g.lines){const p=document.createElement('p');p.textContent=l.text+' ['+l.refs.join(', ')+']';body.append(p)}
  }
 })
 document.querySelector('button').click()
 </script>`
}
if(process.argv[1]?.endsWith('preview-approved-sales.mjs')){
 const browser=await chromium.launch({channel:'chrome',headless:false})
 try{
  const page=await browser.newPage({serviceWorkers:'block'})
  await preview(page,process.argv[2],{synthetic:process.argv.includes('--synthetic')})
  await page.waitForEvent('close',{timeout:0})
 }finally{await browser.close()}
}
