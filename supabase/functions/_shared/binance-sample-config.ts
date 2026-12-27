import {binanceInstrumentRule} from './automatic-symbol-rules.ts';
/** The caller already resolved the exact registered testnet instance. A
 * newly provisioned symbol can have a real leverage of "0" until configured.
 * Initialize only flat, unconfigured symbols. Never report the requested
 * value as observed leverage. The next native proof must see the change. */
type Data=Record<string,any>;
type Request=(path:string,params:Record<string,string|number>,method?:'GET'|'POST')=>Promise<unknown>;
const zero=(value:unknown)=>value===0||typeof value==='string'&&/^0(?:\.0+)?$/.test(value);
function flat(rows:unknown,symbol:string){
 if(!Array.isArray(rows))return null;
 const matches=rows.filter(r=>r?.symbol===symbol);
 const r=matches[0];
 return matches.length===1&&r.positionSide==='BOTH'&&zero(r.positionAmt)&&['isolated','cross'].includes(r.marginType)?r:null;
}
export async function initializeBinanceSampleSymbols(db:any,accountId:string,proof:Data,request:Request,now=Date.now(),publicRead:typeof fetch=fetch){
 const state=proof.account_state;
 if(!accountId||proof.provider!=='binance'||proof.environment!=='testnet'||!proof.customer_id||
    proof.monitor_status!=='healthy'||state?.flat_verified!==true||state.native_reads?.orders!==true||
    state.native_reads?.positions!==true||state.multi_assets_margin!==false||state.provider_account_currency!=='USDT'||
    !zero(state.account_initial_margin)||!Number.isFinite(Date.parse(proof.observed_at))||
    now<Date.parse(proof.observed_at)||now-Date.parse(proof.observed_at)>15000)return;
 const rows=state.provider_position_risk;
 if(!Array.isArray(rows)||!rows.some(r=>zero(r?.leverage)))return;
 const roster=await db.from('ai_opportunity_roster').select('source_symbol').eq('market','crypto').eq('enabled',true).order('position').limit(14);
 if(roster.error||!Array.isArray(roster.data))throw Error('BINANCE_SAMPLE_ROSTER_UNAVAILABLE');
 const targets=new Set<string>();
 for(const {source_symbol:s} of roster.data){
  if(s!=='XAUUSDT'&&typeof s==='string'&&/^[A-Z0-9]{2,20}USDT$/.test(s)&&zero(flat(rows,s)?.leverage))targets.add(s);
  if(targets.size>=2)break;
 }
 // A zero in positionRisk is not a usable contract. The native gold
 // perpetual is listed separately from the crypto roster. Never enroll an
 // alias or adjust a symbol that already has a real configuration.
 const gold='XAUUSDT';
 if(targets.size<2&&zero(flat(rows,gold)?.leverage)){
  const enabled=await db.from('ai_opportunity_roster').select('source_symbol')
   .eq('market','forex').eq('enabled',true).eq('symbol',gold).eq('source_symbol',gold).maybeSingle();
  if(!enabled.error&&enabled.data?.source_symbol===gold)targets.add(gold);
 }
 for(const symbol of targets){
  if(symbol===gold){
   const res=await publicRead('https://demo-fapi.binance.com/fapi/v1/exchangeInfo',
    {method:'GET',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(2500)});
   if(!res.ok)continue;
   binanceInstrumentRule((await res.json()).symbols,gold,Date.now(),'testnet',true);
  }
  const read=async()=>flat(await request('/fapi/v2/positionRisk',{symbol},'GET'),symbol);
  const before=await read();
  if(!before||!zero(before.leverage))continue;
  const grant=await db.rpc('admin_ai_demo_signal_mirror_status',{p_actor:proof.customer_id,p_account:accountId});
  const g=grant.data;
  if(grant.error||g?.eligible!==true||g.configured!==true||g.enabled!==true||g.entriesRunning!==true||g.mode!=='SAMPLE_ALL_PUBLISHED')return;
  if(Date.now()-Date.parse(proof.observed_at)>15000)return;
  const leverage=symbol===gold?5:1;
  try{await request('/fapi/v1/leverage',{symbol,leverage},'POST');}catch{/* Read back even after an ambiguous response. */}
  const after=await read();
  if(!after||Number(after.leverage)!==leverage||after.marginType!==before.marginType)throw Error('BINANCE_SAMPLE_INITIAL_LEVERAGE_UNVERIFIED');
 }
}
