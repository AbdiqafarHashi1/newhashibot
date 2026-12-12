import {REPLACEMENT_RULES,replacementEntryDefinitions,evaluateReplacementReference} from './phase3-replacement-entries.ts';
import {customCryptoProfile} from './crypto-custom-mode-v2.ts';
import {customCryptoRule} from './crypto-custom-strategies.ts';
import {isExpandedGrowthId} from './crypto-expanded-growth.ts';
import {cryptoModeProfile} from './crypto-mode-entries.ts';
import {VIP_EXECUTION_SCALP_ID} from './crypto-vip-execution-entry.ts';
import { atr, completeWindow, day, directional, ema, high, low, mean, vwap } from './vip-engine/indicators.ts';
import { consecutiveMarketBars } from './conditional-market.ts';
import { watchWidth, type WatchTimeframe } from './conditional-contract.ts';
import type { LegacyStrategyResult, StrategyCandle, StrategyDefinition, StrategyEvaluationContext } from './professional-strategies.ts';
import type { Bar } from './vip-engine/types.ts';

type Thesis = 'BREAKOUT' | 'TREND' | 'REVERSAL';
type Entry = { stop: number; boundary: number };
type Inputs = { bars: readonly Bar[]; higher: readonly Bar[]; dollar: readonly Bar[]; now: number; atr: number };
type Rule = { id: string; label: string; market: 'crypto' | 'forex'; tf: WatchTimeframe; symbols: string[];
  hold: number; reward: number; family: Thesis; modes?: readonly string[]; entry: (c: Inputs) => Entry | undefined };

const M = 60_000, H = 60 * M;
const coreCrypto = ['BTCUSDT', 'ETHUSDT'];
const rejection = (reason: string): LegacyStrategyResult => ({ status:'rejected',direction:'none',entry_low:0,entry_high:0,
  stop_loss:0,tp1:0,tp2:0,risk_reward:0,confidence_score:0,grade:'NONE',reason,rejection_reason:reason,score_breakdown:{} });
const bullish = (bar: Bar) => bar.close > bar.open;
const last = (bars: readonly Bar[]) => bars.at(-1)!;
const trend = (bars: readonly Bar[]) => bars.length >= 51 && ema(bars, 20) > ema(bars, 50) &&
  ema(bars, 50) > ema(bars.slice(0, -1), 50) && last(bars).close > ema(bars, 20);
const buffer = (p: number, volatility: number) => p - .25 * volatility;
const hourOfDay = (t: number) => (t - day(t)) / H;

function closedRows(rows: readonly StrategyCandle[], symbol: string, tf: WatchTimeframe, now: number, perpetual = false): Bar[] {
  const width = watchWidth(tf);
  const closed = rows.filter(b => Date.parse(b.open_time) + width <= now);
  if (closed.some((b, i) => b.symbol !== symbol || b.timeframe !== tf || !b.source || b.source === 'UNKNOWN' ||
    b.source !== closed[0].source || (perpetual && b.instrument_type !== 'USDT_PERPETUAL') ||
    ![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite) || b.volume < 0 || b.low <= 0 ||
    b.low > Math.min(b.open,b.close) || b.high < Math.max(b.open,b.close) ||
    (i > 0 && !consecutiveMarketBars(symbol==='DXY'?'XAUUSD':symbol,Date.parse(closed[i-1].open_time),Date.parse(b.open_time),width,b.source)))) return [];
  return closed.map(b => ({ at:Date.parse(b.open_time) + width, open:b.open, high:b.high, low:b.low, close:b.close, volume:b.volume }));
}

const nyTime = new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const londonTime = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function localMinutes(t: number, format: Intl.DateTimeFormat) {
  const parts = format.formatToParts(t);
  return 60 * Number(parts.find(p=>p.type==='hour')?.value) + Number(parts.find(p=>p.type==='minute')?.value);
}

function movingAveragePullback(c: Inputs): Entry | undefined {
  const current=last(c.bars), previous=c.bars.at(-2)!, level=ema(c.bars.slice(0,-1),20);
  if (!trend(c.higher) || previous.close < level || current.low > level || current.close <= previous.high ||
      current.close-level > c.atr || !bullish(current)) return;
  return { stop:buffer(Math.min(current.low,previous.low),c.atr), boundary:level };
}

function sessionImpulse(c: Inputs, format: Intl.DateTimeFormat, startAtMinutes: number): Entry | undefined {
  const minutes = localMinutes(c.now,format), elapsed = minutes-startAtMinutes;
  if (elapsed < 25 || elapsed > 60 || elapsed%5 || !trend(c.higher)) return;
  const start = c.now - elapsed*M, opening = completeWindow(c.bars,start,start+15*M,5*M);
  if (!opening.length) return;
  const level = high(opening), since = completeWindow(c.bars,start+15*M,c.now,5*M);
  if (since.length < 2) return;
  const impulse = since.findIndex(b=>b.close>level+.35*c.atr && bullish(b));
  if (impulse < 0 || impulse >= since.length-1) return;
  const current = last(since), rest = since.slice(impulse+1,-1);
  if (rest.some(b=>b.low<=level+.1*c.atr) || current.low>level+.1*c.atr || current.low<level-.4*c.atr ||
    current.close<=level || !bullish(current)) return;
  return { stop:buffer(current.low,c.atr), boundary:level };
}

const rules: readonly Rule[] = [
  {id:'forex.custom-personal-impulse-v1',label:'Personal · M5 impulse first retest',market:'forex',tf:'5m',symbols:['EURUSD','GBPUSD','USDJPY','XAUUSD'],hold:12,reward:2,family:'TREND',modes:['PERSONAL'],
    entry(c){const [p,b]=c.bars.slice(-2),base=c.bars.slice(-14,-2),level=high(base);if(!trend(c.higher)||p.close<=level+.15*c.atr||p.close-p.open<.7*c.atr||b.low<level-.2*c.atr||b.low>level+.25*c.atr||b.close<=level||!bullish(b)||b.close-level>.65*c.atr)return;return {stop:buffer(b.low,c.atr),boundary:level};}},
  {id:'forex.custom-personal-sweep-v1',label:'Personal · M5 liquidity sweep reclaim',market:'forex',tf:'5m',symbols:['EURUSD','GBPUSD','USDJPY','XAUUSD'],hold:10,reward:1.8,family:'REVERSAL',modes:['PERSONAL'],
    entry(c){const b=last(c.bars),level=low(c.bars.slice(-25,-1));if(b.low>=level-.12*c.atr||b.close<=level+.08*c.atr||!bullish(b)||(b.close-b.low)/(b.high-b.low)<.72||b.close-level>.8*c.atr)return;return {stop:buffer(b.low,c.atr),boundary:level};}},
  {id:'forex.custom-prop-compression-v1',label:'Prop · M15 compression expansion',market:'forex',tf:'15m',symbols:['EURUSD','GBPUSD','USDJPY','XAUUSD'],hold:16,reward:2.5,family:'BREAKOUT',modes:['PROP_EVALUATION','PROP_FUNDED'],
    entry(c){const b=last(c.bars),base=c.bars.slice(-13,-1),level=high(base);if(!trend(c.higher)||level-low(base)>2.5*c.atr||b.close<level+.15*c.atr||b.close-level>.8*c.atr||!bullish(b)||b.volume<1.3*mean(base.map(x=>x.volume)))return;return {stop:Math.max(low(base),b.close-1.7*c.atr)-.15*c.atr,boundary:level};}},
  {id:'forex.custom-prop-structure-v1',label:'Prop · M15 structure breakout retest',market:'forex',tf:'15m',symbols:['EURUSD','GBPUSD','USDJPY','XAUUSD'],hold:16,reward:2.2,family:'TREND',modes:['PROP_EVALUATION','PROP_FUNDED'],
    entry(c){const [p,b]=c.bars.slice(-2),level=high(c.bars.slice(-22,-2));if(!trend(c.higher)||p.close<level+.2*c.atr||b.low<level-.3*c.atr||b.low>level+.1*c.atr||b.close<=level+.1*c.atr||!bullish(b))return;return {stop:buffer(b.low,c.atr),boundary:level};}},
  {id:'forex.custom-funded-value-v1',label:'Funded · H1 selective value reclaim',market:'forex',tf:'1h',symbols:['EURUSD','GBPUSD','USDJPY','XAUUSD'],hold:10,reward:2,family:'TREND',modes:['PROP_EVALUATION','PROP_FUNDED'],
    entry(c){const b=last(c.bars),p=c.bars.at(-2)!,v=ema(c.bars.slice(0,-1),20);if(!trend(c.higher)||p.close<v||b.low>v||b.close<=p.high||b.close-v>.8*c.atr||!bullish(b))return;return {stop:buffer(Math.min(p.low,b.low),c.atr),boundary:v};}},
  {id:'forex.custom-funded-exhaustion-v1',label:'Funded · H1 failed range break',market:'forex',tf:'1h',symbols:['EURUSD','GBPUSD','USDJPY','XAUUSD'],hold:8,reward:1.8,family:'REVERSAL',modes:['PROP_EVALUATION','PROP_FUNDED'],
    entry(c){const [p,b]=c.bars.slice(-2),level=low(c.bars.slice(-26,-2));if(Math.abs(ema(c.higher,20)-ema(c.higher,50))>1.5*c.atr||p.close>=level||p.low>level-.2*c.atr||b.close<=level+.1*c.atr||!bullish(b))return;return {stop:buffer(Math.min(p.low,b.low),c.atr),boundary:level};}},
  {id:'forex.custom-instant-retest-v1',label:'Instant · M15 controlled trend retest',market:'forex',tf:'15m',symbols:['EURUSD','GBPUSD','USDJPY','XAUUSD'],hold:8,reward:1.8,family:'TREND',modes:['PROP_INSTANT'],
    entry(c){const [p,b]=c.bars.slice(-2),level=high(c.bars.slice(-18,-2));if(!trend(c.higher)||p.close<=level+.1*c.atr||b.low<level-.15*c.atr||b.low>level+.15*c.atr||b.close<=level+.1*c.atr||b.close-level>.6*c.atr||!bullish(b))return;return {stop:buffer(b.low,c.atr),boundary:level};}},
  {id:'forex.custom-instant-reclaim-v1',label:'Instant · M15 confirmed rejection',market:'forex',tf:'15m',symbols:['EURUSD','GBPUSD','USDJPY','XAUUSD'],hold:6,reward:1.6,family:'REVERSAL',modes:['PROP_INSTANT'],
    entry(c){const b=last(c.bars),level=low(c.bars.slice(-21,-1));if(Math.abs(ema(c.higher,20)-ema(c.higher,50))>1.5*c.atr||b.low>=level-.15*c.atr||b.close<=level+.1*c.atr||!bullish(b)||(b.close-b.low)/(b.high-b.low)<.8)return;return {stop:buffer(b.low,c.atr),boundary:level};}},

  { id:'crypto.execution-daily-channel',label:'Daily channel breakout',market:'crypto',tf:'1d',symbols:coreCrypto,hold:10,reward:2.5,family:'BREAKOUT',
    entry(c) {
      const previous=c.bars.slice(-21,-1), current=last(c.bars), level=high(previous);
      if(previous.length!==20 || !trend(c.bars.slice(0,-1)) || !bullish(current) || current.close<=level ||
        previous.at(-1)!.close>high(c.bars.slice(-22,-2)) || current.close-level>c.atr) return;
      return {stop:current.close-2*c.atr,boundary:level};
    } },
  { id:'crypto.execution-vwap-trend-pullback',label:'15m session VWAP trend pullback',market:'crypto',tf:'15m',symbols:coreCrypto,hold:8,reward:1.7,family:'TREND',
    entry(c) {
      const start=day(c.now-1), session=completeWindow(c.bars,start,c.now,15*M);
      if(session.length<12 || !trend(c.higher)) return;
      const current=last(session), before=session.slice(0,-1), previous=last(before), basis=vwap(before).value;
      if(!Number.isFinite(basis) || before.slice(-6,-1).filter(b=>b.close>basis+.5*c.atr).length<3 ||
        previous.close<basis || current.low>basis || current.close<=previous.high || current.close-basis>c.atr ||
        current.volume<mean(before.slice(-12).map(b=>b.volume))) return;
      return {stop:buffer(current.low,c.atr),boundary:basis};
    } },
  { id:'crypto.execution-first-retest-scalp',label:'BTC/ETH five-minute first breakout retest',market:'crypto',tf:'5m',symbols:coreCrypto,hold:6,reward:1.6,family:'TREND',
    entry(c) {
      if(!trend(c.higher)) return;
      const range=c.bars.slice(-11,-3), [impulse,hold,retest]=c.bars.slice(-3);
      const level=high(range), floor=low(range), baseVolume=mean(range.map(b=>b.volume));
      if(!(baseVolume>0) || level-floor>1.8*c.atr || impulse.close<=level+.3*c.atr ||
        impulse.close-level>1.6*c.atr || !bullish(impulse) || impulse.volume<1.4*baseVolume ||
        hold.low<=level+.1*c.atr || retest.low>level+.1*c.atr || retest.low<level-.3*c.atr ||
        retest.close<=level || !bullish(retest)) return;
      return {stop:buffer(retest.low,c.atr),boundary:level};
    } },
  { id:'forex.execution-h1-trend-m15-pullback',label:'H1 trend and M15 first pullback',market:'forex',tf:'15m',symbols:['EURUSD','USDJPY'],hold:16,reward:2,family:'TREND',
    entry(c) {
      const session=localMinutes(c.now,londonTime);
      if(session<8*60 || session>15*60 || !trend(c.higher)) return;
      const bars=c.bars.slice(-15), current=last(bars), previous=bars.slice(0,-1), level=high(previous.slice(0,10));
      const breakout=previous.slice(10).findIndex(b=>b.close>level+.2*c.atr&&bullish(b));
      if(breakout<0 || previous.slice(11+breakout).some(b=>b.low<=level+.15*c.atr) ||
        current.low>level+.15*c.atr || current.low<level-.35*c.atr || current.close<=level || !bullish(current)) return;
      return {stop:buffer(current.low,c.atr),boundary:level};
    } },
  { id:'forex.execution-london-failed-breakout',label:'London failed breakout and retest',market:'forex',tf:'15m',symbols:['EURUSD','GBPUSD'],hold:10,reward:1.6,family:'REVERSAL',
    entry(c) {
      const elapsed=localMinutes(c.now,londonTime)-8*60;
      if(elapsed<75 || elapsed>180 || elapsed%15 || c.higher.length<51 ||
        Math.abs(ema(c.higher,20)-ema(c.higher,50))>1.5*c.atr) return;
      const opened=c.now-elapsed*M, range=completeWindow(c.bars,opened,opened+30*M,15*M);
      if(!range.length) return;
      const level=low(range), [sweep,reclaim,retouch]=c.bars.slice(-3);
      if(sweep.at<=opened+30*M || sweep.low>=level-.25*c.atr || sweep.close>=level ||
        reclaim.close<=level || !bullish(reclaim) || retouch.low>level+.15*c.atr || retouch.low<level-.15*c.atr ||
        retouch.close<=level || !bullish(retouch)) return;
      return {stop:buffer(sweep.low,c.atr),boundary:level};
    } },
  { id:'gold.execution-dollar-confirmed-pullback',label:'Gold trend pullback with DXY confirmation',market:'forex',tf:'1h',symbols:['XAUUSD'],hold:12,reward:2,family:'TREND',
    entry(c) {
      const hour=hourOfDay(c.now);
      if(hour<8 || hour>18 || !trend(c.dollar)) return;
      return movingAveragePullback(c);
    } },
  { id:'forex.execution-session-first-pullback-scalp',label:'EURUSD London first pullback scalp',market:'forex',tf:'5m',symbols:['EURUSD'],hold:9,reward:1.5,family:'TREND',
    entry:c=>sessionImpulse(c,londonTime,8*60) },
  { id:'gold.execution-session-first-pullback-scalp',label:'XAUUSD New York first pullback scalp',market:'forex',tf:'5m',symbols:['XAUUSD'],hold:9,reward:1.5,family:'TREND',
    entry:c=>sessionImpulse(c,nyTime,8*60+30) },
];

export const GOLD_DOLLAR_EXECUTION_ID = 'gold.execution-dollar-confirmed-pullback';

function evaluate(rule: Rule, ctx: StrategyEvaluationContext, historicalExness=false): LegacyStrategyResult {
  const now=Date.parse(ctx.evaluated_at), width=watchWidth(rule.tf);
  if (!rule.symbols.includes(ctx.symbol) || ctx.market!==rule.market || ctx.timeframe!==rule.tf || !Number.isFinite(now))
    return rejection('EXECUTION_SCOPE_MISMATCH');
  const bars=closedRows(ctx.candles,ctx.symbol,rule.tf,now,rule.market==='crypto');
  if (bars.length<100 || now-last(bars).at>=Math.min(width,90_000)) return rejection('FRESH_NATIVE_EXECUTION_HISTORY_REQUIRED');
  const htf=rule.tf==='5m'?'15m':rule.tf==='15m'?'1h':rule.tf==='1h'?'4h':'1d';
  const higher=closedRows(ctx.higher_timeframe_candles??[],ctx.symbol,htf,now,rule.market==='crypto');
  if(rule.tf!=='1d' && (higher.length<51 || now-last(higher).at>=watchWidth(htf))) return rejection('FRESH_HIGHER_TIMEFRAME_REQUIRED');
  // DXY uses broker-native H1. Invert it independently of the traded instrument.
  const reference=rule.id===GOLD_DOLLAR_EXECUTION_ID ? closedRows(ctx.reference_candles??[],'DXY','1h',now) : [];
  if(rule.id===GOLD_DOLLAR_EXECUTION_ID && (reference.length<51 || now-last(reference).at>=H)) return rejection('FRESH_DXY_CONTEXT_REQUIRED');
  if(rule.modes){const raw=[...ctx.candles,...(ctx.higher_timeframe_candles??[])];if(raw.some(b=>historicalExness?b.source!=='EXNESS_BROKER_BID_ASK':!b.source?.toLowerCase().startsWith('mt5')))return rejection('CUSTOM_FOREX_BROKER_NATIVE_REQUIRED');}
  const volatility=atr(bars);
  if (!(volatility>0)) return rejection('EXECUTION_ATR_UNAVAILABLE');
  const matches=(['LONG','SHORT'] as const).flatMap(direction=>{
    const signal=rule.entry({bars:directional(bars,direction),higher:directional(higher,direction),
      dollar:directional(reference,direction==='LONG'?'SHORT':'LONG'),now,atr:volatility});
    return signal?[{direction,...signal}]:[];
  });
  const setup=matches[0];
  if(matches.length!==1) return rejection(matches.length?'EXECUTION_DIRECTION_AMBIGUOUS':'EXECUTION_TRIGGER_ABSENT');
  const side=setup.direction==='LONG'?1:-1, entry=last(bars).close, stop=setup.stop*side, distance=(entry-stop)*side;
  if(rule.modes&&(distance<.3*volatility||distance>2.5*volatility))return rejection('CUSTOM_FOREX_STOP_RANGE');
  const target=entry+side*distance*rule.reward;
  if(![entry,stop,target].every(v=>Number.isFinite(v)&&v>0) || distance<=0) return rejection('EXECUTION_STOP_GEOMETRY_INVALID');
  return {status:'candidate',direction:side===1?'buy':'sell',entry_low:entry,entry_high:entry,stop_loss:stop,tp1:target,tp2:target,
    risk_reward:rule.reward,confidence_score:80,grade:'A',reason:rule.label,rejection_reason:'',
    score_breakdown:{breakout_level:setup.boundary*side, max_bars_in_trade:rule.hold, execution_candidate_v1:true}};
}

export function executionEntryProfile(id: string) {
  const replacement=REPLACEMENT_RULES.find(r=>r.id===id);if(replacement)return {family:replacement.family};
  const revised=customCryptoProfile(id);if(revised)return {family:revised.family};
  if(id===VIP_EXECUTION_SCALP_ID||isExpandedGrowthId(id))return {family:'TREND' as const};
  const custom=customCryptoRule(id);if(custom)return {family:custom.family};
  const rule=rules.find(r=>r.id===id);
  return rule?{family:rule.family}:undefined;
}

/** Negative net expectancy in the Sep/Oct 2026 four-instrument reference screen. Preserve evaluators for evidence/reconciliation only. */
export const RETIRED_PHASE3_FOREX_IDS:readonly string[]=["forex.custom-personal-impulse-v1","forex.custom-personal-sweep-v1","forex.custom-prop-compression-v1","forex.custom-prop-structure-v1","forex.custom-funded-value-v1","forex.custom-instant-retest-v1"];
export const isRetiredPhase3Forex=(id:string)=>RETIRED_PHASE3_FOREX_IDS.includes(id);

export function executionCandidateModeAllowed(id:string, mode:string){
 if(isRetiredPhase3Forex(id))return false;
 const replacement=REPLACEMENT_RULES.find(r=>r.id===id);if(replacement)return replacement.modes.includes(mode);
 const modeRule=rules.find(r=>r.id===id&&r.modes);if(modeRule)return modeRule.modes!.includes(mode);
 const revised=customCryptoProfile(id);if(revised)return revised.mode==='PERSONAL'&&mode==='PERSONAL';
 // Failed research identities are not executable on any account. A new
 // qualified revision must explicitly change this gate and its release scope.
 if(cryptoModeProfile(id))return false;
 // Only Personal has the generic candidate route; native Prop needs its own
 // contract-aware dispatcher. Never route new Prop IDs through this path.
 if(customCryptoRule(id))return customCryptoRule(id)?.mode==='PERSONAL'&&mode==='PERSONAL';
 if(id===VIP_EXECUTION_SCALP_ID||isExpandedGrowthId(id))return mode==='PERSONAL';
 if(!rules.some(r=>r.id===id)&&id!=='crypto.m1-swing-continuation-4h-v1')return true;
 if(mode==='PERSONAL')return true;
 return ['PROP_EVALUATION','PROP_FUNDED'].includes(mode)&&!id.startsWith('crypto.')&&!id.endsWith('-scalp');
}

export function executionEntryDefinitions(): StrategyDefinition[] {
  return [...rules.map(rule=>({id:rule.id,legacyName:rule.id,version:'1.0.0',market:rule.market,lifecycle:'RESEARCH',
    publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:rule.id,enabled:false,min_score:75,
      min_rr:rule.reward>=2?1.3:1.05,max_bars_in_trade:rule.hold,allowed_symbols:[...rule.symbols],allowed_timeframes:[rule.tf],params:{}},
    evaluate:ctx=>evaluate(rule,ctx)} as StrategyDefinition)),...replacementEntryDefinitions()];
}

export const phase3ForexRules=()=>[...rules.filter(r=>r.modes).map(({entry,...r})=>r),...REPLACEMENT_RULES];

/** Offline reference-price research only. Production definitions never call this function. */
export function evaluatePhase3ExnessReference(id:string,ctx:StrategyEvaluationContext):LegacyStrategyResult {
 if(REPLACEMENT_RULES.some(r=>r.id===id))return evaluateReplacementReference(id,ctx);
 const rule=rules.find(r=>r.id===id&&r.modes&&r.market==='forex');
 return rule?evaluate(rule,ctx,true):rejection('PHASE3_REFERENCE_SCOPE_MISMATCH');
}

/** Provider capability only. Release/trial authority, live consent and mode risk remain separate gates. */
export function phase3ExecutionEnvironmentAllowed(id:string,provider:string,environment:string){
 if(!phase3ForexRules().some(r=>r.id===id))return true;
 return !isRetiredPhase3Forex(id)&&['MT5_PERSONAL','MT5_PROP','MT5'].includes(provider.toUpperCase())&&['demo','live'].includes(environment.toLowerCase());
}

