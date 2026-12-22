import fs from 'node:fs'
import {createRequire} from 'node:module'
const read=f=>fs.readFileSync(new URL(f,import.meta.url),'utf8')
export function managerTemplate(blob,remote=false){
const engine=read('../public/opsmap/sales/engine.mjs').split('const fmt=')[0]
const model=read('../src/managerReport.mjs')
const hist=read('../src/managerHistory.mjs')
const lib=[read('../src/managerProjection.mjs'),hist.slice(hist.indexOf('const valid='),hist.indexOf('// Only unsaved')),engine,read('../public/opsmap/sales/productivity.mjs'),model.slice(model.indexOf('const dims='),model.indexOf('export function managerService')),model.slice(model.indexOf('export function proximity'),model.indexOf('export async function approveManager'))].join('\n').replaceAll('export ','')
const inline=(read('manager26.js')+'\n'+read('manager-insights.js')).replace('/*LONG*/',()=>read(remote?'manager-connected.js':'manager-long.js')+ (remote?read('manager-long.js').slice(read('manager-long.js').indexOf('let ticket=')):'')).replace('BLOB_DATA',blob).replace('/*MODEL*/',()=>lib)
const xlsx=fs.readFileSync(createRequire(import.meta.url).resolve('xlsx/dist/xlsx.full.min.js'),'utf8')
const html=read('manager26.html').replace('<title>',`<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:;connect-src ${remote?"'self'":"'none'"};base-uri 'none';form-action 'none'"><title>`)
 .replace('<script type="module" src="/view.js"></script>',()=>'<script>'+xlsx.replace(/<\/script/gi,'<\\/script')+'</script><script type="module">'+inline+'</script>')
return html
}
