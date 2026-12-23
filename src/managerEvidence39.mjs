// A daily dispatch sheet can corroborate a customer without proving a particular delivery.
export function matchSheet(rows,delivery,unique,routeDigest){
 const matches=rows.filter(x=>x.c===delivery[3]&&Number.isSafeInteger(x.v)&&x.v===delivery[2])
 const key=matches.length>0
 const strong=key&&unique&&matches.filter(x=>x.r&&x.r===routeDigest).length===1&&matches.every(x=>x.t===matches[0].t&&x.h===matches[0].h)
 return {key,strong,label:strong?matches[0]:null}
}
export function promote({label,prior,basis,strong}){
 if(!strong||!label||!Number.isInteger(label.t)||label.t<=0||label.t===2||[1,2].includes(basis))return false
 return prior===0||prior===label.t
}
export function affectedLabels(archive,day,classifier){
 const {annotation,rows}=day
 if(!annotation?.ref)throw Error('NO_SEALED_NAMES')
 const names=archive.read(annotation.ref)
 if(names.length!==rows.length||annotation.evidence.length!==rows.length)throw Error('SCOPE')
 return names.flatMap((name,i)=>{
 const mark=classifier(name)
 return mark&&mark!==annotation.evidence[i].mark?[{row:i,review:true}]:[]
 })
}
