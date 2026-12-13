import {phase3PropReview, type Phase3Evidence, type Phase3Program} from './phase3-prop-programs.ts';
import {isSourceBoundPhase3PropRules} from './prop-program.ts';
import {approvedPropAccountProfile} from './prop-account-profile.ts';
import {isAiExecutionSelected,parseAiExecutionAccountPolicy} from './ai-execution-account-policy.ts';

const finite = (v: unknown, name: string) => {
 if (v === null || v === undefined || typeof v === 'boolean' || String(v).trim() === '' || !Number.isFinite(Number(v))) throw Error(`PHASE3_${name}_REQUIRED`);
 return Number(v);
};
const instant = (v: unknown, name: string) => {
 const t = Date.parse(String(v)); if (!Number.isFinite(t)) throw Error(`PHASE3_${name}_REQUIRED`); return t;
};

/** The current reset clock must come from the purchased account terms or the
 * bound terminal export. An inferred DST schedule is never a provider fact. */
export function phase3ProviderDay(at: number, profile: any, proof: any): string {
 if (profile.reset_timezone !== 'BROKER_SERVER') {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:profile.reset_timezone, year:'numeric', month:'2-digit', day:'2-digit'}).formatToParts(at);
  const part = (name: string) => parts.find(p=>p.type===name)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
 }
 const identity=proof.terminal_identity, clock=identity?.economic_calendar;
 const age=instant(proof.captured_at,'SNAPSHOT_TIME')-instant(clock?.observed_at,'SERVER_CLOCK');
 const offset=clock?.server_utc_offset_minutes;
 if (String(clock?.account_login)!==String(identity?.account_login)||clock?.server!==identity?.account_server||
  !identity?.account_login||!identity?.account_server||age<0||age>60000||!Number.isInteger(offset)||![120,180].includes(offset)) throw Error('PHASE3_BOUND_SERVER_CLOCK_REQUIRED');
 return new Date(at+offset*60000).toISOString().slice(0,10);
}

/** Reconstruct booked balance and reward statistics from immutable terminal
 * deals. This does not assert profitability, payout approval, or entry authority. */
export function derivePhase3Mt5Evidence(input:{account:any;profile:any;proof:any;tracking:any;history:any;cycle?:any;openRisk:number;newsClear:boolean}, now=Date.now()) {
 const {account:a,profile:p,proof:s,tracking:t,history:h,cycle:c}=input;
 const approved=approvedPropAccountProfile(a);
 const contractVerified=isSourceBoundPhase3PropRules(p)&&Object.entries(approved).every(([key,value])=>JSON.stringify(p[key])===JSON.stringify(value));
 if(!contractVerified)throw Error('PHASE3_CURRENT_APPROVED_PROGRAM_REQUIRED');
 if(s?.owner_id!==a.customer_id||String(s.account_id)!==String(a.provider_account_identity)||s.terminal_authenticated!==true||
  String(s.terminal_identity?.provider_environment).toUpperCase()!==String(a.environment).toUpperCase()||
  s.read_status?.history!==true||s.read_status?.positions!==true||s.read_status?.orders!==true||!Array.isArray(s.positions)||!Array.isArray(s.orders)||
  t?.execution_account_id!==a.id||t.customer_id!==a.customer_id||t.currency!==s.currency||t.reset_timezone!==p.reset_timezone||
  t.continuity_state!=='OBSERVED'||instant(t.last_observed_at,'TRACKER_TIME')!==instant(s.captured_at,'SNAPSHOT_TIME'))throw Error('PHASE3_BOUND_ACCOUNT_OBSERVATION_REQUIRED');
 if (h?.execution_account_id!==a.id||h.customer_id!==a.customer_id||h.currency!==s.currency||
  h.continuity_state!=='OBSERVED'||!Array.isArray(h.deals)||String(h.snapshot_id)!==String(s.id)) throw Error('PHASE3_SCOPED_LEDGER_REQUIRED');
 const observed=instant(s.captured_at,'SNAPSHOT_TIME'), baseline=instant(h.baseline_at,'LEDGER_BASELINE');
 const coveredFrom=instant(h.covered_from,'HISTORY_FROM'), coveredTo=instant(h.covered_to,'HISTORY_TO');
 if (observed>now||now-observed>60000||coveredFrom>baseline||coveredTo<observed-60000||coveredTo>observed+5000) throw Error('PHASE3_COMPLETE_CURRENT_HISTORY_REQUIRED');
 const initial=finite(p.initial_balance,'INITIAL_BALANCE'), baselineBalance=finite(h.baseline_balance,'BASELINE_BALANCE');
 if(initial<=0||baselineBalance!==initial||finite(t.initial_balance,'TRACKING_INITIAL')!==initial)throw Error('PHASE3_ORIGINAL_BALANCE_RECONCILIATION_REQUIRED');
 const stage=p.program_phase==='CHALLENGE'?'PHASE_1':p.program_phase==='VERIFICATION'?'PHASE_2':p.program_phase;
 const needsCycle=stage==='FUNDED'||stage==='INSTANT';
 if(needsCycle&&(!c||c.execution_account_id!==a.id||c.customer_id!==a.customer_id||c.program_id!==p.program_id||c.program_version!==p.profile_version))throw Error('PHASE3_CURRENT_PROFIT_CYCLE_REQUIRED');
 const cycleAt=needsCycle?instant(c.baseline_observed_at??c.created_at,'CYCLE_BASELINE'):baseline;
 const cycleStart=needsCycle?finite(c.baseline_balance,'CYCLE_BALANCE'):initial;
 if(cycleAt<baseline||cycleAt>observed||cycleStart<=0||needsCycle&&(!Number.isInteger(Number(c.cycle_number))||Number(c.cycle_number)<1||c.state==='RESET'))throw Error('PHASE3_CYCLE_BASELINE_RECONCILIATION_REQUIRED');
 const today=phase3ProviderDay(observed,p,s), seen=new Set<string>(), daily=new Map<string,number>(), entryDays=new Set<string>();
 const positions=new Map<string,{opened:number;volume:number;profit:number;last:number}>();
 let balance=baselineBalance, highest=baselineBalance, cycleHigh=cycleStart, dailyNet=0, netCycle=0, quick=0, gross=0, firstTrade:number|null=null, lastDeal=baseline;
 const deals=h.deals.map((row:any)=>{const raw=row.deal??row;return {raw,day:row.provider_day,at:raw.time_msc==null?finite(raw.time,'DEAL_TIME')*1000:finite(raw.time_msc,'DEAL_TIME')}})
  .sort((a:any,b:any)=>a.at-b.at||String(a.raw.ticket).localeCompare(String(b.raw.ticket),undefined,{numeric:true}));
 for(const row of deals){
  const d=row.raw,id=String(d.ticket??''),at=row.at;
  if(!id||seen.has(id)||at>coveredTo+1000)throw Error('PHASE3_DEAL_IDENTITY_OR_TIME_REQUIRED');seen.add(id);
  // A flat snapshot baseline already includes every deal at its timestamp.
  // Including that boundary again would double-count a reviewed withdrawal.
  if(at<=baseline)continue;
  const net=['profit','commission','swap','fee'].reduce((sum,k)=>sum+finite(d[k],`DEAL_${k.toUpperCase()}`),0);
  const kind=finite(d.type,'DEAL_TYPE'), entry=finite(d.entry,'DEAL_ENTRY');
  // Non-trading adjustments stay in the booked curve. A withdrawal is accepted
  // only before an explicitly reset cycle; no deposits can manufacture return.
  if(![0,1].includes(kind)&&net!==0&&!(kind===2&&net<0&&needsCycle&&Number(c.cycle_number)>1&&at<=cycleAt))throw Error('PHASE3_CASHFLOW_RECONCILIATION_REQUIRED');
  balance+=net;highest=Math.max(highest,balance);lastDeal=Math.max(lastDeal,at);
  const hasStoredDay=typeof row.day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.day);
  if(p.reset_timezone==='BROKER_SERVER'&&!hasStoredDay)throw Error('PHASE3_HISTORICAL_SERVER_DAY_REQUIRED');
  const day=hasStoredDay?row.day:phase3ProviderDay(at,p,s);
  if(day===today)dailyNet+=net;
  if(at>cycleAt){netCycle+=net;cycleHigh=Math.max(cycleHigh,balance);daily.set(day,(daily.get(day)??0)+net);}
  if(![0,1].includes(kind))continue;
  const position=String(d.position_id??''),volume=finite(d.volume,'DEAL_VOLUME');
  if(!position||volume<=0||![0,1,2,3].includes(entry))throw Error('PHASE3_TRADE_LEDGER_REQUIRED');
  if(entry===2)throw Error('PHASE3_HEDGING_LEDGER_REQUIRED');
  if(entry===0){
   const prior=positions.get(position);
   if(prior){prior.volume+=volume;prior.profit+=net;prior.last=at;}else positions.set(position,{opened:at,volume,profit:net,last:at});
   if(at>cycleAt){entryDays.add(day);firstTrade=firstTrade===null?at:Math.min(firstTrade,at);}
  }else{
   const positionState=positions.get(position);
   if(!positionState||volume>positionState.volume+1e-8||at<positionState.opened)throw Error('PHASE3_POSITION_HISTORY_INCOMPLETE');
   positionState.volume-=volume;positionState.profit+=net;positionState.last=at;
   if(positionState.volume<1e-8){
    if(at>cycleAt&&positionState.profit>0){gross+=positionState.profit;if(at-positionState.opened<30000)quick+=positionState.profit;}
    positions.delete(position);
   }
  }
 }
 const current=finite(s.balance,'CURRENT_BALANCE'),tolerance=Math.max(.01,initial*1e-9);
 if(Math.abs(balance-current)>tolerance||Math.abs((current-cycleStart)-netCycle)>tolerance)throw Error('PHASE3_LEDGER_BALANCE_RECONCILIATION_REQUIRED');
 const observedPositions=s.positions??[];
 if(positions.size!==observedPositions.length||[...positions].some(([id,pos])=>!observedPositions.some((o:any)=>String(o.identifier??o.ticket)===id&&Math.abs(Number(o.quantity)-pos.volume)<1e-8)))throw Error('PHASE3_OPEN_POSITION_RECONCILIATION_REQUIRED');
 const confirmation=c?.provider_reward_confirmation;
 const confirmedAt=Date.parse(confirmation?.captured_at);
 const confirmed=!!confirmation&&confirmation.eligible===true&&confirmation.execution_account_id===a.id&&confirmation.cycle_id===c.id&&confirmation.program_id===p.program_id&&
  Number(confirmation.balance)===current&&Number.isFinite(confirmedAt)&&confirmedAt>=cycleAt&&confirmedAt<=observed&&lastDeal<=confirmedAt&&observedPositions.length===0&&(s.orders??[]).length===0;
 const first=firstTrade??(c?.first_trade_at?instant(c.first_trade_at,'FIRST_TRADE'):null);
 const elapsed=first===null?0:Math.max(0,(observed-first)/86400000);
 const evidence:Phase3Evidence={program:p.program_id as Phase3Program,stage,initial,balance:current,equity:finite(s.equity,'EQUITY'),dayOpenBalance:current-dailyNet,
  highestBookedBalance:highest,cycleStartBalance:cycleStart,netCycleProfit:netCycle,bestDayProfit:Math.max(0,...daily.values()),quickStrikeProfit:quick,grossPositiveCycleProfit:gross,
  profitableDaysAtOnePct:[...daily.values()].filter(v=>v>=initial*.01).length,tradingDays:entryDays.size,elapsedDays:elapsed,
  openRisk:input.openRisk,openPositions:observedPositions.length,pendingOrders:(s.orders??[]).length,observedAt:observed,now,
  contractVerified,historyComplete:h.continuity_state==='OBSERVED',providerAccountId:String(s.account_id),accountId:a.provider_account_identity,
  automationPermitted:p.automation_permitted===true,providerBreach:p.breach_status==='BREACHED',rewardOption:p.reward_option,repeatCycle:Number(c?.cycle_number??1)>1,
  eodConfirmed:first!==null&&![...daily.keys()].includes(today),newsClear:input.newsClear,providerRewardEligible:confirmed,
  automationPlatform:p.automation_platform,accountSizeUsd:p.account_size_usd,eaEntitlementVerified:p.ea_entitlement_verified,
  ...(c?.cycle_start_floor!=null?{instantCycleStartFloor:Number(c.cycle_start_floor),instantCycleHighestBookedBalance:cycleHigh}:{})};
 const owner=isAiExecutionSelected(a)?parseAiExecutionAccountPolicy(a.policy_overrides.ai_execution):null;
 const review=phase3PropReview(evidence,owner?{mode:owner.harvest_mode,targetPct:owner.harvest_target_pct}:undefined);
 if(review.state==='EVIDENCE_REQUIRED')throw Error(`PHASE3_${review.reviewReasons[0]}`);
 return {evidence,review,firstTradeAt:first===null?null:new Date(first).toISOString(),historyFingerprint:`${h.snapshot_id}:${deals.length}:${lastDeal}:${balance}`,
  objectiveLedger:{from:new Date(cycleAt).toISOString(),through:s.captured_at,netRealizedTradingProfitAmount:netCycle,creditedTradingProfitAmount:netCycle,
   depositsAmount:0,withdrawalsAmount:0,nonTradingAdjustmentsAmount:0,positiveNonTradingAdjustmentsAmount:0,qualifyingDayIds:[...entryDays].sort(),entryDayIds:[...entryDays].sort(),
   providerDayAtStart:phase3ProviderDay(cycleAt,p,s),providerDayAtObservation:today,complete:true,cashflowsReconciled:true,feesIncluded:true,fundingAndSwapIncluded:true},
  sourceDealIds:[...seen]};
}
