import {classifyFranchise} from '../public/opsmap/franchise-layer.mjs'
import {brandAliases} from '../public/opsmap/franchise-brands.mjs'
const brands=Object.keys(brandAliases).map(x=>x==='역전할머니맥주'?'할맥':x)
const names=['기타·미분류','RS','네이버',...brands]
export function tagOf39(name){
 const x=String(name??'').normalize('NFKC').trim()
 if(/^(?:\(RS\)|\[RS\]|RS[_ -])/i.test(x))return 1
 if(/^(?:[([]?N\+|네이버플러스)/i.test(x))return 2
 const b=classifyFranchise(x)
 return b?names.indexOf(b==='역전할머니맥주'?'할맥':b):0
}


const status=/^(?:[\[({【]\s*(폐업|폐점|중단|이전|사용중지|거래중지|휴업)\s*[\])}】][\s._*-]*)|(?:[\[({【]\s*(폐업|폐점|중단|이전|사용중지|거래중지|휴업)\s*[\])}】])$/u
export function inspectName(value){
 let clean=String(value??'').normalize('NFKC').trim()
 const states=[]
 for(let m;(m=clean.match(status));){
 states.push(m[1]||m[2])
 clean=clean.replace(status,'').trim()
 }
 const rs=/^(?:[(\[]\s*RS\s*[)\]]|RS(?=[_ -]))/i.test(clean)
 const nav=/^(?:[(\[]?\s*N\s*\+|네이버플러스)/i.test(clean)
 const mixed=rs&&/N\s*\+/i.test(clean)||nav&&/[([]RS[)\]]/i.test(clean)
 const tag=mixed?0:rs?1:nav?2:Math.max(0,tagOf39(clean))
 return {clean,states,tag,mixed}
}
export function tagOf(name){return inspectName(name).tag}
export function observedTag(name){
 const t=tagOf(name)
 return t>0?names[t]:null
}
export const dictionary=brandAliases
