export const REGISTERED_OSAN_CENTER=Object.freeze({
  id:'osan',
  verified:true,
  sourceVersion:'operator-confirmed:2026-11-07',
  lat:37.1420107,
  lng:127.0794408,
  address:'경기도 오산시 동부대로 446'
});

// Delivery Admin camp coordinates only. This list grants no live delivery access.
export const REGIONAL_CAMPS=Object.freeze([
  Object.freeze({id:'yeongnam',verified:true,sourceVersion:'delivery-admin:3',lat:35.5260226,lng:129.0886034}),
  Object.freeze({id:'honam',verified:true,sourceVersion:'delivery-admin:4',lat:35.252763,lng:126.719289})
]);
