import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {houseMoneyRisk} from '../../../supabase/functions/_shared/house-money-risk.ts';
import {PERSONAL_RISK_PROFILES,concurrentCryptoRiskMultiplier} from '../../../supabase/functions/_shared/personal-growth-policy.ts';
import {VIP_CONFIG_IDS,assertVipStrategy} from '../../../supabase/functions/_shared/vip-signal-policy.ts';
import {renderCanonicalVipSignal} from '../../../supabase/functions/_shared/telegram-product.ts';
import {createPaperTrade,evaluatePaperTrade} from '../../../supabase/functions/_shared/paper-trade-lifecycle.ts';
import {applyScannerSelectionPolicy} from '../../../supabase/functions/_shared/scanner-selection-policy.ts';
import {gunzipSync} from 'node:zlib';
const out='docs/research/mission1-commercial-d-20261203',now='2025-06-05T12:00:00Z';
const states=JSON.parse(readFileSync('.tmp/commercial-d-policy-states.json','utf8'));
for(const f of states){const r=houseMoneyRisk('PERSONAL',{customerId:'research',accountId:'research',observedAt:now,monthlyPnlPct:f.monthly,dailyPnlPct:f.daily,peakDrawdownPct:f.dd,totalDrawdownPct:0,consecutiveLosses:f.losses,phase:1},now,false,f.weekend?.75:1,f.profile);if(Math.abs(r.applied_risk_pct-f.result)>1e-10)throw Error('POLICY_FORMULA_MISMATCH');}
if(concurrentCryptoRiskMultiplier('BTCUSDT',[{symbol:'ETHUSDT'}])!==.5)throw Error('CORRELATION_MULTIPLIER');
const base={signal_id:'characterization',strategy_id:'crypto.launch-trend-pullback-48-1.5-5',strategy_version:'1',market:'crypto' as const,provider:'RESEARCH',symbol:'ETHUSDT',timeframe:'15m',side:'buy' as const,entry_low:100,entry_high:100,stop_loss:99,tp1:101.5,tp2:103,risk_reward:3,expires_at:'2025-06-06T00:00:00Z'};
const candle=(t:string,o:number,h:number,l:number,c:number)=>({open_time:t,open:o,high:h,low:l,close:c,closed:true});
let t=createPaperTrade(base);t=evaluatePaperTrade(t,[candle('2025-06-05T00:00:00Z',100,100.5,99.5,100.2)],'2025-06-05T00:15:00Z').trade;
t=evaluatePaperTrade(t,[candle('2025-06-05T00:15:00Z',100.2,101.6,100.1,101.5)],'2025-06-05T00:30:00Z').trade;
const be=evaluatePaperTrade(t,[candle('2025-06-05T00:30:00Z',101.5,101.6,99.9,100)],'2025-06-05T00:45:00Z').trade;
const payload:any={actual_house_money_state_checks:states.length,production_profiles:PERSONAL_RISK_PROFILES,concurrent_crypto_multiplier:.5,vip_config_ids:VIP_CONFIG_IDS,characterization:{paper_tp1_then_be_realized_r:be.realized_r,paper_tp1_then_be_reason:be.closure_reason,note:'Actual paper module records no TP1 partial cash; BE final realized_r0 is not50% partial1.5R payout. No production accounting change in this worker.'},source_hashes:Object.fromEntries(['house-money-risk.ts','personal-growth-policy.ts','paper-trade-lifecycle.ts','telegram-product.ts','vip-signal-policy.ts','signal-publication-guard.ts'].map(p=>[p,createHash('sha256').update(readFileSync('supabase/functions/_shared/'+p)).digest('hex')]))};
// Actual module replay with source geometry. Conditional allowlist+duplicate eligibility only; release/SQL unverified.
const cases:any[]=[];
for(const scope of ['HISTORY','NOVEMBER']){
 const data=JSON.parse(readFileSync(scope==='HISTORY'?'.tmp/qualification-b-input.json':'.tmp/personal-crypto-input.json','utf8'));
 const sources=scope==='HISTORY'?JSON.parse(gunzipSync(readFileSync('docs/research/mission1-qualification-b-20261202/signals.json.gz')).toString()).signals:[...JSON.parse(gunzipSync(readFileSync('docs/research/personal-edge-20261127/fresh-crypto-signals.json.gz')).toString()).signals,...JSON.parse(gunzipSync(readFileSync('docs/research/mission1-20261202/crypto-candidate-signals.json.gz')).toString()).signals];
 const ids=[...new Set<string>(sources.map((s:any)=>s.strategy_id))].filter(id=>VIP_CONFIG_IDS.includes(id)||id==='crypto.m1-swing-continuation-4h-v1');
 for(const id of ids){
  let allow=true;try{assertVipStrategy(id);}catch{allow=false;}
  const selected=sources.filter((s:any)=>s.strategy_id===id).sort((a:any,b:any)=>a.at-b.at||a.symbol.localeCompare(b.symbol));const active=new Map<string,any>(),blocked:any={},trades:any[]=[];
  for(const s of selected){
   for(const [symbol,p] of active){
    const ps=data.prices[symbol];const width=ps.timeframe==='5m'?300000:900000;
    const bars=ps.rows.filter((b:any)=>b.t>=Date.parse(p.trade.opened_at??p.created)&&b.t+width<=s.at).map((b:any)=>({open_time:new Date(b.t).toISOString(),open:b.o,high:b.h,low:b.l,close:b.c}));
    p.trade=evaluatePaperTrade(p.trade,bars,new Date(s.at).toISOString()).trade;
    if(p.trade.status==='CLOSED'){trades.push(p.trade);active.delete(symbol);}
   }
   if(!allow){blocked.VIP_STRATEGY_NOT_ADMITTED=(blocked.VIP_STRATEGY_NOT_ADMITTED??0)+1;continue;}
   const gate=applyScannerSelectionPolicy(new Date(s.at).toISOString(),{activeSignalId:active.get(s.symbol)?.trade.signal_id,activeCount:active.size},{preventDuplicateSymbolSignals:true,cooldownMs:0});
   if(!gate.allowed){blocked[gate.reason!]=(blocked[gate.reason!]??0)+1;continue;}
   const ref=String(s.at)+':'+s.symbol+':'+id;
   const rendered=renderCanonicalVipSignal({signal_id:ref,market:'crypto',symbol:s.symbol,direction:s.side===1?'buy':'sell',occurred_at:new Date(s.at).toISOString(),entry_low:s.reference,entry_high:s.reference,stop_loss:s.stop,targets:[s.tp1,s.target],strategy:id});
   if(!rendered.includes('HASHIBOT VIP'))throw Error('RENDER_FAILURE');
   const trade=createPaperTrade({signal_id:ref,strategy_id:id,strategy_version:'retained',market:'crypto',provider:'RESEARCH',symbol:s.symbol,timeframe:data.prices[s.symbol].timeframe,side:s.side===1?'buy':'sell',entry_low:s.reference,entry_high:s.reference,stop_loss:s.stop,tp1:s.tp1,tp2:s.target,risk_reward:Math.abs((s.target-s.reference)/(s.reference-s.stop)),expires_at:new Date(s.at+s.maximum_hold_ms).toISOString()});
   active.set(s.symbol,{created:new Date(s.at).toISOString(),trade});
  }
  for(const [symbol,p] of active){const ps=data.prices[symbol],w=ps.timeframe==='5m'?300000:900000;const bars=ps.rows.filter((b:any)=>b.t>=Date.parse(p.trade.opened_at??p.created)&&b.t+w<=data.end).map((b:any)=>({open_time:new Date(b.t).toISOString(),open:b.o,high:b.h,low:b.l,close:b.c}));trades.push(evaluatePaperTrade(p.trade,bars,new Date(data.end).toISOString()).trade);}
  cases.push({scope,id,allowlisted:allow,raw_proposals:selected.length,blocked,conditionally_selected:trades.length,actual_publishable_count:null,actual_publication_reason:'Measured release/SQL admission/destination/transport not verified. These reconstructed paper inputs cannot authorize publication.',trades});
 }
}
payload.cases=cases;writeFileSync(out+'/policy-and-paper.json',JSON.stringify(payload,null,2)+'\n');console.log(JSON.stringify({policy_states:states.length,cases:cases.map(({trades,...c}:any)=>({...c,closed:trades.filter((t:any)=>t.status==='CLOSED').length}))}));
