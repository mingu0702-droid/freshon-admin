import {randomBytes} from 'node:crypto'

// No role information, credentials or report content on the external navigation.
// The new same-origin request still goes through the complete staff+report boundary.
const documents = new Set([
  '/opsmap/sales53', '/opsmap/sales53/',
  ...['fixed','closed','latest'].map(m=>'/opsmap/sales53?view='+m)
])
export function externalEntry69(req,res) {
  if (req.method !== 'GET' || !documents.has(req.originalUrl)
      || !['cross-site','same-site'].includes(req.get('sec-fetch-site'))
      || req.get('sec-fetch-mode') !== 'navigate' || req.get('sec-fetch-dest') !== 'document'
      || req.get('sec-fetch-user') !== '?1' || req.get('purpose') || req.get('sec-purpose')) return false

  const nonce = randomBytes(18).toString('base64')
  res.vary('Sec-Fetch-Site').vary('Sec-Fetch-Dest').vary('Sec-Fetch-Mode').vary('Sec-Fetch-User')
  res.set({
    'Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    'Cross-Origin-Opener-Policy':'same-origin'
  })
  // The first request remains unauthorized. No automatic login or session renewal.
  res.status(401).type('html').send(`<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>운영지도</title>
<p role="status">로그인 상태를 확인하고 있습니다.</p><a href="/opsmap/">운영지도 열기</a>
<script nonce="${nonce}">
  (async()=>{
    const status=document.querySelector('p')
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),10000)
    addEventListener('pagehide',()=>controller.abort(),{once:true})
    try {
      const result=await fetch('/api/map-phase2b/auth/session',{
        mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal
      })
      if(!result.ok)throw Error()
      const s=await result.json()
      if(controller.signal.aborted)return
      if(s.authenticated!==true)status.textContent='운영지도에서 로그인해 주세요.'
      else if(s.canViewSales53!==true)status.textContent='이 계정은 해당 화면을 열 수 없습니다.'
      else location.replace(${JSON.stringify(req.originalUrl)})
    } catch {
      status.textContent='로그인 상태를 확인할 수 없습니다. 운영지도에서 다시 확인해 주세요.'
    } finally {clearTimeout(timer)}
  })()
</script></html>`)
  return true
}
