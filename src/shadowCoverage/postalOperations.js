import { datesFor } from './coverageFiles.js';

const centers = ['osan', 'yeongnam', 'honam'];
const kinds = { order_confirmed: 1, dispatch_confirmed: 2, delivery_completed: 4 };
const emptyCounts = () => ({ registered: 0, observed: 0, orders: 0, dispatch: 0, completed: 0 });

export function projectPostalOperations(ledger, assignments, { days, center, end }) {
  const { startDate, endDate } = ledger;
  const dates = datesFor(end,90).slice(-days);
  const window = new Set(dates);
  const areas = new Map();
  const matched = new Map();
  const unplaced = new Set();
  const observedDates = new Set();
  const inCenter = key => center === 'all' || center === key;
  for (const [code, member] of assignments) {
    if (!member.registered || member.area == null || member.reviewArea !== undefined || !inCenter(centers[member.center])) continue;
    if (!areas.has(member.area)) areas.set(member.area, { counts: emptyCounts(), members: new Map() });
    areas.get(member.area).members.set(code, 0);
    areas.get(member.area).counts.registered++;
  }
  for (const { date, centerKey, rows } of ledger.days) {
    if (!window.has(date) || !inCenter(centerKey)) continue;
    if (rows.length) observedDates.add(date);
    for (const { customerCode, evidence } of rows) {
      const assignment = assignments.get(customerCode);
      const area = areas.get(assignment?.area);
      if (!area?.members.has(customerCode) || centers[assignment.center] !== centerKey) {
        unplaced.add(customerCode);
        continue;
      }
      matched.set(customerCode, (matched.get(customerCode) ?? 0) | kinds[evidence]);
    }
  }
  const summary = { ...emptyCounts(), scopedAreas: areas.size, observedAreas: 0, missingAreas: 0, unplaced: unplaced.size };
  for (const area of areas.values()) {
    const { counts, members } = area;
    for (const code of members.keys()) {
      const flags = matched.get(code) ?? 0;
      members.set(code, flags);
      counts.observed += Number(flags !== 0);
      counts.orders += Number(Boolean(flags & kinds.order_confirmed));
      counts.dispatch += Number(Boolean(flags & kinds.dispatch_confirmed));
      counts.completed += Number(Boolean(flags & kinds.delivery_completed));
    }
    for (const key of Object.keys(counts)) summary[key] += counts[key];
    summary.observedAreas += Number(counts.observed > 0);
  }
  summary.missingAreas = summary.scopedAreas - summary.observedAreas;
  return {
    period: { days, start: dates[0], end }, publishedThrough: endDate, availableFrom: startDate,
    observedDays: observedDates.size, summary, areas,
  };
}

export function projectPostalDispatchDensity(ledger, assignments, { days, center, end, areaSize, highAt }) {
  const dates=datesFor(end,90).slice(-days);
  const window=new Set(dates);
  const selectedCenters=center==='all'?centers:[center];
  const allowedCenters=new Set(selectedCenters);
  const areas=new Map();
  const observedDates=new Set();
  let located=0, unlocated=0, observedScopeDays=0;
  for(const {date,centerKey,source,coverage,rows} of ledger.days) {
    if(source!=='wms_dispatch'||!window.has(date)||!allowedCenters.has(centerKey))continue;
    const customers=new Set(rows.filter(row=>row.evidence==='dispatch_confirmed').map(row=>row.customerCode));
    if(customers.size||coverage==='complete') {
      observedDates.add(date);
      observedScopeDays++;
    }
    for(const code of customers) {
      const member=assignments.get(code);
      if(member?.center!==centerKey) {unlocated++;continue;}
      let area=areas.get(member.area);
      if(!area) {
        const areaKm2=areaSize(member.area);
        if(!Number.isFinite(areaKm2)||areaKm2<=0) {unlocated++;continue;}
        area={areaKm2,dispatchCount:0,density:0};
        areas.set(member.area,area);
      }
      area.dispatchCount++;
      located++;
    }
  }
  const tones=[];
  for(const [id,area] of areas) {
    area.density=area.dispatchCount/area.areaKm2;
    tones.push([id,area.density>=highAt?'HIGH':'LOW']);
  }
  return {
    period:{days,start:dates[0],end}, publishedThrough:ledger.endDate, observedDays:observedDates.size,
    summary:{located,unlocated,observedScopeDays,missingScopeDays:days*selectedCenters.length-observedScopeDays},
    areas,tones
  };
}

export function projectConfirmedPostalDensity(window, assignments, { days, center, areaSize, operatingPoints }) {
  const end=window.endDate, dates=datesFor(end,90).slice(-days), wanted=new Set(dates);
  const areas=new Map(), active=new Map(), observedDates=new Set();
  const nearbyCodes=operatingPoints?new Set():null;
  let located=0, unlocated=0, observedScopeDays=0;
  for(const {date,centerKey,codes} of window.batches) {
    if(!wanted.has(date)||center!=='all'&&centerKey!==center)continue;
    observedDates.add(date);
    observedScopeDays++;
    for(const code of codes) {
      // A validated location is usable for proximity even without polygon membership.
      if(operatingPoints?.has(code) && (center==='all'||operatingPoints.get(code).center===centerKey))
        nearbyCodes.add(code);
      // Only reuse a verified match within this one projection. A historical
      // dispatch at a different center must still count as unlocated.
      let match=active.get(code);
      if(!match) {
        const member=assignments.get(code);
        if(member?.center!==centerKey) {unlocated++;continue;}
        let area=areas.get(member.area);
        if(!area) {
          const areaKm2=areaSize(member.area);
          if(!Number.isFinite(areaKm2)||areaKm2<=0) {unlocated++;continue;}
          area={areaKm2,dispatchCount:0,density:0,members:new Map(),lastDispatchDay:null};
          areas.set(member.area,area);
        }
        const stats={lastDispatchDay:date,dispatchCount:0};
        area.members.set(code,stats);
        match={centerKey,area,stats};
        active.set(code,match);
      }
      if(match.centerKey!==centerKey){unlocated++;continue;}
      const {area,stats}=match;
      area.dispatchCount++;
      located++;
      stats.dispatchCount++;
      if(date>stats.lastDispatchDay)stats.lastDispatchDay=date;
      if(date>(area.lastDispatchDay||''))area.lastDispatchDay=date;
    }
  }
  for(const [code,match] of active)active.set(code,match.stats.lastDispatchDay);
  const densities=[];
  for(const area of areas.values()) {
    area.density=area.dispatchCount/area.areaKm2;
    densities.push(area.density);
  }
  densities.sort((a,b)=>a-b);
  const lowAt=densities[Math.ceil(densities.length*.3)-1], highAt=densities[Math.floor(densities.length*.7)];
  const tones=[];
  for(const [id,area] of areas) {
    area.tone=area.density>=highAt&&area.density>lowAt?'HIGH':
      area.density<=lowAt&&area.density<highAt?'LOW':'MEDIUM';
    tones.push([id,area.tone]);
  }
  return {
    period:{days,start:dates[0],end}, publishedThrough:end, observedDays:observedDates.size,
    summary:{located,unlocated,operatingStores:nearbyCodes?.size??active.size,observedScopeDays,
      ...(nearbyCodes&&{postalStores:active.size}),
      missingScopeDays:days*(center==='all'?centers.length:1)-observedScopeDays},
    areas,active,tones,...(nearbyCodes&&{nearbyCodes})
  };
}

export function dispatchDistanceFrom([lat,lng]) {
  const rad=Math.PI/180, cos=Math.cos(lat*rad);
  return point=>{
    const haversine=Math.sin((point.lat-lat)*rad/2)**2+
      cos*Math.cos(point.lat*rad)*Math.sin((point.lng-lng)*rad/2)**2;
    return 12742017.6*Math.asin(Math.sqrt(Math.min(1,haversine)));
  };
}

export function dispatchDistances(codes, points, location, radius=0, postalMembers) {
  const distanceTo=dispatchDistanceFrom(location);
  let nearest=Infinity, nearby500=0, nearby=0, unassigned500=0;
  for(const code of codes) {
    const point=points.get(code);
    if(!point)continue;
    const distance=distanceTo(point);
    nearest=Math.min(nearest,distance);
    if(distance<=500){nearby500++;if(postalMembers&&!postalMembers.has(code))unassigned500++;}
    if(radius&&distance<=radius)nearby++;
  }
  const precision=postalMembers?10:1;
  return {nearest:Number.isFinite(nearest)?Math.round(nearest*precision)/precision:null,nearby500,
    ...(unassigned500&&{unassigned500}),nearby:radius?nearby:null,radius};
}
