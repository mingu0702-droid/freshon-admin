import { createHash, timingSafeEqual } from 'node:crypto';
import { requireAdmin } from './auth.js';

const PATH = '/api/collector/delivery';
const HEADER = 'x-fv2-pilot-read';
const EXPIRES_AT = Date.parse('2027-01-08T00:00:00+09:00');
const TASK_FIELDS = ['id', 'logisticsCenterId', 'status', 'statusText', 'completeType',
  'completeTypeText', 'completeDatedAt', 'updatedAt', 'modifiedAt'];
const CARRIER_FIELDS = ['logisticsCenterId', 'fixedNo', 'basedNo', 'driverName',
  'driverPhoneNumber', 'confirmDatedAt', 'enteringDatedAt'];

function allowedDate(date, now) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  if (date !== '2026-12-03' && (date < '2026-12-23' || date > '2027-01-07')) return false;
  const parsed = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return false;
  const kst = new Date(now + 9 * 60 * 60 * 1000).toISOString();
  return date < kst.slice(0, 10) || (date === kst.slice(0, 10) && kst.slice(11, 16) >= '17:30');
}

export function enforcePilotReadScope(req, res, next) {
  const key = req.get(HEADER);
  if (key === undefined) return next();
  res.set('Cache-Control', 'no-store');
  const stored = process.env.FV2_PILOT_READ_SHA256 || '';
  if (!/^[a-f0-9]{64}$/.test(stored) || !/^[a-f0-9]{64}$/.test(key) ||
      !timingSafeEqual(createHash('sha256').update(key).digest(), Buffer.from(stored, 'hex')) ||
      Date.now() >= EXPIRES_AT) {
    return res.status(401).json({ ok: false, error: 'PILOT_READ_AUTH' });
  }
  if (req.method !== 'GET' || req.originalUrl.split('?')[0] !== PATH) {
    return res.status(403).json({ ok: false, error: 'PILOT_READ_SCOPE' });
  }
  const { date, page, pageSize } = req.query;
  if (Object.keys(req.query).length !== 3 || !allowedDate(date, Date.now()) ||
      typeof page !== 'string' || !/^(?:0|[1-9]|1\d|2[0-3])$/.test(page) ||
      (pageSize !== '250' && !(pageSize === '1' && page === '0'))) {
    return res.status(403).json({ ok: false, error: 'PILOT_READ_SCOPE' });
  }
  req.fv2PilotRead = true;
  return next();
}

export function requireCollectorAccess(req, res, next) {
  if (req.fv2PilotRead === true && req.method === 'GET' && req.originalUrl.split('?')[0] === PATH) return next();
  return requireAdmin(req, res, next);
}

function selectScalars(row, fields) {
  const selected = {};
  for (const field of fields) {
    const value = row[field];
    if (value == null) continue;
    if (typeof value !== 'string' && typeof value !== 'number') throw new Error('PILOT_SOURCE_FORMAT');
    selected[field] = value;
  }
  return selected;
}

export function projectPilotDelivery(result) {
  if (!Array.isArray(result.content)) throw new Error('PILOT_SOURCE_FORMAT');
  const content = result.content.map(task => {
    if (!task || typeof task !== 'object' || Array.isArray(task)) throw new Error('PILOT_SOURCE_FORMAT');
    const carrier = task.carrier ?? {};
    if (typeof carrier !== 'object' || Array.isArray(carrier)) throw new Error('PILOT_SOURCE_FORMAT');
    for (const center of [task.logisticsCenterId, carrier.logisticsCenterId]) {
      if (center != null && String(center) !== '1') throw new Error('PILOT_SOURCE_CENTER');
    }
    return { ...selectScalars(task, TASK_FIELDS), carrier: selectScalars(carrier, CARRIER_FIELDS) };
  });
  return { content, totalElements: result.totalElements, totalPages: result.totalPages };
}
