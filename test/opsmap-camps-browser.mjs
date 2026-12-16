import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {REGISTERED_OSAN_CENTER,REGIONAL_CAMPS} from '../src/opsmap-abc/centerSettings.js';
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const page=await browser.newPage({offline:true});
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>requests.push(req.resourceType()));
  await page.setContent(`<body class="approvedShellCandidate"><div class="scrollside"><details id="waypointPlanner"><summary>경로</summary><div id="plannerStatus"></div></details><section id="runListTool"></section></div>
    <div id="detail"></div><div id="mapTopReadout"></div><div id="map" style="height:600px"></div></body>`);
  await page.addStyleTag({path:'public/opsmap/navigation-ui.css'});
  await page.evaluate(centers=>{
    window.KAKAO_MAP_CONFIG={centers};
    const map={getLevel:()=>5};
    window.MapUiLocalBridge={state:{map,selectedVehicles:[]},stores:()=>[],navigationStores:()=>[]};
    window.MapNavigationEditor={values:()=>[],setPoint:(role,code)=>window.point=[role,code],clear:()=>{}};
    window.kakao={maps:{
      LatLng:class{constructor(lat,lng){this.lat=lat;this.lng=lng;}},
      CustomOverlay:class{
        constructor({position,content,zIndex}){this.content=content;content.dataset.position=[position.lat,position.lng].join(',');content.dataset.layer=zIndex;}
        setMap(m){this.content.remove();if(m){document.querySelector('#map').append(this.content);Object.assign(this.content.style,{left:(250+300*document.querySelectorAll('.navCampAnchor').length)+'px',top:'180px'});}}
      }
    }};
  },[REGISTERED_OSAN_CENTER,...REGIONAL_CAMPS]);
  await page.addScriptTag({path:'public/opsmap/navigation-ui.js'});
  assert.deepEqual(errors,[]);
  const inspect=()=>page.evaluate(()=>Array.from(document.querySelectorAll('.navCampMarker'),m=>[
    m.textContent,m.parentElement.dataset.position,m.tagName,getComputedStyle(m).pointerEvents
  ]).sort());
  const expected=[
    ['영남센터','35.5260226,129.0886034','SPAN','none'],
    ['호남센터','35.252763,126.719289','SPAN','none'],
    ['오산센터','37.1420107,127.0794408','BUTTON','auto']
  ].sort();
  assert.deepEqual(await inspect(),expected);
  const styles=()=>page.locator('.navCampMarker').evaluateAll(nodes=>nodes.map(node=>{
    const icon=getComputedStyle(node.querySelector('svg')),name=getComputedStyle(node.querySelector('span'));
    return [Number(node.parentElement.dataset.layer)>40,icon.width,icon.height,icon.backgroundColor,icon.color,
      icon.borderColor,icon.borderWidth,icon.borderRadius,getComputedStyle(node).rowGap,name.fontSize,name.fontWeight,name.color];
  }));
  assert.deepEqual(await styles(),expected.map(()=>[true,'20px','20px','rgb(230, 221, 248)','rgb(117, 85, 165)',
    'rgb(187, 165, 223)','1px','4px','2px','11px','600','rgb(99, 69, 142)']));
  assert.deepEqual(await page.locator('.navCenterChoices button').allTextContents(),['오산센터']);
  assert.deepEqual(await page.evaluate(()=>MapNavigation.search('').map(row=>row.customerCode)),['CENTER_osan']);
  await page.locator('.osanCenterMarker').click({timeout:3000});
  await page.locator('[data-center-origin]').click({timeout:3000});
  assert.deepEqual(await page.evaluate(()=>window.point),['origin','CENTER_osan']);
  await page.evaluate(()=>{for(let i=0;i<10;i++)dispatchEvent(new Event('map-sdk-ready'));});
  assert.deepEqual(await inspect(),expected);
  await page.evaluate(()=>dispatchEvent(new CustomEvent('map-franchise-view-changed',{detail:{active:true}})));
  assert.deepEqual(await inspect(),[]);
  await page.evaluate(()=>dispatchEvent(new CustomEvent('map-franchise-view-changed',{detail:{active:false}})));
  assert.deepEqual(await inspect(),expected);
  assert.deepEqual(errors,[]);
  assert.deepEqual(requests,[]);
  console.log('PASS three camps, Osan-only routing, map re-entry, no network');
}finally{await browser.close();}
