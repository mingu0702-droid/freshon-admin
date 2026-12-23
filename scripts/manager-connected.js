const historical=()=>$('center').value.startsWith('@')
const index={summary:[]},connected=true
let lastSummary
window.addEventListener('pagehide',()=>{lastSummary=null;index.summary=[];document.body.replaceChildren()})
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
let work=Promise.resolve(),generation=0
function requestWindow(query){
 if(query.action)return sendWindow(query)
 const id=++generation
 const job=work.then(()=>{if(generation!==id)throw Error('SUPERSEDED');return sendWindow(query)})
 work=job.catch(()=>{})
 return job
}
async function sendWindow(query){
 const key=JSON.stringify(query)
 const cached=lastSummary?.key===key?lastSummary.value:null
 if(cached)query={...query,reuse:cached.reuse}
 const response=await fetch('./manager-data',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,version:db.history.version})})
 if(!response.ok){
  if([401,403,409,503].includes(response.status)){lastSummary=null;index.summary=[];document.body.replaceChildren(document.createTextNode('권한 또는 판본을 다시 확인하세요.'))}
  throw Error(response.status===429?'BUSY':'REPORT')
 }
 const data=await response.json()
 if(data.version&&data.version!==db.history.version)throw Error('REVISION')
 if(data.reuse&&!data.current){
  if(!cached||cached.reuse!==data.reuse)throw Error('CACHE')
  return {...cached,opinion:data.opinion}
 }
 if(data.reuse&&data.current)lastSummary={key,value:{...data,opinion:undefined}}
 return data
}
const authorizeOutput=type=>requestWindow({action:type==='excel'?'excel':'pdf'})
