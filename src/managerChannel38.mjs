import {classifyFranchise} from '../public/opsmap/franchise-layer.mjs'
import {brandAliases} from '../public/opsmap/franchise-brands.mjs'
const brands=Object.keys(brandAliases).map(x=>x==='역전할머니맥주'?'할맥':x)
const names=['기타·미분류','RS','네이버',...brands]
export function tagOf(name){
 const x=String(name??'').normalize('NFKC').trim()
 if(/^(?:\(RS\)|\[RS\]|RS[_ -])/i.test(x))return 1
 if(/^(?:[([]?N\+|네이버플러스)/i.test(x))return 2
 const b=classifyFranchise(x)
 return b?names.indexOf(b==='역전할머니맥주'?'할맥':b):0
}


export function observedTag(name){
 const t=tagOf(name)
 return t>0?names[t]:null
}
export const dictionary=brandAliases
