export const operatingRegistryOverlaySchema='opsmap-operating-registry-overlay-v1';

const version=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const fail=()=>{throw Object.assign(Error('NATIONAL_REGISTRY_OPERATING_OVERLAY_INVALID'),{code:'NATIONAL_REGISTRY_OPERATING_OVERLAY_INVALID'});};

export function buildOperatingRegistryOverlay({baseVersion,dispatchVersion,baseRows,rows,operatingCodes}) {
  if(!version(baseVersion)||!version(dispatchVersion)||!(operatingCodes instanceof Set)||!operatingCodes.size)fail();
  const original=new Map();
  for(const row of baseRows) {
    if(operatingCodes.has(row.customerCode)) original.set(row.customerCode,row);
  }
  return {schema:operatingRegistryOverlaySchema,baseVersion,dispatchVersion,
    rows:rows.filter(row=>operatingCodes.has(row.customerCode)&&JSON.stringify(row)!==JSON.stringify(original.get(row.customerCode)))};
}

export function materializeOperatingRegistryOverlay(overlay,baseRows,{baseVersion,dispatchVersion}={}) {
  if(overlay?.schema!==operatingRegistryOverlaySchema||!version(overlay.baseVersion)||!version(overlay.dispatchVersion)||
      baseVersion&&overlay.baseVersion!==baseVersion||dispatchVersion&&overlay.dispatchVersion!==dispatchVersion||
      !Array.isArray(overlay.rows)||overlay.rows.length>30_000||!Array.isArray(baseRows))fail();
  const rows=new Map(baseRows.map(row=>[row.customerCode,row]));
  const seen=new Set();
  for(const row of overlay.rows) {
    if(!/^[A-Z]\d{1,20}$/.test(row?.customerCode??'')||seen.has(row.customerCode))fail();
    seen.add(row.customerCode);
    rows.set(row.customerCode,row);
  }
  return [...rows.values()];
}

export const currentRegistryPublication=head=>head.operating??head.current;
export const currentRegistrySuccessAt=head=>head.operating?.publishedAt??head.lastSuccessAt;
export const currentRegistryIncrementalThrough=head=>head.operating?.incrementalThrough??head.incrementalThrough??head.lastSuccessAt;
