import {staffStoreDetail} from './mapStaffDetail.js';
import {sanitizeLocationMessage} from './phase2bLocationDetail.js';

const origin='https://mis.freshon.co.kr';
const invalid=()=>Object.assign(Error('DETAIL_INVALID_RESPONSE'),{failureType:'contract'});
const upstream=status=>Object.assign(Error('DETAIL_SOURCE_FAILURE'),{failureType:'upstream',upstreamStatus:status});

// Only verified sections of specialRemark are projected. Never pass an entire
// customer row, free-form notes, flags or unknown credentials to the browser.
const labels = new Map([
  ['출입방법','accessInfo'],['출입정보','accessInfo'],['배송위치','accessInfo'],
  ['공동현관비밀번호','entrancePassword'],['공동현관비번','entrancePassword'],
  ['매장내부비밀번호','storePassword'],['매장비밀번호','storePassword'],['매장비번','storePassword'],
  ['비밀번호','password'],['출입비번','password'],['도어락비밀번호','password'],['번호키','password'],
  ['보안키','securityKey'],['일반키','generalKey'],
  ['기타특이사항','specialRemark'],['배송시특이사항','specialRemark'],['기타배송특이사항','specialRemark'],['특이사항','specialRemark'],['배송특이사항','specialRemark'],['보관위치','specialRemark'],
  ['냉장보관','specialRemark'],['냉동보관','specialRemark'],['실온보관','specialRemark'],
  ['배송요일','deliveryPattern']
]);
// Suppress private/account-management sections before examining continuation
// lines. No arbitrary memo, contact, account or internal-management fields.
const excluded=/고객\s*(?:명|정보|불만|관리|코드)|담당자|이름|성명|연락|전화|휴대|핸드폰|점주(?!님(?:\s|이|가|은|께|의|과|에게|한테|$)|가|는|와|에게|께|의|확인|부재|요청|전달|직접|재실)|점주님\s*(?:[:：(<]|정보|번호|성함|휴무|[가-힣]{2,4}\s*(?:님|씨))|성함|고객\s*개인|(?:^|\s)(?:점장|대표|직원)\s*(?:님\s*)?[:：]|대표자|사장님|주민|사업자|계좌|은행|정산|여신|(?:^|\s)수금\s*[:：]|미수|결제|매출|단가|수수료|계약|거래처|영업\s*(?:담당|메모|정보|관리)|센터\s*(?:전용|메모|요청|정보|담당|관리)|내부\s*(?:전용|관리|참고|메모)|관리자|클레임|claim|센터\)|messageByCenter|이메일|https?:|@|(?:\+82|0[1-6]\d?)[-.\s)]*\d{3,4}[-.\s]*\d{4}|(?:\d[\s.-]*){10,}|[가-힣]{2,4}\s*(?:과장|팀장|부장|대리|주임)(?:\s|$)/iu;
const operational=/출입|배송|현관|열쇠|열쇄|도어|개방|잠금|시건|보안|일반\s*키|키패드|번호키|비밀|비번|경비|개폐|자물쇠|입구|주차|엘리베이터|입차|하차|적재|적치|납품|보관|냉동|냉장|실온|상온|정문|뒷문|후문|옆문|계단|문\s*(?:앞|옆|열|닫|잠)|문을|두세요|놔주세요|놓아|놓고|진입|통로|진열|매장\s*(?:안|밖|앞|내)|박스|창고|카운터|초인종|출구|공동문|셔터|자동문|화물|로비|승강기|안쪽|바깥쪽|오른쪽|왼쪽|우측|좌측|바닥|선반|주방|야간|새벽|부재시|(?:첫|두|세|네)\s*번째\s*(?:칸|층|문|출입구)|(?:오전|오후)\s*\d{1,2}\s*시|(?:왼|오른)편|비대면|경비실|입실|퇴실|출차|폐문|푸시|밀어|당겨|택배함/u;
const uncertain=/비밀|비번|도어락|번호키|공동현관|(?:보안|일반)\s*키\s*[:：0-9#*]|패스워드|출입\s*코드|password|pin\b|(?:\d[ \t-]*){4,}|[#*]\d/i;
const section=new RegExp('(?:^|[ \\t/]+)(?:[*※•]\\s*)?('+[...labels.keys()].sort((a,b)=>b.length-a.length)
  .map(k=>[...k].join('[ \\t]*')).join('|')+')(?:[ \\t]*[:：][ \\t]*|$)','gu');

function parseNotes(original){
  const fields={},values=new Map(),extra=new Set();
  let awaiting=null,skip=false,review=false;
  function add(label,value){
    const field=labels.get(label);
    if(!value){awaiting=label;return;}
    if(excluded.test(value))return;
    const credential=field.endsWith('Key')||field.toLowerCase().endsWith('password');
    if(credential&&(!/^[A-Za-z0-9#*/_-]{2,100}$/.test(value)&&
        !(field.endsWith('Key')&&/^(?:있음|없음|사용|미사용|보유|미보유)$/.test(value)))||
        !credential&&uncertain.test(value)||value.length>500){
      // Preserve the instruction without assigning an ambiguous credential.
      extra.add(label+' · '+value);
      fields[field]='CONFLICT';review=true;return;
    }
    if(field==='specialRemark'&&!label.endsWith('특이사항'))value=label+': '+value;
    if(!values.has(field))values.set(field,new Set());
    values.get(field).add(value);
  }
  // A private section following a delivery instruction cannot swallow it.
  const separated=original.replace(/[ \t]+(?=(?:담당자|점주\s*연락처|고객명|내부\s*관리|영업\s*담당|센터\s*메모|클레임|연락처|전화번호|대표자)\s*[:：])/gu,'\n');
  // Keep the original line boundaries until private headings have been removed.
  // The shared sanitizer may itself yield several separate instructions.
  for(const raw of separated.split(/\r?\n|[;；]|\/(?=[ \t]*(?:[*※•(가-힣\[]))/u)){
    // Sanitize each section separately so a suppressed heading cannot cause
    // the next line to be reinterpreted as a password.
    if(!raw.trim())continue;
    if(excluded.test(raw)){awaiting=null;skip=true;continue;}
    const clean=sanitizeLocationMessage(raw);
    if(!clean){awaiting=null;skip=true;continue;}
    for(const line of clean.split('\n'))processLine(line);
  }
  function processLine(line){
    const headings=[...line.matchAll(section)].filter(m=>m.index===0||/[:：]/.test(m[0]));
    const prefix=line.slice(0,headings[0]?.index).trim();
    if(prefix&&!skip){
      if(awaiting&&!/^[^:：]{1,30}[:：]/u.test(prefix))add(awaiting,prefix);
      else if(operational.test(prefix))extra.add(prefix);
    }
    awaiting=null;
    for(const [i,m] of headings.entries()){
      skip=false;
      const label=m[1].replace(/\s/g,'');
      const value=line.slice(m.index+m[0].length,headings[i+1]?.index).trim();
      if(value||i===headings.length-1)add(label,value);
    }
  }
  const data={fieldState:fields};
  for(const field of new Set(labels.values())){
    const group=values.get(field);
    if(group?.size>1&&!['specialRemark','accessInfo'].includes(field)){
      fields[field]='CONFLICT';review=true;
    }
    if(fields[field]==='CONFLICT'&&group){
      const label=[...labels].find(([,key])=>key===field)[0];
      for(const item of group)extra.add(label+' · '+item);
    }
    data[field]=group&&!fields[field]?[...group].join(' · '):null;
    fields[field]??=data[field]?'PRESENT':original?'UNOBSERVED':'EMPTY';
  }
  data.additionalInstructions=[...extra].join('\n')||null;
  data.memoState=!original?'UNREGISTERED':review||!Object.values(fields).includes('PRESENT')?'NEEDS_CONFIRMATION':'REGISTERED';
  return data;
}

export function projectFreshonDetail(row,customerCode){
  if(!row||row.estCd!==customerCode||!Object.hasOwn(row,'specialRemark')||
    (row.specialRemark!==null&&typeof row.specialRemark!=='string')||
    typeof row.address!=='string'||(row.address2!=null&&typeof row.address2!=='string'))throw invalid();
  const data={customerCode,memoDate:null,sourceBasis:'CURRENT_CUSTOMER_LOOKUP',source:'FRESHON_CUSTOMER',
    ...parseNotes(row.specialRemark?.trim()||'')};
  const address=staffStoreDetail({customerCode,address:row.address,detailAddress:row.address2},{customerCode,date:null});
  data.address=address.address;
  data.detailAddress=address.detailAddress;
  data.fieldState.detailAddress=address.detailAddressState==='WITHHELD'?'UNOBSERVED':address.detailAddressState;
  return data;
}

// Same one-customer contract as readCustomerLogistics. Use the primary
// service's existing session owner, never a collector credential or response cache.
export function createFreshonCurrentDetail({baseUrl,getSession,fetchImpl=fetch}){
  return async function read(code,{signal,deadline=Date.now()+15000,timing=()=>{}}={}){
    if(!/^[A-Z]\d{3,20}$/.test(code)||new URL(baseUrl).origin!==origin)throw invalid();
    const timeout=AbortSignal.timeout(Math.max(1,Math.min(15000,deadline-Date.now())));
    const budget=signal?AbortSignal.any([signal,timeout]):timeout;
    const measure=async(name,fn)=>{
      const t=performance.now();
      try{return await fn();}finally{timing(name,performance.now()-t);}
    };
    async function session(force=false){
      budget.throwIfAborted();
      const cookie=await measure('freshonSession',async()=>{
        let cancel;
        const stopped=new Promise((_,reject)=>{
          cancel=()=>reject(budget.reason);
          budget.addEventListener('abort',cancel,{once:true});
        });
        try{
          let loggedIn=false;
          const active=await Promise.race([getSession(force,(name,ms)=>{
            if(name==='freshonLogin'||name==='freshonLoginWait')loggedIn=true;
            timing(name,ms);
          }),stopped]);
          // Give Node fetch one turn to return the login connection to the pool.
          // Already-authenticated calls continue without yielding an extra turn.
          if(loggedIn)await new Promise(resolve=>setImmediate(resolve));
          budget.throwIfAborted();
          return active;
        }
        catch(error){
          // Login can return a normal status but no valid session cookie.
          if([200,302,303,401].includes(error?.status))throw upstream(401);
          throw error;
        }finally{budget.removeEventListener('abort',cancel);}
      });
      if(!cookie)throw upstream(401);
      return cookie;
    }
    async function lookup(cookie){
      budget.throwIfAborted();
      const response=await fetchImpl(origin+'/bo/sm/standard/getDetailInfoForSOSTCU001Page',{
        method:'POST',redirect:'manual',cache:'no-store',signal:budget,
        body:new URLSearchParams({reqEstCd:code}).toString(),
        headers:{Cookie:cookie,Accept:'application/json','X-Requested-With':'XMLHttpRequest',
          'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',Origin:origin,Referer:origin+'/bo/main'}});
      if(!response.ok||response.headers.get('content-type')?.includes('text/html')){
        await response.body?.cancel();
        if(response.status===401||response.status>=300&&response.status<400||response.ok)return null;
        throw upstream(response.status===404?502:response.status);
      }
      if(!response.body)throw invalid();
      const chunks=[];let size=0;
      for await (const chunk of response.body){
        size+=chunk.length;if(size>128*1024)throw invalid();
        chunks.push(chunk);
      }
      return Buffer.concat(chunks).toString('utf8');
    }
    try{
      const initial=await session();
      let body=await measure('freshonLookup',()=>lookup(initial));
      if(body===null){
        const active=await session();
        const cookie=active===initial?await session(true):active;
        body=await measure('freshonLookup',()=>lookup(cookie));
        if(body===null)throw upstream(401);
      }
      return await measure('parseNormalize',()=>{
        let response;
        try{response=JSON.parse(body);}catch{throw invalid();}
        if(response?.success===false||response?.error)throw upstream(502);
        if(response?.data===null)throw upstream(404);
        return projectFreshonDetail(response?.data,code);
      });
    }catch(err){
      if(budget.aborted||err?.name==='TimeoutError')throw new DOMException('Timeout','AbortError');
      if(err?.failureType==='contract')throw invalid();
      const status=err?.upstreamStatus||err?.status;
      if(status===504)throw new DOMException('Timeout','AbortError');
      throw upstream(err?.upstreamStatus||([401,403,429].includes(status)?status:502));
    }
  };
}
