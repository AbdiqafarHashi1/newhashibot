import {livePermissionRiskCeiling} from './live-permission-policy.ts';
/** Account-bound, short-lived permission for local MT5 decisions. No ticks/orders. */
export const TURBO_IDS = ['gold.turbo-micro-scalper','gold.turbo-momentum-scalper','gold.turbo-range-scalper','gold.turbo-trend-scalper','gold.turbo-price-action-basket'] as const;
/** Supplied only after the ordinary database environment authority has accepted this account. */
export type GoldTurboLiveAuthorization={environment_permitted:boolean;permission:any};
const stable=(value:any):string=>JSON.stringify(value&&typeof value==='object'?Array.isArray(value)?value.map(v=>JSON.parse(stable(v))):Object.fromEntries(Object.keys(value).sort().map(k=>[k,JSON.parse(stable(value[k]))])):value??null);
export function buildGoldTurboLease(account:any, mt5:any, binding:any, entitlement:any, scope:{owner:string;account:string;bridge:string;worker:string}, now=Date.now(), liveAuthorization?:GoldTurboLiveAuthorization) {
 const c=account?.policy_overrides?.gold_turbo;
 if(!c||c.enabled!==true)throw Error('GOLD_TURBO_DISABLED');
 if(account.customer_id!==scope.owner||account.provider_account_identity!==scope.account||!['MT5','MT5_PERSONAL'].includes(String(account.provider).toUpperCase())||!['demo','live'].includes(account.environment)||account.account_mode!=='PERSONAL'||account.enabled===false||account.execution_enabled!==true)throw Error('TURBO_PERSONAL_ACCOUNT_REQUIRED');
 if(['EMERGENCY_STOP','STOP'].includes(account.runtime_control))throw Error('TURBO_EMERGENCY_STOP');
 if(!['START','RESUME'].includes(account.runtime_control))throw Error('TURBO_ENTRIES_PAUSED');
 if(mt5.id!==scope.account||mt5.user_id!==scope.owner||mt5.bridge_id!==scope.bridge||mt5.credential_capability!=='master'||mt5.execution_enabled!==true||mt5.operational!==true||mt5.account_type==='prop'||mt5.execution_mode==='prop_challenge'||account.environment==='live'&&(mt5.account_type==='demo'||mt5.execution_mode==='demo'))throw Error('TURBO_BRIDGE_SCOPE_REQUIRED');
 if(!binding||binding.customer_id!==scope.owner||binding.execution_account_id!==account.id||binding.state!=='ACTIVE'||binding.entitlement_id!==entitlement?.id||entitlement.customer_id!==scope.owner||entitlement.execution_account_id!==account.id||entitlement.state!=='ACTIVE'||entitlement.source==='NOT_CONFIGURED'||entitlement.revoked_at!=null)throw Error('TURBO_ACTIVE_ENTITLEMENT_REQUIRED');
 const until=Date.parse(entitlement.valid_until),from=Date.parse(entitlement.valid_from);
 if(!Number.isFinite(until)||until<=now||!Number.isFinite(from)||from>now)throw Error('TURBO_FINITE_SUBSCRIPTION_REQUIRED');
 let livePermission:null|{schema:string;consent_version?:string;execution_account_id:string;customer_id:string;policy_version:string;maximum_equity:number;maximum_risk_pct:number;expires_at_ms:number}=null;
 if(account.environment==='live'){
  const p=liveAuthorization?.permission,expires=Date.parse(p?.expires_at),authorized=Date.parse(p?.authorized_at);
  const currentConfiguration={preset:account.policy_preset,...(account.policy_overrides?.policy_configuration??{})};
  if(liveAuthorization?.environment_permitted!==true||!p||p.execution_account_id!==account.id||p.customer_id!==scope.owner||p.revoked_at!=null||!Number.isFinite(expires)||expires<=now||!Number.isFinite(authorized)||authorized>now||!account.policy_version||p.policy_version!==account.policy_version||stable(p.policy_configuration)!==stable(currentConfiguration)||typeof p.maximum_equity!=='number'||!Number.isFinite(p.maximum_equity)||p.maximum_equity<=0||typeof p.maximum_risk_pct!=='number'||!Number.isFinite(p.maximum_risk_pct)||p.maximum_risk_pct<=0||p.maximum_risk_pct>livePermissionRiskCeiling(account.account_mode,p.consent_version))throw Error('TURBO_CURRENT_LIVE_PERMISSION_REQUIRED');
  livePermission={schema:'account-live-permission/v1',consent_version:p.consent_version,execution_account_id:account.id,customer_id:scope.owner,policy_version:account.policy_version,maximum_equity:p.maximum_equity,maximum_risk_pct:p.maximum_risk_pct,expires_at_ms:expires};
 }
 if(!Array.isArray(c.strategy_ids)||!c.strategy_ids.length||new Set(c.strategy_ids).size!==c.strategy_ids.length||c.strategy_ids.some((id:string)=>!(TURBO_IDS as readonly string[]).includes(id)))throw Error('TURBO_STRATEGY_SELECTION_REQUIRED');
 const bounded=(key:string,fallback:number,min:number,max:number)=>{const v=c[key]??fallback;if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)throw Error(`TURBO_INVALID_${key}`);return v;};
 const finiteCost=(key:string)=>{const v=c[key];if(typeof v!=='number'||!Number.isFinite(v)||v<0)throw Error('TURBO_EXPLICIT_COSTS_REQUIRED');return v;};
 if(c.selection_mode!==undefined&&(!['SINGLE','CUSTOM','ADAPTIVE'].includes(c.selection_mode)||(c.selection_mode==='SINGLE'&&c.strategy_ids.length!==1)))throw Error('TURBO_SELECTION_MODE_INVALID');
 if(c.expiry_policy!==undefined&&c.expiry_policy!=='CLOSE')throw Error('TURBO_EXPIRY_POLICY_UNSUPPORTED');
 if(c.profit_exit_mode!==undefined&&!['EQUITY_TARGET','STRATEGY_EXITS'].includes(c.profit_exit_mode))throw Error('TURBO_PROFIT_EXIT_MODE_INVALID');
 if(c.momentum_entry_variant!==undefined&&!['BASELINE_RETEST','SESSION_BREAKOUT'].includes(c.momentum_entry_variant))throw Error('TURBO_MOMENTUM_VARIANT_INVALID');
 const style=c.execution_style??'ORIGINAL',rapid=style==='RAPID_BASKET',children=c.rapid_children??5,lots=c.rapid_child_lots??.01;
 if(!['ORIGINAL','RAPID_BASKET'].includes(style)||!Number.isInteger(children)||children<1||children>5||typeof lots!=='number'||!Number.isFinite(lots)||lots<.01||lots>.1||rapid&&(c.strategy_ids.length!==1||c.strategy_ids[0]!==TURBO_IDS[4]))throw Error('TURBO_RAPID_CONFIG');
 return {schema:'gold-turbo-lease/v1',owner_id:scope.owner,account_id:scope.account,execution_account_id:account.id,bridge_id:scope.bridge,worker_id:scope.worker,environment:account.environment,account_mode:'PERSONAL',server:mt5.server,
 issued_at_ms:now,expires_at_ms:Math.min(now+30000,until,livePermission?.expires_at_ms??Infinity),subscription_until_ms:until,live_permission:livePermission,strategy_ids:[...c.strategy_ids],selection_mode:c.selection_mode??'CUSTOM',profit_exit_mode:c.profit_exit_mode??'EQUITY_TARGET',momentum_entry_variant:c.momentum_entry_variant??'BASELINE_RETEST',
 execution_style:style,rapid_children:children,rapid_child_lots:lots,
 risk_pct:Math.min(bounded('risk_pct',.25,.01,rapid?2:.5),livePermission?.maximum_risk_pct??Infinity),daily_loss_pct:bounded('daily_loss_pct',1.5,1,rapid?4:2),total_loss_pct:bounded('total_loss_pct',8,1,rapid?20:10),
 max_open_risk_pct:Math.min(bounded('max_open_risk_pct',1,.01,rapid?4:2),livePermission?.maximum_risk_pct??Infinity),max_margin_pct:bounded('max_margin_pct',20,1,30),
 session_profit_lock_pct:bounded('session_profit_lock_pct',3,.1,20),session_trailing_pct:bounded('session_trailing_pct',1,.1,5),
 basket_target_pct:bounded('basket_target_pct',.2,.05,1),commission_quote_per_lot_per_side:finiteCost('commission_quote_per_lot_per_side'),slippage_quote_per_side:finiteCost('slippage_quote_per_side'),expiry_policy:'CLOSE',hedge_enabled:false};
}
export async function loadGoldTurboLease(db:any,mt5:any,scope:{owner:string;account:string;bridge:string;worker:string},now=Date.now()) {
 const a=await db.from('connected_execution_accounts').select('*').eq('customer_id',scope.owner).eq('provider_account_identity',scope.account).in('provider',['MT5','MT5_PERSONAL']).maybeSingle();
 if(a.error)throw Error('TURBO_CONTROL_UNAVAILABLE');
 if(!a.data)throw Error('TURBO_CONNECTED_ACCOUNT_REQUIRED');
 const b=await db.from('execution_entitlement_bindings').select('*').eq('customer_id',scope.owner).eq('execution_account_id',a.data.id).eq('state','ACTIVE').maybeSingle();
 if(b.error)throw Error('TURBO_CONTROL_UNAVAILABLE');
 if(!b.data)throw Error('TURBO_ENTITLEMENT_BINDING_REQUIRED');
 const e=await db.from('phase_h_entitlements').select('*').eq('id',b.data.entitlement_id).eq('customer_id',scope.owner).eq('execution_account_id',a.data.id).maybeSingle();
 if(e.error)throw Error('TURBO_CONTROL_UNAVAILABLE');
 let liveAuthorization:GoldTurboLiveAuthorization|undefined;
 if(a.data.environment==='live'){
  const [permission,permitted]=await Promise.all([
   db.from('account_live_permissions').select('*').eq('execution_account_id',a.data.id).eq('customer_id',scope.owner).maybeSingle(),
   db.rpc('execution_environment_permitted',{p_account:a.data.id})]);
  if(permission.error||permitted.error)throw Error('TURBO_CONTROL_UNAVAILABLE');
  liveAuthorization={permission:permission.data,environment_permitted:permitted.data===true};
 }
 const lease=buildGoldTurboLease(a.data,mt5,b.data,e.data,scope,now,liveAuthorization);
 if(a.data.environment==='demo'){
  const receipt=await db.rpc('register_gold_turbo_demo_authorization',{p_account:a.data.id,p_mt5_account:scope.account,p_bridge:scope.bridge,p_worker:scope.worker,p_configuration:a.data.policy_overrides.gold_turbo,p_lease:lease});
  if(receipt.error||typeof receipt.data!=='string')throw Error('TURBO_DEMO_AUTHORIZATION_NOT_PERSISTED');
  return {...lease,certification_authorization_id:receipt.data};
 }
 return lease;
}

