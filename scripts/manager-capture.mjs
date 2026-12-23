import {join} from 'node:path'
import assert from 'node:assert/strict'
export async function capture(p,out){
 p.setDefaultTimeout(18000)
 const ready=async()=>{await p.waitForSelector('#result:not([hidden]) .big');await p.evaluate(()=>document.fonts.ready)}
 const click=async sel=>{await p.click(sel);await ready()}
 const shot=async(name,selector)=>{if(selector)await p.locator(selector).screenshot({path:join(out,name+'.png')});else{await p.evaluate(()=>scrollTo(0,0));await p.screenshot({path:join(out,name+'.png')})}}
 const pick=async k=>{await click('[data-k="'+k+'"]');console.log(k,await p.locator('#regions tbody tr').count());await shot(k)}
 await shot('week')
 await pick('day');await pick('month');await pick('year');await pick('cumulative')
 const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#excel')])
 await dl.saveAs(join(out,'report.xlsx'))
 for(const [btn,name] of [['pdf','summary'],['full','detail']]){
  await p.evaluate(()=>delete document.body.dataset.print)
  await p.click('#'+btn);await p.waitForFunction(()=>document.body.dataset.print)
  await p.pdf({path:join(out,name+'.pdf'),format:'A4',printBackground:true})
 }
 await pick('week')
 await shot('centers','#centers')
 await click('#expand');await shot('analysis','#analysis');await click('#expand')
 await click('#zoom');await shot('zoom');await click('#zoom')
 await p.click('#options');await p.click('#showChannel');await p.waitForSelector('#chOptions button');await shot('naver','#sources');await p.getByRole('button',{name:'척척밥상',exact:true}).click();await shot('brand','#sources')
 await p.click('#options')
 await click('#regions tbody tr:first-child')
 await shot('province')
 await click('#regions tbody tr:first-child')
 await p.waitForSelector('#detail tbody tr')
 await p.click('#detail tbody tr:first-child')
 await p.waitForSelector('#place:not([hidden])');await shot('shops','#detailBox')
 await click('#back');await click('#home')
 for(const c of ['오산','영남','호남','전체']){
  await p.selectOption('#center','@'+c);await ready()
  assert.ok((await p.textContent('#period')).includes(c))
 }
 await p.click('#options');await p.selectOption('#basisCompare','custom')
 for(const [id,v] of [['start','2026-12-15'],['priorFrom','2026-12-07'],['priorTo','2026-12-14']])await p.fill('#'+id,v)
 await click('#apply')
 assert.ok((await p.textContent('#period')).includes('2026-12-15'))
 await p.click('#reset');await ready()
 await p.selectOption('#channel','네이버')
 await p.waitForSelector('#period:has-text("네이버")')
 for(const k of ['week','month','year','cumulative','day']){
  await click('[data-k="'+k+'"]')
  await shot('naver-'+k)
  if(k==='month'){
   await p.click('#expand')
   await p.waitForSelector('#long:has-text("최대 거래처")')
   await shot('naver-focus','#analysis')
   await p.click('#close')
  }
  if(k==='week'||k==='cumulative'){
   if(k==='week'){await click('#zoom');await shot('naver-map');await click('#zoom')}
   const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#excel')])
   await dl.saveAs(join(out,'naver-'+k+'.xlsx'))
   await p.evaluate(()=>delete document.body.dataset.print)
   await p.click('#pdf');await p.waitForFunction(()=>document.body.dataset.print)
   await p.pdf({path:join(out,'naver-'+k+'.pdf'),format:'A4',printBackground:true})
  }
  console.log(k,await p.locator('#cards .big').first().textContent())
 }
 await shot('naver-centers','#centers')
 const [nx]=await Promise.all([p.waitForEvent('download'),p.click('#excel')])
 await nx.saveAs(join(out,'naver.xlsx'))
 await p.evaluate(()=>delete document.body.dataset.print)
 await p.click('#pdf');await p.waitForFunction(()=>document.body.dataset.print)
 await p.pdf({path:join(out,'naver.pdf'),format:'A4',printBackground:true})
 if(await p.locator('#regions tbody tr:visible').count()){
  await click('#regions tbody tr:first-child');await shot('naver-region')
  await click('#regions tbody tr:first-child');await p.locator('#detail tbody tr').filter({hasText:'등록 위치'}).first().click();await p.waitForSelector('#place svg circle');await shot('naver-shop','#detailBox')
 }
 console.log('complete',process.resourceUsage().maxRSS/1024)
}
