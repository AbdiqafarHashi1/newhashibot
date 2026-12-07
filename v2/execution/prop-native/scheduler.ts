import {join} from 'node:path';
import type {PropConfig} from './config.js';
import {announce,canEnter,creditDay,initialState,riskSize,rollRisk,target,type AccountState,type OwnedOrder} from './account-risk.js';
import {DAY,HOUR,QUARTER,type Exposure,type FrameDecision,type MarketRule} from './market.js';
import type {Intent,Journal} from './reconciliation.js';
import {DurableJson} from './state.js';

export function confirmedBoundary(now:number) {
  return Math.floor((now-5_000)/QUARTER)*QUARTER;
}
const terminal=(status:string)=>['closed','flat_after_recovery','no_fill'].includes(status);

interface Execution {
  submit(intent:Intent):Promise<Journal | {status:'dry_run'}>;
  audit():Promise<Journal|null>;
  hourly(bar:{closedAt:number;direction:'long'|'short';supertrend:number}):Promise<Journal|null>;
  flatten(reason:string):Promise<Journal|null>;
}
type Sources={
  exposure:()=>Promise<Exposure>;
  evaluate:(at:number)=>Promise<FrameDecision>;
  rule:(symbol:string)=>Promise<MarketRule>;
  leverage:(symbol:string)=>Promise<void>;
  execution:(id:string)=>Execution;
  alert?:(text:string)=>Promise<void>;
  now?:()=>number;
};

export class PropScheduler {
  private store:DurableJson<AccountState>;
  private now:()=>number;
  private ticking:Promise<void>|undefined;
  constructor(private config:PropConfig,private sources:Sources) {
    this.now=sources.now??Date.now;
    this.store=new DurableJson(join(config.stateDir,'bot_state.json'),state=>{
      if (state.version!==1 || state.binding!==config.binding || state.phase!==config.phase ||
          state.capital!==config.capital || !state.orders || !Array.isArray(state.alerts)) {
        throw new Error('Account state belongs to a different provider, phase or capital');
      }
    });
  }

  private async flushAlerts(state:AccountState) {
    if (!this.sources.alert) return;
    for (const alert of state.alerts) {
      if (alert.delivered) continue;
      try {await this.sources.alert(`[${this.config.mode} ${alert.id}] ${alert.text}`);}
      catch {return;}
      alert.delivered=true;
      await this.store.save(state);
    }
  }

  private applyJournal(state:AccountState,order:OwnedOrder,journal:Journal|null,now:number) {
    if (!journal || terminal(journal.status)) {
      if (order.filledObservedAt!==undefined) announce(state,`${order.symbol} closed`,now);
      delete state.orders[order.symbol];
      return;
    }
    if (journal.status==='protected') {
      if (order.filledObservedAt===undefined) {
        order.filledObservedAt=now;
        order.entryDay=state.day;
        announce(state,`${journal.intent.strategy} ${order.symbol} fill verified with native SL/TP`,now);
      }
      creditDay(state,order,now);
    }
  }

  private async inventory(state:AccountState,exposure:Exposure) {
    const unknown=exposure.positions.some(p=>{
      const order=state.orders[p.symbol];
      return !order || order.side!==p.side || p.qty>order.requested*(1+1e-9);
    }) || exposure.orders.some(o=>{
      const order=state.orders[String(o.symbol)];
      if (!order) return true;
      return !(o.orderLinkId===order.id || o.parentOrderLinkId===order.id ||
        (String(o.orderLinkId).startsWith('hb-close-') && (o.reduceOnly===true || o.reduceOnly==='true')) ||
        (!o.parentOrderLinkId && o.tpslMode==='Full' && ['StopLoss','TakeProfit'].includes(String(o.stopOrderType))));
    });
    return unknown;
  }

  private async reconcile(state:AccountState) {
    const observed=await this.sources.exposure();
    if (await this.inventory(state,observed)) {
      if (state.blocked!=='Unowned position or order') announce(state,'Trading blocked: unowned position or order',this.now());
      state.blocked='Unowned position or order';
      await this.store.save(state);
      return observed;
    }
    state.blocked=null;
    for (const order of Object.values(state.orders)) {
      const result=await this.sources.execution(order.id).audit();
      if (!result && (observed.positions.some(p=>p.symbol===order.symbol) ||
          observed.orders.some(o=>o.symbol===order.symbol))) {
        state.blocked='Owned reservation is missing its execution journal';
        break;
      }
      this.applyJournal(state,order,result,this.now());
      if (result && !terminal(result.status) && result.status!=='protected') {
        state.blocked='Pending venue recovery';
      }
    }
    const after=await this.sources.exposure();
    if (await this.inventory(state,after)) state.blocked='Unowned position or order';
    const prior={static:state.staticLocked,daily:state.dailyLocked,day:state.day,month:state.monthLocked};
    rollRisk(state,after.equity,this.now());
    if (state.staticLocked && !prior.static) announce(state,'Static loss breaker triggered',this.now());
    if (state.dailyLocked && (!prior.daily || state.day!==prior.day)) announce(state,'Daily loss breaker triggered',this.now());
    if (state.monthLocked && !prior.month) announce(state,'Monthly loss floor triggered',this.now());
    await this.store.save(state);
    return after;
  }

  private async closeOwned(state:AccountState,reason:string) {
    // Native worker verifies ownership and uses reduce-only. Never close unowned exposure.
    for (const order of Object.values(state.orders)) {
      this.applyJournal(state,order,await this.sources.execution(order.id).flatten(reason),this.now());
      await this.store.save(state);
    }
  }

  private async enforce(state:AccountState,exposure:Exposure) {
    const critical=state.staticLocked?'static loss':state.manualLocked?'manual emergency':
      state.dailyLocked?'daily loss':state.monthLocked?'monthly floor':null;
    if (critical) {
      if (Object.keys(state.orders).length && state.blocked!=='Unowned position or order') {
        await this.closeOwned(state,critical);
      }
      return false;
    }
    if (state.blocked || state.targetLocked || state.awaitingPayoutMark) return false;
    // Reserve fees and adverse exit costs before taking the goal decision.
    const conservative=state.equity-exposure.positions.reduce((n,p)=>n+p.qty*p.mark*.0015,0);
    if (!state.pendingTarget) {
      if (state.harvest && state.qualifyingDays.length>=5) state.pendingTarget='harvest-complete';
      else if (!state.harvest && conservative>=target(state)) state.pendingTarget='equity';
    }
    if (!state.pendingTarget) return true;
    await this.store.save(state);
    await this.closeOwned(state,'Prop objective flatten');
    const flat=await this.sources.exposure();
    if (flat.positions.length || flat.orders.length || Object.keys(state.orders).length) return false;
    rollRisk(state,flat.equity,this.now());
    if (state.phase==='FUNDED_MONTHLY' && state.equity>=target(state)) {
      state.targetLocked=true;
      state.targetLockMonth=state.month;
      announce(state,'Funded monthly payout threshold booked',this.now());
    } else if (state.phase!=='FUNDED_MONTHLY' && state.qualifyingDays.length>=5 &&
               (state.equity>=target(state) || state.pendingTarget==='harvest-complete')) {
      state.targetLocked=true;
      announce(state,state.equity>=target(state)?'Challenge equity and five-day lock':
        'Five-day Harvest lock booked below the equity target',this.now());
    } else if (state.phase!=='FUNDED_MONTHLY' && state.equity>=target(state)) {
      state.harvest=true;
      announce(state,'Harvest started. Real qualifying signals only',this.now());
    }
    state.pendingTarget=null;
    await this.store.save(state);
    return false;
  }

  tick() {
    if (!this.ticking) this.ticking=this.store.exclusive(()=>this.advance()).finally(()=>{this.ticking=undefined;});
    return this.ticking;
  }

  private async advance() {
    if (this.config.dryRun) throw new Error('Use the file-backed paper scheduler in dry-run');
    let state=await this.store.load();
    if (!state) {
      state=initialState(this.config,await this.sources.exposure(),this.now());
      await this.store.save(state);
    }
    try {
      let exposure=await this.reconcile(state);
      if (!(await this.enforce(state,exposure))) return;
      const at=confirmedBoundary(this.now());
      if (at<=state.watermark || this.now()-at>90_000) return;
      const batch=await this.sources.evaluate(at);
      if (this.now()-at>90_000) return;
      // Consume each boundary before issuing any order. A restart never replays consumed signals.
      state.watermark=at;
      await this.store.save(state);
      if (at%HOUR===0) {
        for (const order of Object.values(state.orders)) {
          const trail=batch.trails[order.symbol];
          if (!trail) continue;
          this.applyJournal(state,order,await this.sources.execution(order.id).hourly({closedAt:at,...trail}),this.now());
          await this.store.save(state);
        }
      }
      for (const setup of batch.candidates.sort((a,b)=>a.strategy.localeCompare(b.strategy)||a.symbol.localeCompare(b.symbol))) {
        if (!this.config.symbols.includes(setup.symbol) || (setup.strategy==='G' && at%HOUR!==0) ||
            !['E','G'].includes(setup.strategy) || !['long','short'].includes(setup.side)) continue;
        exposure=await this.reconcile(state);
        if (!(await this.enforce(state,exposure)) || this.now()-at>90_000) break;
        const rule=await this.sources.rule(setup.symbol);
        const allocated=riskSize(state,setup,rule,exposure,at);
        if (!allocated) continue;
        await this.sources.leverage(setup.symbol);
        const intent=allocated.intent;
        const order:OwnedOrder={id:intent.clientOrderId,symbol:intent.symbol,side:intent.side,
          risk:allocated.risk,requested:intent.quantity,harvest:state.harvest};
        state.orders[intent.symbol]=order;
        if (state.harvest) state.harvestAttemptDays.push(state.day);
        await this.store.save(state);
        const result=await this.sources.execution(order.id).submit(intent);
        if (result.status==='dry_run') throw new Error('Venue execution unexpectedly routed to dry-run');
        this.applyJournal(state,order,result,this.now());
        await this.store.save(state);
        if (!terminal(result.status) && result.status!=='protected') break;
      }
    } catch (error) {
      state.blocked='Awaiting authoritative venue or candle reconciliation';
      await this.store.save(state);
      throw error;
    } finally {
      await this.flushAlerts(state);
    }
  }

  async command(updateId:number,command:'/status'|'/lock_bot'|'/unlock_next_month') {
    if (this.ticking) await this.ticking.catch(()=>{});
    return this.store.exclusive(async()=>{
      const state=await this.store.load();
      if (!state) return 'Prop account has no verified startup observation yet';
      if (updateId<=state.lastUpdateId) return null;
      state.lastUpdateId=updateId;
      let reply:string;
      if (command==='/lock_bot') {
        state.manualLocked=true;
        await this.store.save(state);
        const observed=await this.sources.exposure();
        if (!(await this.inventory(state,observed))) await this.closeOwned(state,'Telegram emergency lock');
        reply=Object.keys(state.orders).length?'Bot locked. Venue closure still needs confirmation.':'Bot locked. No owned orders remain.';
      } else if (command==='/unlock_next_month') {
        if (state.phase!=='FUNDED_MONTHLY' || !state.targetLocked || state.targetLockMonth!==state.month ||
            state.staticLocked || state.manualLocked || Object.keys(state.orders).length ||
            Math.floor(this.now()/DAY)!==state.day) {
          reply='Reset declined. Requires a reconciled, flat Funded account locked at this month’s target.';
        } else {
          const exposure=await this.sources.exposure();
          if (exposure.positions.length || exposure.orders.length) reply='Reset declined. Venue account is not flat.';
          else {state.resetMonth=state.month;reply='Payout reference reset scheduled for the next UTC month.';}
        }
      } else {
        reply=`${this.config.mode} · ${state.phase} · equity $${state.equity.toFixed(2)} · ${state.qualifyingDays.length} active days · ${Object.keys(state.orders).length} owned orders · ${state.harvest?'Harvest · ':''}${canEnter(state)?'ready':state.blocked??'locked'}`;
      }
      await this.store.save(state);
      return reply;
    });
  }
}
