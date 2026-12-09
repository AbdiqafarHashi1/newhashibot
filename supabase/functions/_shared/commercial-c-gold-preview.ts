import type {LegacyStrategyResult, StrategyCandle, StrategyDefinition, StrategyEvaluationContext} from './professional-strategies.ts';
import {watchWidth} from './conditional-contract.ts';

const rules = [
  {id:'gold.vip-band-reversal-5m', key:'6518606e0b9a', tf:'5m', target:1.5, hold:24},
  {id:'gold.vip-dislocation-reversal-15m', key:'cdc9c35a87f8', tf:'15m', target:.75, hold:12},
] as const;
type Rule = typeof rules[number];
type Side = 1 | -1;
const version = '1.0.0';
const london = new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',hourCycle:'h23',weekday:'short'});
const mean = (v:number[]) => v.reduce((a,b)=>a+b,0)/v.length;

function valid(b:StrategyCandle, tf:string) {
  return b.symbol==='XAUUSD' && b.market_type==='forex' && b.timeframe===tf && b.source==='EXNESS_BROKER_BID_ASK' &&
    [b.open,b.high,b.low,b.close,b.ask_open,b.ask_high,b.ask_low,b.ask_close,b.volume].every(x=>typeof x==='number' && Number.isFinite(x)) &&
    b.volume>0 && b.low>0 && b.low<=Math.min(b.open,b.close) && b.high>=Math.max(b.open,b.close) &&
    b.ask_low!<=Math.min(b.ask_open!,b.ask_close!) && b.ask_high!>=Math.max(b.ask_open!,b.ask_close!) &&
    b.ask_open!>=b.open && b.ask_close!>=b.close && b.ask_low!>=b.low && b.ask_high!>=b.high;
}

function features(rows:readonly StrategyCandle[], i:number, tf:string) {
  const prefix=rows.slice(Math.max(0,i-24),i+1), width=watchWidth(tf);
  if(prefix.length!==25 || prefix.some((b,j)=>!valid(b,tf) || Date.parse(b.open_time)%width!==0 ||
    (j>0 && Date.parse(b.open_time)-Date.parse(prefix[j-1].open_time)!==width)))return;
  const closes=prefix.map(b=>b.close);
  const atr=mean(prefix.slice(-12).map((b,j)=>Math.max(b.high-b.low,Math.abs(b.high-closes[j+12]),Math.abs(b.low-closes[j+12]))));
  if(!(atr>0))return;
  const last=prefix.at(-1)!, values=closes.slice(-16), center=mean(values);
  const sd=Math.sqrt(mean(values.map(c=>(c-center)**2)));
  const at=Date.parse(last.open_time)+width;
  const loc=Object.fromEntries(london.formatToParts(at).map(p=>[p.type,p.value]));
  return {last, at, atr, center, sd, move:(last.close-closes.at(-5)!)/atr,
    trend:(mean(closes.slice(-8))-mean(closes.slice(-24)))/atr,
    session:loc.weekday!=='Sat' && loc.weekday!=='Sun' && Number(loc.hour)>=7 && Number(loc.hour)<17};
}
type Features = NonNullable<ReturnType<typeof features>>;
function potential(rule:Rule,f:Features|undefined,side:Side) {
  if(!f?.session)return false;
  const b=f.last, low=side===1?b.low:-b.high;
  if(rule.tf==='5m')return side*(b.close-f.center)<-2*f.sd && Math.abs(f.trend)<.8;
  return side*f.move < -1.1 && side*b.close>low+.35*(b.high-b.low);
}

export type GoldPreviewEvent = {
  id:string; strategy:string; strategyVersion:string; channel:'vip_forex_gold'; symbol:'XAUUSD';
  state:'CONDITIONAL_WATCH'|'CONFIRMED_SETUP'|'INVALIDATED_WATCH'|'EXPIRED_WATCH';
  side:Side; watchAt:string; at:string; session:'Europe/London'; timeframe:string; expiresAt:string;
  condition:string; reason:string; evidence:{atr:number; moveAtr:number; trendAtr:number};
  entry?:number; zone?:[number,number]; stop?:number; target?:number;
};

/** Reconstruct the episode from closed observations. This function has no state writes or delivery path. */
export function goldPreviewEvents(id:string,ctx:Pick<StrategyEvaluationContext,'symbol'|'market'|'timeframe'|'evaluated_at'|'candles'>):GoldPreviewEvent[] {
  const rule=rules.find(r=>r.id===id), rows=ctx.candles, i=rows.length-1;
  if(!rule || ctx.symbol!=='XAUUSD' || ctx.market!=='forex' || ctx.timeframe!==rule.tf || i<24)return [];
  const width=watchWidth(rule.tf), now=Date.parse(ctx.evaluated_at);
  if(Date.parse(rows[i].open_time)+width!==now)return [];
  const current=features(rows,i,rule.tf), prior=features(rows,i-1,rule.tf), earlier=features(rows,i-2,rule.tf);
  if(!current)return [];
  const events:GoldPreviewEvent[]=[];
  const event=(watch:Features,side:Side):GoldPreviewEvent=>({
    id:`mission-c:${id}:${version}:XAUUSD:${side}:${watch.at}`, strategy:id, strategyVersion:version, channel:'vip_forex_gold',
    symbol:'XAUUSD', timeframe:rule.tf,state:'CONDITIONAL_WATCH', side, watchAt:new Date(watch.at).toISOString(),at:ctx.evaluated_at,
    session:'Europe/London', expiresAt:new Date(watch.at+width).toISOString(),
    condition:rule.tf==='5m'?'Next directional candle closes inside the 16-bar band':'Next directional candle holds the dislocation low or high',
    reason:'Await next confirmed candle',evidence:{atr:watch.atr,moveAtr:watch.moveAtr,trendAtr:watch.trend},
  });
  for(const side of [1,-1] as const){
    if(prior && potential(rule,prior,side) && !potential(rule,earlier,side)){
      const e=event(prior,side), b=current.last, old=prior.last;
      const currentLow=side===1?b.low:-b.high, oldLow=side===1?old.low:-old.high;
      if(currentLow<=oldLow-.35*prior.atr){
        events.push({...e,state:'INVALIDATED_WATCH',reason:'Watch invalidation crossed'});
      }else if(side*(b.close-b.open)>0 && (rule.tf==='5m'?side*(b.close-current.center)>-2*current.sd:currentLow>=oldLow-.1*current.atr)){
        const entry=side===1?b.ask_close!:b.close;
        const risk=Math.max(.8*current.atr,side*entry-Math.min(currentLow,oldLow)+.15*current.atr);
        events.push({...e,state:'CONFIRMED_SETUP',reason:'Next closed candle confirmed',entry,zone:[entry-.35*risk,entry+.35*risk],
          stop:entry-side*risk,target:entry+side*rule.target*risk,expiresAt:new Date(now+16*60000).toISOString()});
      }else events.push({...e,state:'EXPIRED_WATCH',reason:'Next candle did not confirm'});
    }
    if(potential(rule,current,side) && !potential(rule,prior,side))events.push(event(current,side));
  }
  return events;
}

export function commercialCGoldDefinitions():StrategyDefinition[] {
  return rules.map(rule=>({id:rule.id,version,legacyName:rule.id,market:'forex',lifecycle:'DISABLED',publicationMode:'SHADOW',
    // The watcher applies min_rr AFTER costs. The declared 0.35R zone sets the lowest acceptable geometry.
    certification:'RESEARCH',config:{strategy_name:rule.id,enabled:false,min_score:0,min_rr:(rule.target-.35)/(1+.35),
      max_bars_in_trade:rule.hold,allowed_symbols:['XAUUSD'],allowed_timeframes:[rule.tf],params:{primary_target_r:rule.target}},
    evaluate(ctx):LegacyStrategyResult {
      const e=goldPreviewEvents(rule.id,ctx).find(row=>row.state==='CONFIRMED_SETUP');
      if(!e)return {status:'rejected',direction:'none',entry_low:0,entry_high:0,stop_loss:0,tp1:0,tp2:0,risk_reward:0,
        confidence_score:0,grade:'reject',reason:'No closed confirmation',rejection_reason:'CLOSED_CONFIRMATION_REQUIRED',score_breakdown:{}};
      return {status:'candidate',direction:e.side===1?'buy':'sell',entry_low:e.entry!,entry_high:e.entry!,stop_loss:e.stop!,
        tp1:e.target!,tp2:e.target!,risk_reward:rule.target,confidence_score:0,grade:'research',reason:e.reason,rejection_reason:'',
        score_breakdown:{research_only:true,score_is_probability:false,config_key:rule.key,watch_at:e.watchAt,confirmed_at:e.at,
          setup_id:e.id,zone_low:e.zone![0],zone_high:e.zone![1],manual_expiry:e.expiresAt,closed_atr:e.evidence.atr,session:e.session}};
    },
  }));
}

