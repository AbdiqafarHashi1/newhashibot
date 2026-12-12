import {livePermissionRiskCeiling} from './live-permission-policy.ts';
/** Cell47 uses the same account-bound live grant as ordinary execution.
 * Customer availability is not permission to start, place an order or exceed
 * the grant's current equity/risk limit. Never infer a grant from environment.
 */
const stable=(value:any):string=>JSON.stringify(value&&typeof value==='object'?Array.isArray(value)?value.map(x=>JSON.parse(stable(x))):Object.fromEntries(Object.keys(value).sort().map(k=>[k,JSON.parse(stable(value[k]))])):value??null);
export function cell47ExecutionAuthority(account:any,engine:string,equity:number,now:number,evidence?:{environmentPermitted:boolean;permission:any;roundtrip:any;engineCertificationMatched?:boolean}){
 if(!Number.isFinite(equity)||equity<=0||!Number.isFinite(now))throw Error('CELL47_CURRENT_ACCOUNT_EVIDENCE_REQUIRED');
 if(account.environment==='demo')return {liveAuthorized:false,maximumRiskFraction:Infinity};
 if(account.environment!=='live')throw Error('CELL47_EXECUTION_ENVIRONMENT_REQUIRED');
 const p=evidence?.permission,c=evidence?.roundtrip,expires=Date.parse(p?.expires_at),authorized=Date.parse(p?.authorized_at);
 const configuration={preset:account.policy_preset,...(account.policy_overrides?.policy_configuration??{})};
 if(evidence?.environmentPermitted!==true||!p||p.execution_account_id!==account.id||p.customer_id!==account.customer_id||p.revoked_at!=null||!Number.isFinite(expires)||expires<=now||!Number.isFinite(authorized)||authorized>now||p.policy_version!==account.policy_version||stable(p.policy_configuration)!==stable(configuration)
  ||typeof p.maximum_equity!=='number'||!Number.isFinite(p.maximum_equity)||p.maximum_equity<=0||equity>p.maximum_equity
  ||typeof p.maximum_risk_pct!=='number'||!Number.isFinite(p.maximum_risk_pct)||p.maximum_risk_pct<=0||p.maximum_risk_pct>livePermissionRiskCeiling(account.account_mode??account.accountType??'',p.consent_version))
  throw Error('CELL47_CURRENT_LIVE_PERMISSION_REQUIRED');
 if(!c||(c.id!==p.certification_run_id&&evidence?.engineCertificationMatched!==true)||c.execution_account_id!==p.demo_account_id||c.customer_id!==account.customer_id||c.status!=='PASSED'||c.protection_state!=='VERIFIED'||c.strategy_id!==engine||c.strategy_version!=='cell47/v1')throw Error('CELL47_MATCHING_ROUNDTRIP_REQUIRED');
 return {liveAuthorized:true,maximumRiskFraction:p.maximum_risk_pct/100};
}
export async function loadCell47ExecutionAuthority(db:any,account:any,engine:string,equity:number,now:number){
 if(account.environment!=='live')return cell47ExecutionAuthority(account,engine,equity,now);
 const [permission,permitted]=await Promise.all([
  db.from('account_live_permissions').select('*').eq('execution_account_id',account.id).eq('customer_id',account.customer_id).maybeSingle(),
  db.rpc('execution_environment_permitted',{p_account:account.id}),
 ]);
 if(permission.error||permitted.error)throw Error('CELL47_LIVE_AUTHORITY_UNAVAILABLE');
 const grant=permission.data;
 if(!grant?.certification_run_id)throw Error('CELL47_CURRENT_LIVE_PERMISSION_REQUIRED');
 const roundtrip=await db.rpc('load_customer_live_engine_certification',{p_account:account.id,p_engine:engine});
 if(roundtrip.error)throw Error('CELL47_LIVE_AUTHORITY_UNAVAILABLE');
 return cell47ExecutionAuthority(account,engine,equity,now,{environmentPermitted:permitted.data===true,permission:grant,roundtrip:roundtrip.data,engineCertificationMatched:roundtrip.data!=null});
}
