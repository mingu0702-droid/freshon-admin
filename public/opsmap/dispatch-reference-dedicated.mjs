export function isDedicatedDispatchVehicle(vehicle) {
  if (typeof vehicle !== 'string') return false;
  const label = vehicle.normalize('NFKC').replace(/\s+/g,'').replace(/호(?:차)?$/,'');
  return /^(?:척(?:척)?\d{1,5}|척척(?:전용|배차)?|척차)$/.test(label);
}
