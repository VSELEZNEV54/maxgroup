import {setTimeout as pause} from 'node:timers/promises';
import {deliverNext} from './crm.ts';
import {refreshFeed} from './catalog.ts';
import {pool} from './db.ts';
const stop=new AbortController();
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>stop.abort());
async function loop(job:()=>Promise<unknown>,delay:number,label:string){
  while(!stop.signal.aborted){
    try{const more=await job();if(more===true)continue;}catch(e){console.error(label,e instanceof Error?e.name:'Error');}
    await pause(delay,undefined,{signal:stop.signal}).catch(()=>{});
  }
}
await Promise.all([loop(()=>process.env.CRM_ENABLED==='1'?deliverNext():Promise.resolve(false),2500,'crm'),
  loop(refreshFeed,Math.max(60,Number(process.env.CATALOG_INTERVAL_SECONDS)||900)*1000,'catalog')]);
await pool.end();
