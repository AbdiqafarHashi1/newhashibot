import {inFocus,instrumentName,entryHold,shortlisted} from '../../supabase/functions/_shared/vip-focus.ts';
import {scannerObservation} from '../../supabase/functions/_shared/scanner-observation.ts';
import {discoverStrategyCandidates,admitStrategyCandidate} from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import {forexWeekendEntryAllowed} from '../../supabase/functions/_shared/forex-weekend-policy.ts';
import {requested} from './fx-watch.ts';

// This is a local normalized format for a permitted broker export. It makes
// no assertion that the Bybit application exposes a programmatic export.
export interface Snapshot{
 venue:'BYBIT_TRADFI_CFD_DEMO';asOf:number;basis:'BID';sourceRef:string;
 products:{label:string;kind:'FOREX'|'METAL';open:boolean;tick:number;
   quote:{label:string;observedAt:number;bid:number;ask:number};
   history:{label:string;frame:'15m';bars:{at:number;open:number;high:number;low:number;close:number;volume:number}[]};
   costs:{roundTripFeeBps:number;slippageBps:number;fundingBps:number;costEvidenceId:string}}[];
}
export function reviewCfdFile(x:Snapshot){
 if(x.venue!=='BYBIT_TRADFI_CFD_DEMO'||x.basis!=='BID'||!Number.isSafeInteger(x.asOf)||x.asOf<=0||
     !x.sourceRef?.trim()||!Array.isArray(x.products)||new Set(x.products.map(p=>p.label)).size!==x.products.length)
   throw Error('IDENTIFIED_CFD_SNAPSHOT_REQUIRED');
 const now=x.asOf,step=900000,closed=Math.floor(now/step)*step;
 const results=x.products.filter(p=>inFocus(instrumentName(p.label))).map(p=>{
  const label=p.label,h=p.history,q=p.quote;
  const hold=(reason:string)=>({label,reason,candidates:[]});
  if(p.kind!==(label.startsWith('XA')?'METAL':'FOREX')||!(/^[A-Z]{6}\.s$/.test(label))||h?.label!==label||q?.label!==label||
     h.frame!=='15m'||!Array.isArray(h.bars)||p.tick<=0||!Number.isFinite(p.tick))return hold('CFD_PRODUCT_REQUIRED');
  if(p.open!==true||!forexWeekendEntryAllowed('forex',now,p.kind==='METAL'?'XAUUSD':label))return hold('CLOSED');
  if(!Number.isSafeInteger(q.observedAt)||q.observedAt<closed||q.observedAt>now||now-q.observedAt>=15000||
    !Number.isFinite(q.bid)||!Number.isFinite(q.ask)||q.ask<q.bid||q.bid<=0||now-closed>=300000)return hold('STALE_OR_BAD_QUOTE');
  if(!p.costs||typeof p.costs.costEvidenceId!=='string'||!p.costs.costEvidenceId.trim()||
   ![p.costs.roundTripFeeBps,p.costs.slippageBps,p.costs.fundingBps].every(v=>Number.isFinite(v)&&v>=0&&v<=1000))
   return hold('EXPLICIT_COSTS_REQUIRED');
  if(h.bars.length<32||h.bars.slice(-32).some((b,i)=>b.at!==closed-(31-i)*step))return hold('BAR_GAP');
  const source={source:'SIGNAL_FOREX_READER' as const,provider:'bybit-cfd-file',priceBasis:'CFD demo BID',
    identity:'cfd-export:'+x.sourceRef,url:null};
  const chart=scannerObservation(label,'vip_forex_gold','15m',h.bars,source,[],now);
  if(!chart)return hold('UNUSABLE_CHART');
  const {candidates}=discoverStrategyCandidates(chart,{now,tracks:['INTRADAY'],rankedVip:true});
  const assessments=candidates.map(c=>{
   const a=admitStrategyCandidate(c,{...source,sourceSymbol:label,bid:q.bid,ask:q.ask,tickSize:p.tick,observedAt:q.observedAt},
    {...p.costs,spreadReserveFraction:c.side==='buy'?0:1,minimumNetRewardR:1,maximumSpreadBps:10,maximumAdverseAtr:.5,quoteMaxAgeMs:15000},now);
   const hold=!a.eligible?null:!shortlisted('forex',label,c.strategyId,c.timeframe)?'RESEARCH_ONLY':
      entryHold(c,chart.bars,a.entryPrice!,a.netRewardR!);
   return {method:c.strategyId,side:c.side,eligible:a.eligible&&!hold,reasons:hold?[hold]:a.reasons,netR:a.netRewardR};
  });
  return {label,reason:assessments.length?'PAPER_REVIEW':'NO_SETUP',candidates:assessments};
 });
 const missing=requested.filter(name=>!x.products.some(p=>p.label===name));
 return {mode:'UNVERIFIED_OFFLINE_RESEARCH',asOf:now,results,missing};
}
