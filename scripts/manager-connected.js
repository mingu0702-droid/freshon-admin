const historical=()=>$('center').value.startsWith('@')
const index={summary:[]},connected=true
async function requestWindow(query){
 const response=await fetch('./manager-data',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,version:db.history.version})})
 if(!response.ok){
  if([401,403,409,503].includes(response.status))document.body.replaceChildren(document.createTextNode('권한 또는 판본을 다시 확인하세요.'))
  throw Error('REPORT')
 }
 return response.json()
}
const authorizeOutput=type=>requestWindow({action:type==='excel'?'excel':'pdf'})
