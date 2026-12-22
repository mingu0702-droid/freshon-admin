import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {sha,checkInbox,kinds} from '../src/managerContract.mjs'
const [root,kind,pinned]=process.argv.slice(2)
const get=f=>readFileSync(join(root,f))
const b=get('long-v4/manifest.json')
if(sha(b)!==pinned||!kinds.includes(kind))throw Error('PIN')
const m=JSON.parse(b),e=m.inputs.find(x=>x.kind===kind)
const name=m.asOf+'-'+e.version.slice(0,12)+'.json'
if(!/^\d{4}-\d\d-\d\d-[a-f0-9]{12}\.json$/.test(name)||e.inbox!=='long-v4/inbox/'+kind+'/'+name||e.path!=='long-v4/input/'+kind+'/'+name)throw Error('LOCATION')
const doc=JSON.parse(get(e.inbox))
const sections=checkInbox(m,e,get(e.path),doc)
console.log('VALIDATED_NOT_APPROVED',kind,sections.length)
