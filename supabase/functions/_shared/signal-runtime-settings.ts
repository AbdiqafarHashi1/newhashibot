import type {SignalEnv} from './signal-service-settings.ts';
import {signalDefaultEnv} from './signal-service-settings.ts';
export type SignalLane = 'OFF'|'SHADOW'|'PUBLISH';
export type SignalSourceMode = 'AI_ONLY'|'AI_PLUS_APPROVED';
export type SignalMarket = 'crypto'|'forex';
export type SignalRuntimeSettings = {revision:number;source:'DATABASE'|'EDGE_ENVIRONMENT'|'DEFAULT_PAUSED';lane:SignalLane;source_mode:SignalSourceMode;
 markets:SignalMarket[];crypto_symbol_budget:number;explicit_budget:boolean;updated_at:string|null};
const object=(value:unknown):value is Record<string,any>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const envEnabled=(value:string|undefined)=>value===undefined||!['false','0','off','no'].includes(value.toLowerCase());
export function parseSignalRuntimeDraft(value:unknown){
 if(!object(value)||Object.keys(value).sort().join(',')!=='crypto_symbol_budget,lane,markets,source_mode'
  ||!['OFF','SHADOW','PUBLISH'].includes(value.lane)||!['AI_ONLY','AI_PLUS_APPROVED'].includes(value.source_mode)
  ||!Array.isArray(value.markets)||!value.markets.length||value.markets.length>2||new Set(value.markets).size!==value.markets.length
  ||value.markets.some((m:unknown)=>m!=='crypto'&&m!=='forex')||!Number.isInteger(value.crypto_symbol_budget)||value.crypto_symbol_budget<1||value.crypto_symbol_budget>15)
  throw Error('SIGNAL_RUNTIME_SETTINGS_INVALID');
 return {lane:value.lane as SignalLane,source_mode:value.source_mode as SignalSourceMode,markets:[...value.markets] as SignalMarket[],crypto_symbol_budget:value.crypto_symbol_budget as number};
}
export function resolveSignalRuntimeSettings(saved:unknown,env:SignalEnv=signalDefaultEnv):SignalRuntimeSettings{
 if(saved!==null){
  if(!object(saved)||!Number.isSafeInteger(saved.revision)||saved.revision<1)throw Error('SIGNAL_RUNTIME_SETTINGS_UNAVAILABLE');
  const draft=parseSignalRuntimeDraft({lane:saved.lane,source_mode:saved.source_mode,markets:saved.markets,crypto_symbol_budget:saved.crypto_symbol_budget});
  return {...draft,revision:saved.revision,source:'DATABASE',explicit_budget:true,updated_at:typeof saved.updated_at==='string'?saved.updated_at:null};
 }
 const lane=env('VIP_ARBITRATION_MODE'),valid=lane==='SHADOW'||lane==='PUBLISH',budget=Number(env('VIP_CRYPTO_SYMBOL_BUDGET'));
 const explicitBudget=Number.isInteger(budget)&&budget>=1&&budget<=15;
 return {revision:0,source:valid?'EDGE_ENVIRONMENT':'DEFAULT_PAUSED',lane:valid&&envEnabled(env('CONDITIONAL_SIGNALS_ENABLED'))?lane:'OFF',
  source_mode:valid?'AI_PLUS_APPROVED':'AI_ONLY',markets:valid?(['crypto','forex'] as SignalMarket[]).filter(m=>envEnabled(env(m==='crypto'?'SIGNAL_ENABLE_CRYPTO':'SIGNAL_ENABLE_FOREX'))):['crypto'],
  crypto_symbol_budget:explicitBudget?budget:valid?15:5,explicit_budget:explicitBudget,updated_at:null};
}
export async function loadSignalRuntimeSettings(db:any,env:SignalEnv=signalDefaultEnv):Promise<SignalRuntimeSettings>{
 const result=await db.rpc('load_hashibot_signal_runtime_settings');
 if(result.error||result.data===undefined)throw Error('SIGNAL_RUNTIME_SETTINGS_UNAVAILABLE');
 return resolveSignalRuntimeSettings(result.data,env);
}
export function signalRuntimeEnvironment(settings:SignalRuntimeSettings,fallback:SignalEnv):SignalEnv{
 return key=>key==='VIP_ARBITRATION_MODE'?settings.lane:key==='VIP_CRYPTO_SYMBOL_BUDGET'?String(settings.crypto_symbol_budget)
  :key==='CONDITIONAL_SIGNALS_ENABLED'?settings.lane==='OFF'?'FALSE':'TRUE'
  :key==='SIGNAL_ENABLE_CRYPTO'?String(settings.markets.includes('crypto')):key==='SIGNAL_ENABLE_FOREX'?String(settings.markets.includes('forex')):fallback(key);
}
/** Request parameters can narrow a saved ceiling; they never switch on a disabled market. */
export function effectiveSignalMarkets(settings:SignalRuntimeSettings,scanner:Record<string,unknown>,requested?:string|null):SignalMarket[]{
 let markets=settings.markets.filter(m=>m==='crypto'?scanner.scan_crypto_enabled!==false:scanner.scan_forex_enabled!==false&&scanner.signal_enable_forex!==false);
 if(requested==='crypto'||requested==='crypto_only')markets=markets.filter(m=>m==='crypto');
 else if(['forex','forex_only','gold'].includes(requested??''))markets=markets.filter(m=>m==='forex');
 return markets;
}
/** The acquisition ceiling applies before any screening request. It does not alter saved programme/hash authority. */
export function boundSignalCandidates<T extends {row:{market:SignalMarket}}>(rows:readonly T[],settings:Pick<SignalRuntimeSettings,'markets'|'crypto_symbol_budget'>):T[]{
 let crypto=0;return rows.filter(row=>settings.markets.includes(row.row.market)&&(row.row.market!=='crypto'||crypto++<settings.crypto_symbol_budget));
}
export function isNewSignalPublication(event:string,payload:Record<string,any>):boolean{
 return ['SIGNAL_QUALIFIED','SIGNAL_ACTIVATED'].includes(event)||event==='AI_OPPORTUNITY'&&['WATCH','ACTIVE'].includes(payload.event_type??payload.event?.type)
  ||event==='VIP_CONDITIONAL'&&['CONDITIONAL','CONFIRMED'].includes(payload.lifecycle?.signal_status)
  ||event==='VIP_FREE_SAMPLE'&&payload.kind==='PREVIEW'||event==='CONDITIONAL_SETUP'&&['WAITING','ARMED','ACTIVE'].includes(payload.state?.status);
}
export function signalPublicationHold(settings:SignalRuntimeSettings,event:string,payload:Record<string,any>,destination:string):string|null{
 if(!['free','vip','vip_crypto','vip_forex_gold'].includes(destination)||!isNewSignalPublication(event,payload))return null;
 if(settings.lane!=='PUBLISH')return 'SIGNAL_RUNTIME_NEW_PUBLICATION_PAUSED';
 if(settings.source_mode==='AI_ONLY'&&event!=='AI_OPPORTUNITY')return 'SIGNAL_RUNTIME_AI_ONLY';
 const market=payload.market??payload.market_type??(destination==='vip_crypto'?'crypto':destination==='vip_forex_gold'?'forex':String(payload.symbol??payload.lifecycle?.symbol??'').endsWith('USDT')?'crypto':'forex');
 return settings.markets.includes(market)?null:'SIGNAL_RUNTIME_MARKET_PAUSED';
}
export async function runSignalDiscoveryLane<T,H=T>(settings:SignalRuntimeSettings,run:{aiOnly:()=>Promise<T>;hybrid:(mode:'SHADOW'|'PUBLISH')=>Promise<H>}):Promise<T|H|null>{
 if(settings.lane==='OFF')return null;
 return settings.source_mode==='AI_ONLY'?run.aiOnly():run.hybrid(settings.lane);
}
