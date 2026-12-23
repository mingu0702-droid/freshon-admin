import assert from 'node:assert/strict'
// Local review only. The caller supplies the pinned, read-only release and the in-memory master index.
export function auditPeriods({conf,db,xl,groups,idx,idOf,norm,bump,days,centers,basisNames,names,cats,cat}){
const prev=db.read(conf.prev)
const rank=new Map(),reason=new Map(),review=new Map(),sheet=new Map(),look=new Map()
for(const file of xl)for(const [d,id,v,c,t,h,rs] of db.read('labels38-'+file.slice(3,-7))){
 if(!sheet.has(d))sheet.set(d,new Map())
 sheet.get(d).set(id,t||rs||0)
}
for(const [cd,items] of groups){
 const id=idOf(cd),x=idx.get(id);if(!x)continue
 const r=items[0];x.team=r[10];x.title=r[5];x.kind0=r[1]
 x.root=norm(x.a.clean.split(/[ _([（]/)[0]).replace(/(?:점|본점)$/,'').slice(0,5)||'공란'
}
const alias=(k,p)=>{let a=p+'|'+k;if(!look.has(a))look.set(a,p+'-'+(look.size+1));return look.get(a)}
const facts=new Map(),overall='전체'
function entry(k){let x=facts.get(k);if(!x)facts.set(k,x={a:0,n:0,b:0,v:0,s:0,t:0,f:0,u:0,z:0,te:0,sp:0,days:new Set(),ids:new Map(),dim:new Map()});return x}
function amount(x,k,id,v,vo=0,dr=0,current=true){
 let g=x.dim.get(k);if(!g)x.dim.set(k,g={a:0,o:0,d:0,ids:new Set()})
 g.a+=v;g.o+=vo;g.d+=dr;if(current)g.ids.add(id)
}
const oldmap=new Map(prev.blocks),ledger=new Map(days.map(x=>[x.date+x.center,x]))
for(const [ym,key] of conf.blocks){
 const {zones,parts,reasonsByDay}=db.read(key),q=db.read(oldmap.get(ym))
 for(const [pos,[d,i,b]] of parts.entries()){
 const c=centers[i],y=d.slice(0,4),w=ledger.get(d+c),buf=Buffer.from(b,'base64'),ob=Buffer.from(q.parts[pos][2],'base64'),why=Buffer.from(reasonsByDay[pos],'base64')
 assert(q.parts[pos][0]===d&&q.parts[pos][1]===i&&buf.length===ob.length&&w)
 const periods=[ym,y,'누계',...(d.slice(5)<='12-22'?[y+' 동기']:[]),...(y<'2026'?['마감3년']:[]),...(/2026-12-(14|15|21|22)/.test(d)?[d.slice(-2)<20?'전주':'금주']:[])]
 const bag=periods.flatMap(p=>[entry(p+'|'+c),entry(p+'|전체')])
 for(const g of bag){g.b+=w.assigned;g.v+=w.vehicles;g.s+=w.stops;if(buf.length)g.days.add(d)}
 let check=0
 for(let j=0;j<buf.length;j+=12){
 assert(buf.readBigUInt64LE(j)===ob.readBigUInt64LE(j)&&(buf.readUInt16LE(j+8)&4095)===(ob.readUInt16LE(j+8)&4095))
 const id=buf.readUInt16LE(j),v=buf.readUInt32LE(j+4),word=buf.readUInt32LE(j+8),t=word>>>12&4095,ot=ob.readUInt32LE(j+8)>>>12&4095,z=zones[buf.readUInt16LE(j+2)][0]||'지역 미확인',basis=word>>>24,x=idx.get(id),h=conf.reasons[why[j/12]-1],direct=basis===1||basis===2,test=x.alert.includes('시험'),special=!!x.alert&&!test
 check+=v
 const ch='유형|'+cats[cat(t)],och='유형|'+cats[cat(ot)],br='브랜드|'+names[t],obr='브랜드|'+names[ot],geo='시도|'+z
 for(const g of bag){
 g.a+=v;g.n++;if(!t)g.u+=v;else if(direct)g.t+=v;else g.f+=v
 if(basis===6)g.z+=v;if(test)g.te+=v;if(special)g.sp+=v
 const last=g.ids.get(id);if(!last)g.ids.set(id,d);else if(last!==d&&last!==1)g.ids.set(id,1)
 amount(g,ch,id,v,ch===och?v:0,direct?v:0);if(ch!==och)amount(g,och,id,0,v,0,false)
 if(t>2)amount(g,br,id,v,t===ot?v:0,direct?v:0);if(ot>2&&ot!==t)amount(g,obr,id,0,v,0,false)
 amount(g,geo,id,v,v,direct?v:0)
 }
 if(x.alert)bump(review,[test?'시험':'특수',alias(id,'검토'),c,names[t],h||basisNames[basis]].join('|'),id,v)
 if(t)continue
 const label=i===0?sheet.get(d)?.get(id):undefined
 const sub=h!=='기타 확인 필요'?h:x.created&&x.created>d?'등록일 이전':x.head?'본사 행':!x.registered?'등록명 없음':x.t===2?'현재 네이버 표기만 확인':label!=null?(label?'당일 후보 연결 보류':'배차표 사전 불일치'):i&&ym==='2026-12'?'지역센터 원천 대조 보류':'기타 근거 보류'
 for(const k of ['전기간',...(!i&&y<'2026'?['오산 마감3년']:[])]){
 bump(reason,[k,h,sub].join('|'),id,v)
 for(const [p,r] of [['본사',x.h],['명칭',x.root],['본사명',x.title],['팀',x.team],['구분',x.kind0],['등록구분',x.kind],['형식',x.prefix],['센터',c],['상태',x.closed?'폐점 표기':x.off?'중단 등':'그 외'],['당일표',label==null?'미연결':label?'분류 후보':'사전 불일치']]){
 const name=['센터','상태','형식','당일표'].includes(p)?r:r&&r!=='미기재'?alias(r,p):'미기재'
 const g=bump(rank,k+'|'+p+'|'+name,id,v)
 if(!g.first||d<g.first)g.first=d;if(!g.last||d>g.last)g.last=d
 if(x.closed)g.closed=(g.closed||0)+v;if(label!=null)g.sheet=(g.sheet||0)+v
 if(!g.centers)g.centers=new Set();g.centers.add(c)
 if(!g.reasons)g.reasons=new Map();g.reasons.set(h,(g.reasons.get(h)||0)+v)
 }
 }
 }
 assert(check===w.amount,d+' '+c)
 }
}
const a=facts.get('누계|전체')

assert.equal(a.a,days.reduce((s,x)=>s+x.amount,0))
return {facts,review,rank,reason}
}
