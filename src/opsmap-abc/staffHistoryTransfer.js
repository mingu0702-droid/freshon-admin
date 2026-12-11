import {createHmac} from 'node:crypto';

const knownHeader='X-Opsmap-Known-History';
const versionHeader='X-Opsmap-History-Version';

// Run through the staff response guard after resolving the current history.
export function sendStaffHistoryTransfer(req,res,payload,scope) {
  const sessionKey=res.locals.staffSession?.key;
  if (typeof sessionKey!=='string' || !sessionKey || payload.ok!==true || payload.meta?.complete!==true || !Array.isArray(payload.data) || !payload.data.length) {
    return res.json(payload);
  }
  const body=JSON.stringify(payload);
  if (Buffer.byteLength(body)<1024) return res.json(payload);
  const token=createHmac('sha256',sessionKey).update(JSON.stringify(scope)).update(body).digest('hex');
  res.set(versionHeader,token).vary('Cookie').vary(knownHeader);
  if (req.get(knownHeader)===token) return res.json({ok:true,notModified:true});
  return res.type('application/json').send(body);
}
