(function(root){
  'use strict';
  const aliases={서울특별시:'서울',부산광역시:'부산',대구광역시:'대구',인천광역시:'인천',광주광역시:'광주',
    대전광역시:'대전',울산광역시:'울산',세종특별자치시:'세종',경기도:'경기',강원특별자치도:'강원',
    충청북도:'충북',충청남도:'충남',전북특별자치도:'전북',전라남도:'전남',경상북도:'경북',경상남도:'경남',제주특별자치도:'제주'};
  const preferred={부산:'부산광역시',오산:'경기도 오산시',진접읍사무소:'경기도 남양주시 진접읍'};
  const normalize=text=>text.normalize('NFKC').replace(/\s+/g,'');
  const possible=text=>/^[가-힣\d·.\s]{2,45}$/.test(text)&&/[가-힣]/.test(text);
  let reading, index;
  function load(){
    return reading??=fetch('assets/administrative-regions-v1.json?v=20261208a', {cache:'force-cache',priority:'low'})
      .then(response=>{if(!response.ok)throw Error('REGION_INDEX_UNAVAILABLE');return response.json();})
      .then(data=>{index=createIndex(data.rows);return index;})
      .catch(error=>{reading=null;throw error;});
  }
  function createIndex(rows){
    const full=new Map(),exact=new Map(),short=new Map();
    function add(map,key,row){
      key=normalize(key);
      const matches=map.get(key)||[];
      if(!matches.some(item=>item.label===row.label))map.set(key,[...matches,row]);
    }
    for(const [label,lat,lng,west,south,east,north,code] of rows){
      const parts=label.split(' '),name=parts.at(-1);
      const row={label,name,...(Number.isFinite(lat)&&Number.isFinite(lng)?{lat,lng,bounds:[west,south,east,north],code}: {})};
      add(full,label,row);
      if(parts.length>1){
        add(exact,name,row);
        if(parts.length>2)add(full,parts.slice(1).join(' '),row);
        const province=aliases[parts[0]];
        if(province)add(full,[province,...parts.slice(1)].join(' '),row);
        if(/[시군구읍면동]$/.test(name))add(short,name.slice(0,-1),row);
      }else if(aliases[name])add(short,aliases[name],row);
    }
    return text=>{
      const key=normalize(text),fixed=preferred[key];
      return (fixed&&full.get(normalize(fixed)))||full.get(key)||exact.get(key)||short.get(key)||[];
    };
  }
  root.OpsmapAdministrativeRegions=Object.freeze({possible,createIndex,async match(text){
    return possible(text)?(index||await load())(text):[];
  }});
  if(typeof root.fetch==='function')void load().catch(()=>{});
})(window);
