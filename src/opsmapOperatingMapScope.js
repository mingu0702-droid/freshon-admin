import {createHash} from 'node:crypto';

export function createOperatingMapScope(readOperating) {
  let current;
  return async function readScope(verifiedReport) {
    const report=verifiedReport??await readOperating?.();
    if(report?.ok!==true||report.complete!==true||report.verifiedScopes!==270||
        !/^[a-f0-9]{64}$/.test(report.version||'')||!Array.isArray(report.rows))
      throw Error('OPSMAP_OPERATING_SCOPE_UNAVAILABLE');
    if(current?.version===report.version)return current;
    const codes=new Set(report.rows.map(([code])=>code));
    if(codes.size!==report.rows.length)throw Error('OPSMAP_OPERATING_SCOPE_UNAVAILABLE');
    const snapshots=new WeakMap(),registries=new WeakMap();
    current={version:report.version,has:code=>codes.has(code),
      snapshot(value) {
        if(!Array.isArray(value?.rows))return value;
        let projection=snapshots.get(value);
        if(!projection){
          projection={...value,rows:value.rows.filter(row=>codes.has(row.customerCode))};
          snapshots.set(value,projection);
        }
        return projection;
      },
      registry(value) {
        if(!Array.isArray(value?.rows)||!value.ref?.version)return value;
        let projection=registries.get(value);
        if(!projection){
          const rows=value.rows.filter(row=>codes.has(row.customerCode));
          const version=createHash('sha256').update(value.ref.version+':'+report.version).digest('hex');
          projection={...value,rows,ref:{...value.ref,version,count:rows.length}};
          registries.set(value,projection);
        }
        return projection;
      }};
    return current;
  };
}
