// One organization, one encrypted journal. Values are integer nano-USD.
// No untrusted caller supplies a policy, project allocation, usage, or verification.
const dollars=1e9
const money=x=>Number.isSafeInteger(x)&&x>=0
const must=(ok,reason)=>{if(!ok)throw Error(reason)}
export const grant=Object.freeze({from:Date.parse('2026-12-31T00:00:00+09:00'),until:Date.parse('2027-01-12T00:00:00+09:00'),org:'9f802356e1f649e4fa094ec37097f534ad4a174c392f005a6af9d05f2d120be0',free:39*dollars,limit:25*dollars})
export const today73=t=>new Date(t+32400000).toISOString().slice(0,10)
const budgets=Object.freeze({REPORT:[2,25],LOGISTICS:[1,15],OUTLOOK:[1,10]})
export function cycle73(now,v){
 if(!money(now)||now<grant.from)return null
 if(now<grant.until)return grant
 if(!v||v.org!==grant.org||v.verified!==true||v.source!=='OPENAI_CREDIT_GRANTS'||!/^([a-f0-9]{64})$/.test(v.evidence)||typeof v.evidence!=='string')return null
 if(![v.from,v.until,v.checkedAt,v.remaining].every(money)||v.from<grant.until||v.from>v.checkedAt||v.checkedAt>now||now>=v.until||v.until-v.from>32*86400000)return null
 if(v.free!==100*dollars||v.remaining>v.free||v.remaining<5*dollars||v.autoRecharge!==false||v.paid!==0||v.postpaid!==false||v.exclusive!==true)return null
 return Object.freeze({from:v.from,until:v.until,org:grant.org,free:v.free,remaining:v.remaining,checkedAt:v.checkedAt,evidence:v.evidence,limit:50*dollars})
}
export function current73(now){
 if(process.env.SFN_API73_SUSPENDED==='1')return null
 try{return cycle73(now,now>=grant.until?JSON.parse(process.env.SFN_API73_VERIFIED_GRANT||'null'):null)}catch{return null}
}
export function reserve73(doc,now,maximum,project='REPORT',active=current73(now)){
 must(typeof project==='string'&&Object.hasOwn(budgets,project)&&money(maximum)&&money(now),'BUDGET_SCHEMA')
 must(active&&now>=active.from&&now+180000<active.until,'GRANT_EXPIRED')
 must(today73(now)===today73(now+150000),'DAY_TRANSITION')
 must(!doc.stop&&Array.isArray(doc.runs)&&!doc.runs.some(r=>['RESERVED','UNKNOWN','COST_HELD','BILLING','HTTP_HELD'].includes(r.state)),'PENDING_OR_STOPPED')
 const [standardDaily,cycle]=budgets[project]
 // User-approved one-day evaluation allowance; resets at KST midnight. All other safeguards remain.
 const daily=project==='LOGISTICS'&&today73(now)==='2026-12-31'?12:standardDaily
 let projectDay=0,projectCycle=0,organization=0,afterCheck=0,reportCycle=0
 for(const r of doc.runs){
  const kind=r.project??'REPORT'
  must(typeof kind==='string'&&Object.hasOwn(budgets,kind)&&r.max>0&&r.at<=now&&money(r.debit)&&money(r.max)&&r.debit<=r.max&&money(r.at)&&typeof r.day==='string','BUDGET_SCHEMA')
  if(kind===project&&(r.day===today73(now)||today73(r.at)===today73(now)))projectDay+=r.debit
  if(r.at<active.from)continue
  must(r.at<active.until&&(!r.grantStart||r.grantStart===active.from),'BUDGET_SCHEMA')
  if(kind===project)projectCycle+=r.debit
  if(kind==='REPORT')reportCycle+=r.debit
  organization+=r.debit
  if(r.at>=active.checkedAt||r.finished>=active.checkedAt)afterCheck+=r.debit
 }
 must(projectDay+maximum<=daily*dollars,'DAILY_LIMIT')
 must(projectCycle+maximum<=cycle*dollars,'PROJECT_LIMIT')
 // A later balance check cannot erase earlier usage or create a new period.
 const carried=active.remaining==null?0:active.free-active.remaining
 const effective=Math.max(organization,carried+afterCheck)
 must(effective+maximum<=active.limit&&effective+maximum<=active.free-5*dollars,'GRANT_LIMIT')
 // Preserve the next close's daily budget across all projects, bounded by the remaining report cycle.
 const priority=project==='REPORT'?0:Math.max(0,Math.min(budgets.REPORT[0]*dollars,budgets.REPORT[1]*dollars-reportCycle))
 const available=Math.min(daily*dollars-projectDay,cycle*dollars-projectCycle,active.limit-effective-priority,active.free-5*dollars-effective-priority)
 must(maximum<=available,'CLOSE_PRIORITY')
 return {project,grantStart:active.from,available}
}
