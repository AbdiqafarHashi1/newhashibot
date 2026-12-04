// Isolated paper entry point. No provider client, SQL write or Telegram transport.
import {createPaperTrade, transition} from './paper-trade-lifecycle.ts';
import type {NewPaperTrade, PaperTrade, PaperCandle, PaperLifecycleStatus, PaperClosureReason} from './paper-trade-lifecycle.ts';
import {CRYPTO_VIP_CONFIG_IDS,CRYPTO_VIP_SOURCE_POLICY,CRYPTO_VIP_TP1_FRACTION} from './vip-signal-policy.ts';
import {renderCanonicalVipSignal} from './telegram-product.ts';

interface PaperPolicy {mode:'offline_paper'; admitted_at:string; fee_bps_per_side:number}
interface CandleFeed {provider:string; symbol:string; timeframe:string; candles:readonly PaperCandle[]}
interface Snapshot extends PaperTrade {policy_key:string; gross_r:number; fee_r:number; remaining:number}

export function runVipPaperSubscriber(plan:NewPaperTrade, policy:PaperPolicy, feed:CandleFeed, asOf:string, saved?:Snapshot) {
  const start=Date.parse(policy.admitted_at), end=Date.parse(plan.expires_at), now=Date.parse(asOf);
  const minutes=/^(\d+)m$/.exec(feed.timeframe);
  const width=Number(minutes?.[1])*60000;
  if (!CRYPTO_VIP_CONFIG_IDS.includes(plan.strategy_id)) throw Error('strategy_not_crypto_vip');
  if (policy.mode!=='offline_paper'||plan.market!=='crypto'||plan.provider!=='binance_usdm'||
    plan.provider!==feed.provider||plan.symbol!==feed.symbol||plan.timeframe!==feed.timeframe||
    !width||![start,end,now,policy.fee_bps_per_side].every(Number.isFinite)||start>=end||start%width||end%width||
    policy.fee_bps_per_side<0) throw Error('invalid_paper_feed_or_policy');
  const dir=plan.side==='buy'?1:-1;
  const best=dir===1?plan.entry_low:plan.entry_high, worst=dir===1?plan.entry_high:plan.entry_low;
  if(Math.min(plan.entry_low,plan.entry_high,plan.stop_loss,plan.tp1,plan.tp2)<=0||
    (best-plan.stop_loss)*dir<=0||(plan.tp1-worst)*dir<=0||(plan.tp2-plan.tp1)*dir<0) throw Error('invalid_paper_geometry');
  const initial=createPaperTrade(plan);
  const policy_key=JSON.stringify([CRYPTO_VIP_SOURCE_POLICY,plan.signal_id,plan.strategy_id,initial.paper_trade_id,plan.strategy_version,feed.provider,feed.symbol,width,
    dir,plan.entry_low,plan.entry_high,plan.stop_loss,plan.tp1,plan.tp2,start,end,policy.fee_bps_per_side]);
  if(saved && saved.policy_key!==policy_key) throw Error('paper_checkpoint_mismatch');
  let trade:Snapshot=saved?{...saved}:{...initial,policy_key,gross_r:0,fee_r:0,remaining:0};
  const preview=renderCanonicalVipSignal({paper_policy:CRYPTO_VIP_SOURCE_POLICY,market:'crypto',symbol:plan.symbol,
    signal_id:plan.signal_id,strategy:plan.strategy_id,entry_low:plan.entry_low,entry_high:plan.entry_high,
    stop_loss:plan.stop_loss,targets:[plan.tp1,plan.tp2],direction:plan.side,occurred_at:policy.admitted_at,expires_at:plan.expires_at});
  const fee=policy.fee_bps_per_side/10000;
  let next=trade.latest_evaluated_candle?Date.parse(trade.latest_evaluated_candle)+width:start;
  const ordered=[...feed.candles].sort((a,b)=>Date.parse(a.open_time)-Date.parse(b.open_time));
  for(let i=0;i<ordered.length;i++){
    const b=ordered[i];
    const duplicate=ordered[i+1];
    if(duplicate && Date.parse(b.open_time)===Date.parse(duplicate.open_time) &&
       [b.open,b.high,b.low,b.close,b.closed,b.close_time].join('|') !==
       [duplicate.open,duplicate.high,duplicate.low,duplicate.close,duplicate.closed,duplicate.close_time].join('|'))
      throw Error('conflicting_paper_candles');
    if(trade.status==='CLOSED') break;
    const at=Date.parse(b.open_time);
    if(at<next) continue;
    if(at!==next||at+width>now||at>=end||b.closed===false||
      (b.close_time && Date.parse(b.close_time)!==at+width)||
      ![b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x)&&x>0)||
      b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)) break;
    next+=width;
    const stamp=new Date(next).toISOString();
    trade.latest_evaluated_candle=b.open_time;
    function move(to:PaperLifecycleStatus,reason:string,price:number|null,ambiguous=false){
      const r=transition(trade,to,stamp,b.open_time,reason,price,ambiguous);
      if(!r.event) throw Error('invalid_paper_transition');
      trade={...trade,...r.trade};
    }
    function close(reason:Exclude<PaperClosureReason,null>){
      move('CLOSED',reason,null);
      trade.closed_at=stamp;trade.closure_reason=reason;
      trade.realized_r=Number((trade.gross_r-trade.fee_r).toFixed(8));
    }
    const pending=trade.status==='PENDING_ENTRY';
    const atOpen=b.open>=plan.entry_low&&b.open<=plan.entry_high;
    if(pending && b.high>=plan.entry_low && b.low<=plan.entry_high){
      const entry=Math.max(plan.entry_low,Math.min(b.open,plan.entry_high));
      trade.effective_entry=entry;trade.opened_at=stamp;trade.remaining=1;
      trade.fee_r=entry*fee/Math.abs(entry-plan.stop_loss);
      move('OPEN','paper_entry_zone',entry);move('PROTECTED','source_stop',plan.stop_loss);
    }
    if(trade.effective_entry!==null){
      const entry=trade.effective_entry,risk=Math.abs(entry-plan.stop_loss);
      // Record only points known to belong to the modeled position. Intrabar
      // extrema can precede activation or follow closure on the same candle.
      function observe(price:number){
        const r=dir*(price-entry)/risk;
        trade.mfe_r=Math.max(trade.mfe_r,r);trade.mae_r=Math.max(trade.mae_r,-r);
      }
      if(!pending) observe(b.open);
      function fill(q:number,price:number){
        observe(price);
        trade.gross_r+=q*dir*(price-entry)/risk;
        trade.fee_r+=q*price*fee/risk;trade.remaining-=q;
      }
      const stop=trade.status==='BREAK_EVEN'?entry:plan.stop_loss;
      const low=dir===1?b.low:b.high, high=dir===1?b.high:b.low;
      const stopped=dir*(low-stop)<=0;
      const targetAllowed=!pending||atOpen;
      if(stopped){
        const price=dir*(b.open-stop)<0&&!pending?b.open:stop;
        const reason=trade.status==='BREAK_EVEN'?'BREAK_EVEN_STOP':'STOP_LOSS';
        fill(trade.remaining,price);move('STOPPED',reason,price,dir*(high-plan.tp1)>=0);close(reason);
      }else if(targetAllowed){
        if(plan.tp1!==plan.tp2 && trade.remaining===1 && dir*(high-plan.tp1)>=0){
          fill(CRYPTO_VIP_TP1_FRACTION,plan.tp1);move('TP1_HIT','half_at_source_target',plan.tp1);move('BREAK_EVEN','remaining_stop_at_entry',entry);
          // If both post-partial paths are possible, assume the protective stop first.
          if(dir*(low-entry)<=0 && dir*(b.open-plan.tp2)<0){
            fill(trade.remaining,entry);move('STOPPED','ambiguous_post_partial_stop',entry,true);close('BREAK_EVEN_STOP');
          }
        }
        if(trade.remaining>0 && dir*(high-plan.tp2)>=0){
          fill(trade.remaining,plan.tp2);move('TP2_HIT','source_final_target',plan.tp2);close('TP2');
        }
      }
      if(trade.remaining>0) observe(b.close);
      if(next===end && trade.remaining>0) fill(trade.remaining,b.close);
    }
    if(next===end && trade.closed_at===null){move('EXPIRED','declared_expiry',b.close);close('EXPIRED');}
  }
  return {preview,trade};
}

// The authenticated outcome runner returns this response before reading or mutating signal rows.
export function vipPaperPreviewRequest(body:Record<string,unknown>, enabled:boolean){
  if(!enabled) return {status:403,body:{error:'paper_preview_disabled'}};
  const {plan,policy,feed,as_of}=body as unknown as {
    plan:NewPaperTrade;policy:PaperPolicy;feed:CandleFeed;as_of:string
  };
  if(!Array.isArray(feed?.candles)||feed.candles.length>4096) return {status:400,body:{error:'invalid_paper_batch'}};
  try {
    const result=runVipPaperSubscriber(plan,policy,feed,as_of);
    return {status:200,body:{evidence:'caller_supplied_paper_replay',...result}};
  } catch {
    return {status:400,body:{error:'invalid_paper_request'}};
  }
}
