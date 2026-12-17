import {test} from 'node:test';import assert from 'node:assert/strict';
import {installReleaseSchedules,releaseSchedules} from '../../supabase/functions/_shared/release-schedules';
function withNoSavedConnections(write:(name:string,p:any)=>Promise<any>){return {rpc:async(name:string,p:any)=>name==='load_hashibot_signal_connections'?{data:{},error:null}:write(name,p)};}
test('saved Telegram worker secret must be verified before any schedule installation and never falls back to a stale key',async()=>{
 let writes=0;
 const db={rpc:async(name:string)=>{
  if(name==='load_hashibot_signal_connections')return {data:{TELEGRAM:{revision:2,verified_revision:1,verified_at:null,identity:{},last_error:null,values:{TELEGRAM_BOT_TOKEN:'fixture-bot',TELEGRAM_WORKER_SECRET:'fixture-new-worker-secret'}}},error:null};
  writes++;throw Error('installation must not run');
 }};
 const r=await installReleaseSchedules(db,'owner','https://uqiwbzfcntlcyyewawfc.supabase.co',()=> 'fixture-old-edge-secret');
 assert.equal(r.state,'SECRETS_REQUIRED');assert.equal(writes,0);
 assert(r.missing?.some(x=>x.missingSecret==='TELEGRAM_WORKER_SECRET'));
 assert(!JSON.stringify(r).includes('fixture-'));
});
test('unavailable secure settings prevent schedule writes',async()=>{
 let writes=0;
 const db={rpc:async(name:string)=>{if(name==='load_hashibot_signal_connections')return {data:null,error:{message:'unavailable'}};writes++;return {data:[]};}};
 await assert.rejects(installReleaseSchedules(db,'owner','https://uqiwbzfcntlcyyewawfc.supabase.co',()=> 'fixture-only-token'),/SIGNAL_CONNECTIONS_UNAVAILABLE/);
 assert.equal(writes,0);
});
test('missing worker configuration cannot install partial or unprotected schedules',async()=>{let writes=0;const r=await installReleaseSchedules(withNoSavedConnections(async()=>{writes++}),'owner','https://uqiwbzfcntlcyyewawfc.supabase.co',()=>undefined,'ALL');assert.equal(r.state,'SECRETS_REQUIRED');assert.equal(writes,0);assert.ok(r.missing?.some(x=>x.missingSecret==='PHASE_O_WORKER_SECRET'));assert.equal(JSON.stringify(r).includes('token'),false)});
test('schedule installation uses exact worker-specific auth, drains canonical accounts and returns no tokens',async()=>{const r=await installReleaseSchedules(withNoSavedConnections(async(name:string,p:any)=>{assert.equal(name,'install_hashibot_release_schedules');assert.equal(p.p_jobs.length,12);assert.equal(p.p_actor,'owner');const byName=(n:string)=>p.p_jobs.find((j:any)=>j.name===n);assert(byName('hashibot_conditional_watch_1m'));assert(byName('hashibot_intelligence_5m'));assert.deepEqual(byName('hashibot_account_authorization_1m').body,{action:'drain'});assert.equal(byName('hashibot_telegram_membership_1m').token,'Bearer test-only-token-123456');return{data:p.p_jobs.map((j:any)=>({name:j.name,active:false}))}}),'owner','https://uqiwbzfcntlcyyewawfc.supabase.co',()=> 'test-only-token-123456','ALL');assert.equal(r.state,'INSTALLED_PAUSED');assert.equal(JSON.stringify(r).includes('test-only-token'),false);assert.equal(new Set(releaseSchedules.map(j=>j.name)).size,10)});

test('Release 1 installs only signals, intelligence, commerce, membership and acquisition; no execution secret blocks it',async()=>{const r=await installReleaseSchedules(withNoSavedConnections(async(_name:string,p:any)=>{assert.equal(p.p_jobs.length,8);assert(p.p_jobs.some((j:any)=>j.endpoint==='phase-o-worker'));assert(p.p_jobs.some((j:any)=>j.endpoint==='intelligence-engine'));assert(p.p_jobs.some((j:any)=>j.endpoint==='conditional-watch'&&j.schedule==='* * * * *'));assert(!p.p_jobs.some((j:any)=>/execution|account|monitor/.test(j.endpoint)));return{data:p.p_jobs.map((j:any)=>({name:j.name,active:false}))}}),'owner','https://uqiwbzfcntlcyyewawfc.supabase.co',key=>['SCANNER_CRON_SECRET','HASHIBOT_CRON_TOKEN','TELEGRAM_WORKER_SECRET','PHASE_O_WORKER_SECRET'].includes(key)?'fixture-only-token-123456':undefined);assert.equal(r.success,true)});
