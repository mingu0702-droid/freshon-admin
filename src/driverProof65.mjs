import {createHmac,hkdfSync} from 'node:crypto'
// Use inside the collector only, while the authenticated MIS response is in memory.
// Correspondence evidence only. Never interpret a driver or a route as a contract.
export function driverProof65(event,keyB64){
 const {date,center,payload}=event??{}
 if(!payload||!Array.isArray(payload.data)||!/^20\d\d-\d\d-\d\d$/.test(date)||
  !['011','012','013'].includes(center)||typeof keyB64!=='string')return undefined
 let root,key
 try{
  root=Buffer.from(keyB64,'base64')
  if(root.length!==32)return undefined
  key=Buffer.from(hkdfSync('sha256',root,'opsmap-driver-review','driver65.1/'+date+'/'+center,32))
  const routes=new Map()
  const norm=v=>String(v??'').trim().normalize('NFC')
  for(const r of payload.data){
   const stamp=norm(r.stockDate).replace(/[-.]/g,'')
   if(!stamp)continue
   if(stamp!==date.replaceAll('-','')||(r.logCd!=null&&norm(r.logCd)&&Number(r.logCd)!==Number(center)))return undefined
   const route=norm(r.confirmCarSeq).replace(/호(?:차)?$/,'').trim()
   if(!route||['-','소계','합계'].includes(route))continue
   if(!/^[가-힣A-Za-z0-9 ._()-]{1,24}$/.test(route)||/\d{9}/.test(route))return undefined
   const name=norm(r.driverName),phone=norm(r.driverTel).replace(/[\s()-]/g,'')
   const group=routes.get(route)??{n:0,missing:0,tokens:new Set()}
   group.n++
   if(!name||name==='0'||name.length>70||!/^0\d{8,10}$/.test(phone)||/^0+$/.test(phone))group.missing++
   else group.tokens.add(createHmac('sha256',key).update(JSON.stringify([name,phone])).digest('hex'))
   routes.set(route,group)
  }
  if(!routes.size)return undefined
  const rows=[...routes].sort(([a],[b])=>a<b?-1:a===b?0:1).map(([route,g])=>[
   route,g.n,g.missing,g.tokens.size,g.tokens.size===1&&!g.missing?[...g.tokens][0]:null])
  return {schema:'driver65.1',date,center,rows}
 }catch{return undefined}
 finally{key?.fill(0);root?.fill(0)}
}