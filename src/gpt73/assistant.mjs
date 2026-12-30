import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto'
export const channel='/internal/opsmap/logistics-insight73'
export const require73=(v)=>{if(!v)throw Error('HELD')}
export function wire73(secret){
 const raw=Buffer.from(secret||'','base64')
 require73(raw.length===32)
 const key=Buffer.from(hkdfSync('sha256',raw,channel,'insight-73.1',32));raw.fill(0)
 const aad=label=>Buffer.from(channel+'/'+label)
 return {
  seal(label,value){
   const iv=randomBytes(12),e=createCipheriv('aes-256-gcm',key,iv)
   e.setAAD(aad(label))
   const bytes=Buffer.concat([e.update(JSON.stringify(value)),e.final()])
   return Buffer.concat([iv,e.getAuthTag(),bytes]).toString('base64')
  },
  open(label,value){
   require73(typeof value==='string'&&value.length<(label==='ask'?37500:2800))
   const b=Buffer.from(value,'base64'),d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
   d.setAAD(aad(label));d.setAuthTag(b.subarray(12,28))
   return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]))
  },
  close(){key.fill(0)}
 }
}
