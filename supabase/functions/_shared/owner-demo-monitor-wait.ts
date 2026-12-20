import {aiDemoSignalMirrorScope} from './ai-demo-signal-mirror.ts';

// The scheduled Bybit reader and the entry reader can meet at a minute
// boundary. Wait only for the existing, account-bound read to persist.
// This path never starts a second monitor or retries an order.
export async function waitForOwnerDemoMonitor(db:any, source:any, error:unknown,
 clock=Date.now, sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))){
 const a=source?.account, start=clock(), expiry=Date.parse(source?.signal?.expires_at);
 if(!(error instanceof Error)||error.message!=='SCOPED_PROVIDER_OBSERVATION_UNAVAILABLE'||
    !Number.isFinite(expiry)||expiry<=start||source.signal.status!=='active'||
    !a?.account_id||!a.execution_instance_id||aiDemoSignalMirrorScope(a,source.ai_demo_signal_mirror,start)?.provider!=='BYBIT')
  throw error;
 const deadline=Math.min(start+7000,expiry);
 for(const delay of [400,700,1000,1400,1500,1600]){
  if(clock()+delay>=deadline)break;
  await sleep(delay);
  if(clock()>=deadline)break;
  const {data:row,error:issue}=await db.from('connected_execution_accounts')
    .select('account_id,provider_health,last_synchronized_at,execution_instance_id')
    .eq('id',a.id).eq('customer_id',a.customer_id).eq('provider','bybit').eq('environment','demo')
    .eq('execution_instance_id',a.execution_instance_id).eq('account_id',a.account_id)
    .eq('policy_version',a.policy_version).eq('provider_account_identity',a.provider_account_identity)
    .eq('enabled',true).eq('monitor_enabled',true).single();
  if(issue||!row||row.account_id!==a.account_id||row.execution_instance_id!==a.execution_instance_id)throw error;
  const now=clock(),stamp=Date.parse(row.last_synchronized_at);
  if(now>=deadline)break;
  if(String(row.provider_health).toLowerCase()==='healthy'&&stamp>=start-5000&&(!a.last_synchronized_at||stamp>Date.parse(a.last_synchronized_at))&&now-stamp>=-5000&&now-stamp<20000)return;
 }
 throw error;
}
