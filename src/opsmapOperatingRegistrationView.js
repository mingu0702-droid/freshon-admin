import {transferVersion} from './opsmapTransferVersion.js';

export function createOperatingRegistrationView({readRegistry,readDispatch}){
  let saved, snapshotView;
  async function read(){
    const [registry,report]=await Promise.all([readRegistry(),readDispatch()]);
    if(!registry?.ref||!registry.rows?.length||report?.complete!==true||report.verifiedScopes!==270||
       !/^[a-f0-9]{64}$/.test(report.version??'')||!Array.isArray(report.rows)||!report.rows.length)return null;
    if(saved?.source===registry&&saved.dispatchVersion===report.version)return saved;
    const codes=new Set(report.rows.map(row=>row[0]));
    if(codes.size!==report.rows.length||[...codes].some(code=>!/^[A-Z]\d{1,20}$/.test(code??'')))return null;
    const rows=registry.rows.filter(row=>codes.has(row.customerCode));
    const ref={...registry.ref,count:rows.length,version:transferVersion([registry.ref.version,report.version])};
    saved={source:registry,dispatchVersion:report.version,codes,
      registry:{...registry,ref,rows,dispatchVersion:report.version}};
    return saved;
  }

  function filterSnapshot(snapshot,scope=saved){
    if(!scope||!Array.isArray(snapshot?.rows))return null;
    if(snapshotView?.source===snapshot&&snapshotView.scope===scope)return snapshotView.value;
    const value={...snapshot,rows:snapshot.rows.filter(row=>scope.codes.has(row.customerCode||row.code))};
    snapshotView={scope,source:snapshot,value};
    return value;
  }

  return {read,lastVerified:()=>saved?.registry,filterSnapshot};
}
