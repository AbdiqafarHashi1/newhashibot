import {refreshConfirmedEntryProvider} from './confirmed-entry-provider-refresh.ts';

/** Overlap a bounded set of existing Bybit observations with the scheduled
 * scan. Never pass the results to the account brain. Its own scoped read
 * still requires a current, healthy observation and refreshes again if stale.
 * Any accounts beyond this small batch keep the normal on-demand refresh. */
export async function refreshScanningAccounts(db:any,refresh=refreshConfirmedEntryProvider){
 const {data,error}=await db.from('connected_execution_accounts')
  .select('id,customer_id,provider,environment')
  .eq('provider','bybit').in('environment',['demo','live'])
  .eq('enabled',true).eq('execution_enabled',true).eq('monitor_enabled',true)
  .in('runtime_control',['START','RESUME']).is('launch_archived_at',null)
  .not('credentials_verified_at','is',null).eq('provider_health','healthy')
  .order('last_synchronized_at',{ascending:true,nullsFirst:true}).limit(4);
 if(error||!Array.isArray(data))throw Error('SCAN_PROVIDER_SCOPE_UNAVAILABLE');
 const checks=await Promise.allSettled(data.map(account=>refresh(db,account)));
 if(checks.some(c=>c.status==='rejected'))throw Error('SCAN_PROVIDER_REFRESH_UNAVAILABLE');
}
