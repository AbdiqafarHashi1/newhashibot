import type {AiConsumerCatalog} from '../ai-consumer-profiles.ts';
/** Shared reference signal lifecycle, never an exchange order or subscriber account. */
import { externalSpotRules, originalSpotROI, publishedSpotDecisions } from './published-spot-rules.ts';
import { goldStochasticSource, yenLondonSource, archivedGoldSource, type ArchivedGoldRule, type FxSourceSetup } from './published-fx-rules.ts';
import { nativeSignalCatalog,nativeSpec,nativeKey,NATIVE_VERSION } from './native-catalog.ts';
import { WIDTH,type Bar,type Direction,type Channel } from './types.ts';
import { vipCandidate,type CandidateGate } from './unified-arbitration.ts';
import { signalProfileTermsFit } from '../signal-consumer-profile.ts';

import {escapeSubscriberHtml as html,compactSubscriberText,subscriberPrice,subscriberSymbol,subscriberDisplayTime as displayTime,subscriberSourceLabel} from '../subscriber-copy.ts';

const FIVE=WIDTH['5m'], fee=.001;
export const NATIVE_GAP_GRACE_MS=60*60_000;
export type NativeSeries={symbol:string;venue:'SPOT'|'FX_BID';frame:'5m'|'15m'|'1h'|'4h';bars:readonly Bar[];nextOpen?:number};
export type NativePosition={id:string;strategy:string;symbol:string;direction:Direction;channel:Channel;entry:number;initialStop:number;
  stop:number;target:number|null;deadline:number|null;openedAt:number;lastAt:number;peak:number;version:string;gapSince?:number};
export type NativeWatch={id:string;strategy:string;symbol:string;direction:Direction;entry:number;stop:number;target:number;at:number;expires:number};
export type NativeState={at:number;positions:Record<string,NativePosition>;lastSignal:Record<string,number>;watches:Record<string,NativeWatch>};
export const emptyNativeState=():NativeState=>({at:0,positions:{},lastSignal:{},watches:{}});
export type NativeEvent={price_basis?:string;management:'NATIVE_REFERENCE';strategy_id:string;strategy_version:string;symbol:string;direction:Direction;
  channel:Channel;instrument:'SPOT'|'FX_BID';track:string;expected_holding:string;setup_frame:string;timestamp_utc:string;signal_status:'CONDITIONAL'|'CONFIRMED'|'CANCELLED';
  conditional_id?:string;parent_conditional_id?:string;entry_price?:number;projected_entry?:number;entry_low:number;entry_high:number;sl:number;
  tp1?:number;tp2?:number;expires_at?:string;entry_expires_at?:string;exit_by?:string;trigger_condition?:string;cancel_reason?:'EXPIRED'|'FRONT_RUN_TP1'|'CORRELATION_BLOCK';
  native_terms:{roi?:readonly (readonly [number,number])[];time_stop_minutes?:number;indicator_exit:boolean;trailing?:{positive:number;offset:number;onlyAfterOffset:boolean}}};
export type NativeResult={management:'NATIVE_REFERENCE';setupId:string;strategy:string;symbol:string;version:string;channel:Channel;direction:Direction;
  outcome:'TP1'|'STOP'|'REGIME_EXIT'|'TIME_EXIT'|'TRAIL_UPDATE'|'UNRESOLVED';closedAt:number;exitPrice?:number;netR?:number;reason?:'MISSING_REFERENCE_BARS'|'MISSING_INDICATOR_HISTORY'};
const side=(d:Direction)=>d==='LONG'?1:-1;
const key=(venue:string,symbol:string,frame:string)=>[venue,symbol,frame].join(':');
const time=(t:number)=>new Date(t).toISOString();
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);
const validBar=(b:Bar)=>[b.at,b.open,b.close,b.low,b.high,b.volume].every(Number.isFinite)&&b.low>0&&b.volume>=0&&b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close);
const isSeriesValid=(s:NativeSeries,at:number)=>s.bars.every((b,i)=>validBar(b)&&b.at<=at&&b.at%WIDTH[s.frame]===0&&(!i||b.at>s.bars[i-1].at));
const channel=(id:string):Channel=>nativeSpec(id)?.venue==='SPOT'?'vip_crypto':'vip_forex_gold';
function suffix(rows:readonly Bar[],step:number){let i=rows.length-1;while(i>0&&rows[i].at-rows[i-1].at===step)i--;return rows.slice(Math.max(i,0));}
function terms(id:string,symbol:string,direction:Direction,at:number,entry:number,stop:number,target:number|null,deadline:number|null):Omit<NativeEvent,'signal_status'>{
  const spec=nativeSpec(id)!;const risk=Math.abs(entry-stop),room=target===null?risk:Math.min(risk,Math.abs(target-entry)),w=.25*room;
  const profile=spec.source?externalSpotRules[spec.source]:undefined;
  return {management:'NATIVE_REFERENCE',strategy_id:id,strategy_version:NATIVE_VERSION,symbol,direction,channel:channel(id),
    instrument:spec.venue,track:spec.track,expected_holding:spec.hold,setup_frame:spec.frame,timestamp_utc:time(at),
    entry_low:entry-w,entry_high:entry+w,sl:stop,...(target!==null?{tp1:target,tp2:target}:{}),
    ...(deadline!==null?{exit_by:time(deadline)}:{}),native_terms:{indicator_exit:!!profile,
      ...(profile?{roi:profile.roi}:{}),...(profile&&'trailing' in profile?{trailing:profile.trailing}:{}),
      ...(deadline!==null?{time_stop_minutes:(deadline-at)/60000}:{})}};
}
function validPlan(entry:number,stop:number,target:number|null,direction:Direction){
  const s=side(direction);return [entry,stop].every(x=>finite(x)&&x>0)&&s*(entry-stop)>0&&
    (target===null||finite(target)&&target>0&&s*(target-entry)>0);
}
/** Reconstruct a causal break/retest watch, using pivots already confirmed when the break occurred.
 * This is a closed-bar subscriber adaptation of the public breakout-tester rules,
 * not the upstream fill simulator (which clusters levels over its entire input).
 */
export function srRetestWatch(rows:readonly Bar[],symbol:string):Omit<NativeWatch,'id'|'strategy'>|undefined{
  const i=rows.length-1,b=rows[i],tol=.0008;
  if(i<100||rows.slice(-100).some((r,j,a)=>j&&r.at-a[j-1].at!==WIDTH['15m']))return;
  for(let k=i-1;k>=i-5;k--){
    const breakBar=rows[k],history=rows.slice(Math.max(0,k-100),k),pivots:Array<{price:number;direction:Direction}>=[];
    for(let j=7;j+7<history.length;j++){
      const x=history[j],window=history.slice(j-7,j+8);
      if(x.high===Math.max(...window.map(v=>v.high)))pivots.push({price:x.high,direction:'LONG'});
      if(x.low===Math.min(...window.map(v=>v.low)))pivots.push({price:x.low,direction:'SHORT'});
    }
    for(const direction of ['LONG','SHORT'] as const){
      const s=side(direction);
      const candidates=pivots.filter(p=>p.direction===direction).map(p=>{
        const cluster=pivots.filter(q=>q.direction===direction&&Math.abs(q.price-p.price)/p.price<=tol);
        return {n:cluster.length,level:cluster.reduce((n,q)=>n+q.price,0)/cluster.length};
      }).filter(p=>p.n>=2).sort((a,b)=>b.n-a.n||Math.abs(a.level-breakBar.open)-Math.abs(b.level-breakBar.open));
      for(const {level} of candidates){
        if(s*(breakBar.close-level)<=0||s*(breakBar.open-level)>level*tol)continue;
        const touches=(r:Bar)=>direction==='LONG'?r.low<=level*(1+tol):r.high>=level*(1-tol);
        if(!touches(b)||rows.slice(k+1,i).some(touches))continue;
        const entry=direction==='LONG'?breakBar.high:breakBar.low;
        const stop=direction==='LONG'?Math.min(b.low,level)*(1-tol):Math.max(b.high,level)*(1+tol);
        const target=entry+(entry-stop);
        if(!validPlan(entry,stop,target,direction)||s*(b.close-entry)>=0)continue;
        return {symbol,direction,entry,stop,target,at:b.at,expires:b.at+9*WIDTH['15m']};
      }
    }
  }
}
export type NativeInput={at:number;series:readonly NativeSeries[];allows:(id:string,symbol:string)=>boolean;
  occupied?:ReadonlySet<string>;fxCalendarClear?:(symbol:string)=>boolean;fxAdjacent?:(symbol:string,prev:number,next:number)=>boolean;
  fxCost?:(symbol:string,entry:number,exit:number,openedAt:number,closedAt:number)=>number|undefined;maxNew?:number;candidateGate?:CandidateGate;reviewConditionals?:boolean;consumerCatalog?:AiConsumerCatalog|null};
export function advanceNative(previous:NativeState,input:NativeInput){
  const {at}=input;
  if(!Number.isSafeInteger(at)||at<=0||at%FIVE)throw Error('NATIVE_CLOCK');
  const events:NativeEvent[]=[],results:NativeResult[]=[];
  if(previous.at>=at)return {state:previous,events,results,gaps:[] as string[]};
  const state=structuredClone(previous);state.at=at;
  const gaps:string[]=[],series=new Map(input.series.filter(s=>isSeriesValid(s,at)).map(s=>[key(s.venue,s.symbol,s.frame),s]));
  const get=(venue:string,symbol:string,frame:string)=>series.get(key(venue,symbol,frame));
  const occupied=new Set(input.occupied??[]);
  const complete=(p:NativePosition,last:number,next:number)=>next===last+FIVE||
    p.channel==='vip_forex_gold'&&input.fxAdjacent?.(p.symbol,last,next)===true;
  const decisions=new Map<string,Map<number,{enter:boolean;exit:boolean}>>();
  function sourceDecisions(id:string,symbol:string){
    const k=nativeKey(id,symbol),stored=decisions.get(k);if(stored)return stored;
    const spec=nativeSpec(id)!;
    const s=get(spec.venue,symbol,spec.frame);
    const d=new Map(spec.source&&s?publishedSpotDecisions(spec.source,suffix(s.bars,WIDTH[spec.frame])).map(x=>[x.at,x]):[]);
    decisions.set(k,d);return d;
  }
  function result(p:NativePosition,outcome:NativeResult['outcome'],at:number,price:number){
    const cost=p.channel==='vip_crypto'?fee*(p.entry+price):input.fxCost?.(p.symbol,p.entry,price,p.openedAt,at);
    results.push({management:'NATIVE_REFERENCE',setupId:p.id,strategy:p.strategy,symbol:p.symbol,version:p.version,
      channel:p.channel,direction:p.direction,outcome,closedAt:at,exitPrice:price,
      ...(outcome!=='TRAIL_UPDATE'&&finite(cost)?{netR:(side(p.direction)*(price-p.entry)-cost)/Math.abs(p.entry-p.initialStop)}:{})});
  }
  // Old references continue to be managed after the operator pauses new entries.
  for(const [k,p] of Object.entries(state.positions)){
    const spec=nativeSpec(p.strategy);
    if(!spec){gaps.push(k+':UNKNOWN_STRATEGY');continue;}
    const history=get(spec.venue,p.symbol,'5m')?.bars??[];
    const rows=history.filter(b=>b.at>p.lastAt);
    let gap:NativeResult['reason'];
    if(!rows.length&&p.lastAt<at){gaps.push(k+':MISSING_REFERENCE_BARS');continue;}
    const profile=spec.source?externalSpotRules[spec.source]:undefined;
    const d=profile?sourceDecisions(p.strategy,p.symbol):undefined;
    const s=side(p.direction);
    let latestTrail:number|undefined;
    for(let i=0;i<rows.length;i++){
      const b=rows[i],start=b.at-FIVE;
      if(!complete(p,p.lastAt,b.at)){gap='MISSING_REFERENCE_BARS';break;}
      // On an indicator boundary, next-open exit precedes later intrabar moves.
      if(profile&&start%WIDTH[spec.frame]===0&&start>p.openedAt){
        const decision=d?.get(start);
        if(!decision){gap='MISSING_INDICATOR_HISTORY';break;}
        if(decision.exit){result(p,'REGIME_EXIT',b.at,b.open);delete state.positions[k];break;}
      }
      if(p.deadline!==null&&start>=p.deadline){result(p,'TIME_EXIT',b.at,b.open);delete state.positions[k];break;}
      if(s*((s===1?b.low:b.high)-p.stop)<=0){
        const px=s===1?Math.min(b.open,p.stop):Math.max(b.open,p.stop);
        result(p,'STOP',b.at,px);delete state.positions[k];break;
      }
      // ROI changes with elapsed time, including the reference fee on both legs.
      const roi=spec.source?originalSpotROI(spec.source,Math.max(0,(start-p.openedAt)/60000)):null;
      const target=roi===null?p.target:p.entry*(1+fee)*(1+roi)/(1-fee);
      if(target!==null&&s*((s===1?b.high:b.low)-target)>=0){
        result(p,'TP1',b.at,target);delete state.positions[k];break;
      }
      if(p.deadline!==null&&b.at>=p.deadline){result(p,'TIME_EXIT',b.at,b.close);delete state.positions[k];break;}
      if(profile&&'trailing' in profile){
        p.peak=Math.max(p.peak,b.high);
        const distance=p.peak/p.entry-1>=profile.trailing.offset?profile.trailing.positive:profile.stopFraction;
        const raised=p.peak*(1-distance);
        if(raised>p.stop){p.stop=raised;latestTrail=b.at;}
      }
      p.lastAt=b.at;
      delete p.gapSince;
    }
    if(state.positions[k]&&gap){
      gaps.push(k+':'+gap);
      // Start the recovery timer only on a fresh observation, not a closed market or stale feed.
      // Retire a reference only after the bounded recovery window. Never infer a stop or target.
      if(history.at(-1)?.at===at){
        p.gapSince??=at;
        if(at-p.gapSince>=NATIVE_GAP_GRACE_MS){
          results.push({management:'NATIVE_REFERENCE',setupId:p.id,strategy:p.strategy,symbol:p.symbol,version:p.version,
            channel:p.channel,direction:p.direction,outcome:'UNRESOLVED',closedAt:at,reason:gap});
          delete state.positions[k];
        }
      }
    }
    if(state.positions[k]){
      occupied.add(p.symbol);
      if(latestTrail!==undefined)result(p,'TRAIL_UPDATE',latestTrail,p.stop);
    }
  }
  // Missing/stale bars must not silently release an existing live reference.
  for(const p of Object.values(state.positions))occupied.add(p.symbol);
  let added=0;const limit=input.maxNew??4;
  function confirm(id:string,symbol:string,direction:Direction,entry:number,stop:number,target:number|null,deadline:number|null,reason:string,watch?:NativeWatch){
    if(added>=limit||occupied.has(symbol)||!input.allows(id,symbol)||!validPlan(entry,stop,target,direction))return false;
    const spec=nativeSpec(id)!;const k=nativeKey(id,symbol);
    if(state.positions[k]||state.lastSignal[k]===at)return false;
    const setupId=watch?.id??['vip-v1',id,symbol,direction,at].join(':');
    if(input.candidateGate&&!input.candidateGate(vipCandidate(setupId,symbol,channel(id),direction,'native',entry,stop,target,get(spec.venue,symbol,spec.frame)?.bars??[],
      {strategyId:id,frame:spec.frame,source:spec.venue==='SPOT'?'BINANCE_SPOT_KLINES':'SIGNAL_FOREX_READER',
       regime:'Native rule; no separate regime classification',entryExpiresAt:at+FIVE,management:spec.hold,
       maximumHoldingSeconds:deadline===null?null:(deadline-at)/1000},input.consumerCatalog)))return false;
    const p:NativePosition={id:setupId,strategy:id,symbol,channel:channel(id),direction,entry,initialStop:stop,stop,target,deadline,
      openedAt:at,lastAt:at,peak:entry,version:NATIVE_VERSION};
    const t=terms(id,symbol,direction,at,entry,stop,target,deadline);
    // A direct close confirmation is not sent as a stale advance watch.
    if(!watch)events.push({...t,signal_status:'CONDITIONAL',conditional_id:setupId,projected_entry:entry,trigger_condition:reason,expires_at:time(at+FIVE)});
    events.push({...t,signal_status:'CONFIRMED',parent_conditional_id:setupId,entry_price:entry,entry_expires_at:time(at+FIVE)});
    state.positions[k]=p;state.lastSignal[k]=at;occupied.add(symbol);added++;return true;
  }
  for(const [k,w] of Object.entries(state.watches)){
    const spec=nativeSpec(w.strategy)!,b=get(spec.venue,w.symbol,'5m')?.bars.at(-1),s=side(w.direction);
    const expired=at>=w.expires||!input.allows(w.strategy,w.symbol)||occupied.has(w.symbol);
    const passed=!!b&&b.at===at&&(s*((s===1?b.low:b.high)-w.stop)<=0||s*((s===1?b.high:b.low)-w.target)>=0);
    if(expired||passed){
      events.push({...terms(w.strategy,w.symbol,w.direction,at,w.entry,w.stop,w.target,null),signal_status:'CANCELLED',
        parent_conditional_id:w.id,cancel_reason:expired?'EXPIRED':'FRONT_RUN_TP1'});delete state.watches[k];continue;
    }
    const risk=Math.abs(w.entry-w.stop);
    if(b?.at===at&&s*(b.close-w.entry)>=0&&Math.abs(b.close-w.entry)<=.25*risk&&input.fxCalendarClear?.(w.symbol)===true){
      if(confirm(w.strategy,w.symbol,w.direction,b.close,w.stop,w.target,null,'Breakout retest confirmed inside the entry zone',w))delete state.watches[k];
    }
  }
  for(const [id,spec] of Object.entries(nativeSignalCatalog)){
    if(at%WIDTH[spec.frame])continue;
    for(const symbol of spec.symbols){
      if(!input.allows(id,symbol)||occupied.has(symbol)||state.watches[nativeKey(id,symbol)]||added>=limit)continue;
      if(spec.venue==='FX_BID'&&input.fxCalendarClear?.(symbol)!==true)continue;
      const source=get(spec.venue,symbol,spec.frame);
      if(source?.bars.at(-1)?.at!==at)continue;
      const rows=suffix(source.bars,WIDTH[spec.frame]);
      if(rows.length<spec.warmup)continue;
      if(spec.source){
        const d=sourceDecisions(id,symbol).get(at);
        if(!d?.enter||!finite(source.nextOpen)||source.nextOpen<=0)continue;
        confirm(id,symbol,'LONG',source.nextOpen,source.nextOpen*(1-externalSpotRules[spec.source].stopFraction),null,null,'Published Spot rule confirmed');
      }else if(id==='FX-EXT-SR-RETEST'){
        const w=srRetestWatch(rows,symbol);if(!w)continue;
        const watch={...w,id:['vip-v1',id,symbol,w.direction,at].join(':'),strategy:id};
        const profileFits=signalProfileTermsFit(channel(id),{strategyId:id,frame:spec.frame,management:spec.hold,maximumHoldingSeconds:null},input.consumerCatalog);
        if(input.candidateGate&&(input.reviewConditionals||!profileFits)&&!input.candidateGate(vipCandidate(watch.id,symbol,channel(id),w.direction,'native',w.entry,w.stop,w.target,rows,
          {strategyId:id,frame:spec.frame,source:'SIGNAL_FOREX_READER',regime:'Native conditional breakout retest',entryExpiresAt:w.expires,management:spec.hold,maximumHoldingSeconds:null},input.consumerCatalog)))continue;
        if(input.candidateGate&&!profileFits)continue;
        state.watches[nativeKey(id,symbol)]=watch;
        events.push({...terms(id,symbol,w.direction,at,w.entry,w.stop,w.target,null),signal_status:'CONDITIONAL',
          conditional_id:watch.id,projected_entry:w.entry,expires_at:time(w.expires),trigger_condition:'Wait for price to reclaim the breakout level inside the entry zone.'});
      }else{
        const last=state.lastSignal[nativeKey(id,symbol)];
        const p:FxSourceSetup|undefined=id.startsWith('FX-EXT-GOLD-')
          ? archivedGoldSource(id as ArchivedGoldRule,symbol,rows,last,get('FX_BID',symbol,'1h')?.bars)
          : id==='FX-EXT-STOCH'?goldStochasticSource(symbol,rows,last)
          : yenLondonSource(symbol,rows,last,id==='FX-EXT-LONDON-M5'?'M5_WIDE':'M15');
        if(p)confirm(id,symbol,p.direction,p.entry,p.stop,p.target,p.timeStopMinutes===null?null:at+p.timeStopMinutes*60000,p.rule);
      }
    }
  }
  // Retain daily latches for an ample bounded period without unbounded state growth.
  for(const [k,t] of Object.entries(state.lastSignal))if(t<at-3*86400000&&!state.positions[k])delete state.lastSignal[k];
  return {state,events,results,gaps};
}
export function renderNativeSignal(e:NativeEvent){
  const spec=nativeSpec(e.strategy_id);
  if(!spec||!spec.symbols.includes(e.symbol)||e.instrument!==spec.venue||e.strategy_version!==NATIVE_VERSION||e.channel!==channel(e.strategy_id))throw Error('NATIVE_SIGNAL_SCOPE');
  const symbol=html(subscriberSymbol(e.symbol));
  const price=(value:number)=>`<b>${subscriberPrice(value)}</b>`;
  if(e.signal_status==='CANCELLED')return [`<b>${e.cancel_reason==='EXPIRED'?'⌛ WATCH EXPIRED':'🚫 WATCH CANCELLED'} · ${symbol}</b>`,'','No entry activated.',`🕒 ${displayTime(e.timestamp_utc)}`].join('\n');
  const reference=e.entry_price??e.projected_entry;
  if(!finite(reference)||!validPlan(reference,e.sl,e.tp1??null,e.direction)||!(e.entry_low<=reference&&reference<=e.entry_high))throw Error('NATIVE_SIGNAL_TERMS');
  const basis=html(subscriberSourceLabel(e.price_basis,spec.venue==='SPOT'?'Binance Spot reference':'Forex broker BID reference'));
  const finish=(rows:string[])=>[...rows,'',`<i>${basis} · ${displayTime(e.timestamp_utc)}</i>`].join('\n').replace(/\n{3,}/g,'\n\n');
  if(e.signal_status==='CONDITIONAL')return finish([`<b>👀 ${symbol} — WATCH</b>`,'','⏳ WAIT · no entry',html(compactSubscriberText(e.trigger_condition??'Confirmation pending.',25,230)),`Cancel level: ${price(e.sl)}`,'',e.expires_at?'Watch expires '+displayTime(e.expires_at,true):'']);
  const plan=[`<b>${e.direction==='LONG'?'🟢':'🔴'} ${symbol} — ${e.direction==='LONG'?'BUY':'SELL'}</b>`,`✅ CONFIRMED · ${html(e.track)} · ${html(e.setup_frame)}`,'',
    `📍 Entry: ${price(e.entry_low)}${e.entry_low!==e.entry_high?'–'+price(e.entry_high):''}`,`🛑 SL: ${price(e.sl)}`,
    e.tp1!==undefined?`🎯 Target: ${price(e.tp1)}`:'No fixed target · follow strategy exit updates.','',
    e.entry_expires_at?'⏳ Entry until '+displayTime(e.entry_expires_at,true):'',
    e.exit_by?'⏱ Exit by '+displayTime(e.exit_by,true):e.expected_holding?'⏱ Hold: '+html(compactSubscriberText(e.expected_holding,10,85)):''];
  if(spec.source){
    const p=externalSpotRules[spec.source];
    plan.push('Exit schedule (time / price change): '+p.roi.map(([m,r])=>m+'m / '+(r*100).toFixed(1)+'%').join(' · '));
    if('trailing' in p)plan.push('Trailing protection follows the strategy schedule.');
  }
  plan.push('Skip if the zone is missed or SL/target already traded.');
  return finish(plan);
}
