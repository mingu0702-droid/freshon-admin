import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createOpsmapStagePilotApp} from './opsmapStagePilot.js';
import {createStagePilotRuntime} from './opsmapStagePilotTransport.js';
import {runOpsmapStagePilot} from '../scripts/run-opsmap-stage-pilot.mjs';

export async function startOpsmapStagePilot(plan) {
  if(plan?.schema!==1||typeof plan.publicKey!=='string'||
    !Number.isSafeInteger(plan.deadlineAt))throw Error('OPSMAP_STAGE_PILOT_PLAN');
  const app=createOpsmapStagePilotApp({publicKey:plan.publicKey,deadlineAt:plan.deadlineAt,notBeforeAt:plan.notBeforeAt,
    async runPilot(work){
      const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'opsmap-pilot-'));
      try{
        const runtime=await createStagePilotRuntime(process.env,path.join(temporary,'archive'),work.deadlineAt);
        return await runOpsmapStagePilot({...work,...runtime});
      }catch(error){
        const code=/^OPSMAP_(?:STAGE_)?PILOT_[A-Z_]{1,65}$/.test(error?.code||error?.message||'')?
          error.code||error.message:'OPSMAP_STAGE_PILOT_UNAVAILABLE';
        console.warn(JSON.stringify({component:'opsmap-stage-pilot-admission',code}));
        throw error;
      }finally{await fs.rm(temporary,{recursive:true,force:true});}
    }});
  app.listen(Number(process.env.PORT||10000),'0.0.0.0');
}
