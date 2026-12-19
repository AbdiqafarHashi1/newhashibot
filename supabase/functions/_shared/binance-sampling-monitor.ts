import {internalFunctionHeaders} from './internal-function-headers.ts';

/** Only called by authenticated scheduled work. The recipient rechecks the
 * exact approved instance. An empty approval set produces no provider calls. */
export async function observeBinanceSamples(db:any,headers=internalFunctionHeaders){
 const {data,error}=await db.rpc('binance_sampling_monitor_accounts');
 if(error||!Array.isArray(data))throw Error('BINANCE_SAMPLE_MONITOR_SCOPE_UNAVAILABLE');
 const results=await Promise.allSettled(data.map(async row=>{
  if(!row?.customer_id||!row.account_id||!row.execution_account_id||!row.execution_instance_id)throw Error('SCOPE_REQUIRED');
  const result=await db.functions.invoke('binance-testnet-monitor',{headers:headers(),body:{
   source:'approved_binance_testnet_watch',customer_id:row.customer_id,account_id:row.account_id,
   execution_account_id:row.execution_account_id,execution_instance_id:row.execution_instance_id,
  }});
  if(result.error||result.data?.success!==true)throw Error('OBSERVATION_FAILED');
 }));
 if(results.some(r=>r.status==='rejected'))throw Error('BINANCE_SAMPLE_MONITOR_UNAVAILABLE');
}
