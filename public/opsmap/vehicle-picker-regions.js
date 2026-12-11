const provinceAliases = new Map();

export const addressRegionParts = (() => {
  // Only accept named municipalities at the beginning of a Customer address.
  const municipalities = [
    ['서울 서울시 서울특별시', '종로구 중구 용산구 성동구 광진구 동대문구 중랑구 성북구 강북구 도봉구 노원구 은평구 서대문구 마포구 양천구 강서구 구로구 금천구 영등포구 동작구 관악구 서초구 강남구 송파구 강동구'],
    ['부산 부산시 부산광역시', '중구 서구 동구 영도구 부산진구 동래구 남구 북구 해운대구 사하구 금정구 강서구 연제구 수영구 사상구 기장군'],
    ['대구 대구시 대구광역시', '중구 동구 서구 남구 북구 수성구 달서구 달성군 군위군'],
    ['인천 인천시 인천광역시', '중구 동구 미추홀구 연수구 남동구 부평구 계양구 서구 강화군 옹진군 제물포구 영종구 서해구 검단구'],
    ['광주 광주시 광주광역시', '동구 서구 남구 북구 광산구'],
    ['대전 대전시 대전광역시', '동구 중구 서구 유성구 대덕구'],
    ['울산 울산시 울산광역시', '중구 남구 동구 북구 울주군'],
    ['경기 경기도', '수원시 성남시 의정부시 안양시 부천시 광명시 평택시 동두천시 안산시 고양시 과천시 구리시 남양주시 오산시 시흥시 군포시 의왕시 하남시 용인시 파주시 이천시 안성시 김포시 화성시 광주시 양주시 포천시 여주시 연천군 가평군 양평군'],
    ['강원 강원도 강원특별자치도', '춘천시 원주시 강릉시 동해시 태백시 속초시 삼척시 홍천군 횡성군 영월군 평창군 정선군 철원군 화천군 양구군 인제군 고성군 양양군'],
    ['충북 충청북도', '청주시 충주시 제천시 보은군 옥천군 영동군 증평군 진천군 괴산군 음성군 단양군'],
    ['충남 충청남도', '천안시 공주시 보령시 아산시 서산시 논산시 계룡시 당진시 금산군 부여군 서천군 청양군 홍성군 예산군 태안군'],
    ['전북 전라북도 전북특별자치도', '전주시 군산시 익산시 정읍시 남원시 김제시 완주군 진안군 무주군 장수군 임실군 순창군 고창군 부안군'],
    ['전남 전라남도', '목포시 여수시 순천시 나주시 광양시 담양군 곡성군 구례군 고흥군 보성군 화순군 장흥군 강진군 해남군 영암군 무안군 함평군 영광군 장성군 완도군 진도군 신안군'],
    ['경북 경상북도', '포항시 경주시 김천시 안동시 구미시 영주시 영천시 상주시 문경시 경산시 의성군 청송군 영양군 영덕군 청도군 고령군 성주군 칠곡군 예천군 봉화군 울진군 울릉군'],
    ['경남 경상남도', '창원시 진주시 통영시 사천시 김해시 밀양시 거제시 양산시 의령군 함안군 창녕군 고성군 남해군 하동군 산청군 함양군 거창군 합천군'],
    ['제주 제주도 제주특별자치도', '제주시 서귀포시'],
  ];
  const byProvince = new Map(), unambiguousMunicipalityProvince = new Map();
  for (const [provinces, names] of municipalities) {
    const aliases = provinces.split(' ');
    const canonical = aliases.at(-1);
    const allowed = new Set(names.split(' '));
    provinceAliases.set(canonical, aliases);
    for (const name of allowed) {
      unambiguousMunicipalityProvince.set(name,unambiguousMunicipalityProvince.has(name)?null:canonical);
    }
    for (const province of aliases) byProvince.set(province, { canonical, allowed });
  }
  const combined = '전남광주통합특별시';
  byProvince.set(combined, {canonical: combined, allowed: new Set([...byProvince.get('전남').allowed, ...byProvince.get('광주').allowed])});
  const sejong = '세종특별자치시';
  const sejongAliases = ['세종', '세종시', sejong];
  provinceAliases.set(sejong, sejongAliases);
  const districts = new Map(Object.entries({
    수원시: '장안구 권선구 팔달구 영통구', 성남시: '수정구 중원구 분당구', 부천시: '원미구 소사구 오정구',
    안양시: '만안구 동안구', 안산시: '상록구 단원구', 고양시: '덕양구 일산동구 일산서구',
    용인시: '처인구 기흥구 수지구', 청주시: '상당구 서원구 흥덕구 청원구', 천안시: '동남구 서북구',
    전주시: '완산구 덕진구', 포항시: '남구 북구', 창원시: '의창구 성산구 마산합포구 마산회원구 진해구',
    화성시: '만세구 효행구 병점구 동탄구'
  }).map(([city, names]) => [city, new Set(names.split(' '))]));

  return function addressRegionParts(address,{inferProvince=false}={}) {
    let [province, ...parts] = String(address || '').normalize('NFKC').trim().split(/\s+/);
    if(inferProvince&&!byProvince.has(province)&&!sejongAliases.includes(province)){
      const inferred=unambiguousMunicipalityProvince.get(province);
      if(inferred){parts.unshift(province);province=inferred;}
    }
    const nestedGwangju = province === combined && parts[0] === '광주광역시';
    const [municipality, second, rest] = nestedGwangju ? parts.slice(1) : parts;
    if (sejongAliases.includes(province) && municipality) return {municipality: '세종시', region: sejong};
    const admin = byProvince.get(province);
    if (!admin?.allowed.has(municipality) || !second) return null;
    const district = rest && districts.get(municipality)?.has(second) ? second : '';
    const region = [admin.canonical, nestedGwangju ? '광주광역시' : '', municipality, district].filter(Boolean).join(' ');
    return {municipality, region};
  };
})();

export const addressMunicipality = address => addressRegionParts(address)?.municipality || '';
export const vehicleRegionQuery = value => String(value || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

export function vehicleRegionTerms(region) {
  const [province, ...parts] = region.split(' ');
  const aliases = provinceAliases.get(province) || [province];
  return [...aliases.map(alias => [alias, ...parts]), ...parts.map((_, index) => parts.slice(index))]
    .map(terms => vehicleRegionQuery(terms.join(' ')));
}

if (typeof window === 'object') window.MapVehiclePickerRegions = { addressRegionParts, addressMunicipality, vehicleRegionQuery, vehicleRegionTerms };
