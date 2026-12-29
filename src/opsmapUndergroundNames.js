// 독립 검증을 마친 공공시설에만 적용한다. 주소 변경도 같은 상가명이 남아 있으면 지상용 색인으로 넘기지 않는다.
const facilities=["수원역지하도상가"];
export const requiresUndergroundProof=row=>typeof row?.basicAddress==='string'&&
  facilities.some(name=>row.basicAddress.includes(name));
// 승인 우편·상권 자료의 두 SHA-256, 건물관리번호, 시군구용건물명의 결합 해시.
export const approvedUndergroundNames=new Set([
  "504f95d01b06eab134119ee732e1c012427903c1285dde4f710a7bfeac02fddb"
]);
// 이미 저장된 지하 대표점은 새 주소에서 자동 교체하지 않는다.
export const protectedUndergroundPoint="6fa7f782175df56001bac0435b98f4a38a6eec2107ec995fcde104a13ccc4f3a";
