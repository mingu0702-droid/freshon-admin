import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {chromium} from 'playwright';

const origin='https://wms-roster.test';
const assets=new URL('../public/opsmap/',import.meta.url);
const fixtures=[
  ['223',3,1200,['강원 속초시','강원 고성군']],
  ['105',12,950,['서울 관악구']],
  ['18',2,2200,['경기 오산시']],
  ['용 01',1,-300,['서울 관악구']],
  ['척04',null,300,['충남 공주시']],
];
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const page=await browser.newPage();
  await page.route(origin+'/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:`
      <main><aside></aside><section></section></main>
      <script type="module">
        import {mountDispatchV4} from '/dispatch-reference-v4.mjs';
        const fixtures=${JSON.stringify(fixtures)};
        const vehicles=new Map(fixtures.map(([vehicle,waypointCount,amount,areas])=>[
          vehicle,{vehicle,waypointCount,amount,wmsConfirmed:true,stops:areas.map(deliveryArea=>({deliveryArea}))}
        ]));
        window.picks=[];
        const board=mountDispatchV4({left:document.querySelector('aside'),right:document.querySelector('section'),
          selectCandidate(){},selectRoute(vehicle){window.picks.push(vehicle);board.setVehicle(vehicle);}});
        board.open();
        board.setDay({date:'2026-12-08',vehicles,amountsVerified:true});
      </script>`});
    const path=url.pathname.slice(1);
    if(!/^dispatch-reference(?:-v4|-dedicated)?\.mjs$/.test(path))return route.abort();
    return route.fulfill({contentType:'application/javascript',body:await fs.readFile(new URL(path,assets))});
  });
  await page.goto(origin);
  const rows=page.locator('[data-dispatch-v4-route]');
  const keys=()=>rows.evaluateAll(nodes=>nodes.map(node=>node.dataset.dispatchV4Route));
  const header=name=>page.getByRole('button',{name,exact:true});
  const vehicle=page.getByRole('searchbox',{name:'호차 검색'});
  const area=page.getByRole('searchbox',{name:'배송지역 검색'});
  await rows.first().waitFor();
  assert.deepEqual(await keys(),['18','105','223','용 01','척04']);
  assert.equal(await header('호차').getAttribute('data-direction'),'asc');
  await header('호차').click();
  assert.deepEqual(await keys(),['척04','용 01','223','105','18']);
  await header('착수').click();
  assert.deepEqual(await keys(),['105','223','18','용 01','척04']);
  await header('착수').click();
  assert.deepEqual(await keys(),['용 01','18','223','105','척04']);
  await header('매출').click();
  assert.deepEqual(await keys(),['18','223','105','척04','용 01']);
  await header('매출').click();
  assert.deepEqual(await keys(),['용 01','척04','105','223','18']);
  await header('주 배송지역').click();
  assert.equal(await header('주 배송지역').getAttribute('data-direction'),'asc');
  await header('주 배송지역').click();
  assert.equal(await header('주 배송지역').getAttribute('data-direction'),'desc');
  await page.locator('[data-dispatch-v4-route="223"]').click();
  await vehicle.fill('용 01호');
  assert.deepEqual(await keys(),['용 01']);
  await vehicle.fill('');
  await area.fill('강원 고성군');
  assert.deepEqual(await keys(),['223']);
  await area.fill('');
  await page.getByText('착수·매출 범위',{exact:true}).click();
  const waypointMin=page.getByRole('spinbutton',{name:'착수 최소'}), waypointMax=page.getByRole('spinbutton',{name:'착수 최대'});
  const amountMin=page.getByRole('spinbutton',{name:'매출 최소'}), amountMax=page.getByRole('spinbutton',{name:'매출 최대'});
  await waypointMin.fill('2');
  await waypointMax.fill('3');
  await amountMin.fill('1000');
  await amountMax.fill('1300');
  assert.deepEqual(await keys(),['223']);
  assert.equal(await rows.first().getAttribute('aria-pressed'),'true');
  await amountMax.fill('100');
  assert.deepEqual(await keys(),[]);
  assert.equal(await page.getByText('착수·매출의 최소값과 최대값을 확인하세요.').isVisible(),true);
  await amountMax.fill('1300');
  assert.equal(await rows.first().getAttribute('aria-pressed'),'true');
  assert.deepEqual(await page.evaluate(()=>window.picks),['223']);
  assert.match(await page.locator('.dispatch-v4-source').innerText(),/^2026-12-08 배송/);
  console.log('WMS roster sort, filters, route selection and date verified');
}finally{await browser.close();}
