import {immutableAiManagement} from './ai-opportunity-contract.ts';
import {stableFingerprint} from './strategy-plan.ts';
import type {AccountExecutionContext} from './account-execution-brain/types.ts';

type Row=Record<string,any>;
export interface AiReservationSnapshotProof {
  schema:'ai-reservation-native-snapshot/v1';
  customerId:string;executionAccountId:string;providerAccountIdentity:string;
  provider:'BINANCE'|'BYBIT'|'MT5_PERSONAL'|'MT5_PROP';environment:'TESTNET'|'DEMO'|'LIVE';
  executionScopeKey?:string;bridgeId?:string;
  sourceReference:string;observedAt:string;positionsComplete:boolean;ordersComplete:boolean;
  positions:readonly {positionId:string|null;positionIdentifier?:string|null;symbol:string;side:'BUY'|'SELL';quantity:number;entryPrice:number;openedAt?:string}[];
}
export interface AiReservationTrackedOrder {
  /** The service-loaded reservation and immutable certified artifact. */
  reservation:Row;executionPlan:Row;
  /** Exactly one native transport receipt, never a reconstructed simulated fill. */
  cryptoOrder?:Row;mt5Truth?:Row;
}
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const positive=(v:unknown):v is number=>finite(v)&&v>0;
const near=(a:unknown,b:unknown)=>finite(a)&&finite(b)&&Math.abs(a-b)<=Math.max(1e-10,Math.abs(b)*1e-8);
const sameTime=(a:unknown,b:unknown)=>typeof a==='string'&&typeof b==='string'&&Number.isFinite(Date.parse(a))&&Date.parse(a)===Date.parse(b);
const fresh=(value:unknown,now:number,max:number)=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&Date.parse(value)<=now&&now-Date.parse(value)<=max;
const requireValue=(ok:unknown)=>{if(!ok)throw Error('AI_RESERVATION_OBSERVATION_UNPROVEN');};

/**
 * Identifies risk already represented in the latest complete native account
 * context. This grants no order authority and never releases an unobserved or
 * closed reservation; the database still owns transitions and account locking.
 * Caller must load proof/receipts from authenticated provider snapshots.
 */
export function observedAiReservationIds(context:AccountExecutionContext,proof:AiReservationSnapshotProof,trackedOrders:readonly AiReservationTrackedOrder[],now:string):readonly string[] {
  const at=Date.parse(now),matches:{id:string;resources:string[]}[]=[];
  try{
    requireValue(proof?.schema==='ai-reservation-native-snapshot/v1'&&proof.sourceReference&&proof.positionsComplete===true&&proof.ordersComplete===true
      &&proof.customerId&&proof.providerAccountIdentity&&context?.account_id===proof.executionAccountId&&context.user_id===proof.customerId&&context.provider===proof.provider&&context.environment===proof.environment
      &&fresh(proof.observedAt,at,30_000)&&sameTime(context.updated_at,proof.observedAt)&&Array.isArray(proof.positions)&&Array.isArray(context.open_positions));
    // The account risk/capital inputs must already include every native position.
    requireValue(context.open_positions.length===proof.positions.length&&context.exposure.active_position_count===context.open_positions.length);
    for(const p of proof.positions){
      requireValue(p.symbol&&['BUY','SELL'].includes(p.side)&&positive(p.quantity)&&positive(p.entryPrice));
      const c=context.open_positions.filter(c=>c.symbol===p.symbol&&c.side===p.side&&(p.positionId==null||String(c.ticket_or_id)===p.positionId||String(c.ticket_or_id)===p.positionIdentifier));
      requireValue(c.length===1&&near(c[0].quantity,p.quantity)&&near(c[0].entry_price,p.entryPrice)&&finite(c[0].open_risk_amount)&&c[0].open_risk_amount>=0);
    }
    requireValue(near(context.exposure.total_open_risk_usd,context.open_positions.reduce((n,p)=>n+p.open_risk_amount,0)));
  }catch{return [];}
  for(const item of trackedOrders){
    try{
      const r=item.reservation,p=item.executionPlan,m=immutableAiManagement(p);
      requireValue(m&&r&&['SUBMITTED','UNCERTAIN','OBSERVED'].includes(r.state)&&typeof r.decision_id==='string'&&r.decision_id
        &&r.customer_id===proof.customerId&&r.execution_account_id===proof.executionAccountId&&r.execution_plan_id===p.execution_plan_id&&r.decision_id===p.risk_decision?.decision_id
        &&r.signal_id===m!.opportunityId&&p.routing?.account_id===proof.executionAccountId&&p.risk_decision?.account?.customer_id===proof.customerId&&p.provider===proof.provider&&p.routing.environment===proof.environment);
      const source=p.strategy_plan.evidence.strategy_specific.ai_origin.plan,side=p.strategy_plan.decision.action,symbol=p.routing.provider_symbol;
      requireValue(source.provenance.planHash===m!.planHash&&source.id===r.signal_id&&['BUY','SELL'].includes(side));
      let positions:{id:string|null;identifier?:string|null;symbol:string;side:string;quantity:number;entryPrice:number}[]=[],observed:string;
      if(proof.provider==='BINANCE'||proof.provider==='BYBIT'){
        const o=item.cryptoOrder!,raw=o?.raw_exchange_response,j=raw?.ai_monitor,entry=j?.entry_fill;
        requireValue(o&&!item.mt5Truth&&o.customer_id===proof.customerId&&o.account_id===proof.providerAccountIdentity&&proof.executionScopeKey&&o.execution_scope_key===proof.executionScopeKey
          &&String(o.execution_provider).toUpperCase()===proof.provider&&String(o.environment).toUpperCase()===proof.environment
          &&raw.certified_execution_plan_id===p.execution_plan_id&&raw.certified_execution_account_id===proof.executionAccountId&&stableFingerprint(raw.ai_management)===stableFingerprint(m)
          &&j?.schema==='ai-crypto-monitor/v1'&&j.opportunity_id===m!.opportunityId&&j.plan_hash===m!.planHash&&['PROTECTED','TP1_PROTECTED','BREAKEVEN'].includes(j.state)
          &&o.native_protection_verified===true&&entry?.status==='FILLED'&&entry.fill_order_id&&entry.order_id&&near(entry.quantity,p.capital_allocation_plan.allocation.quantity)
          &&positive(entry.price)&&positive(o.remaining_quantity)&&o.remaining_quantity<=entry.quantity&&o.symbol===symbol&&String(o.direction).toUpperCase()===side);
        observed=j.observed_at;requireValue(fresh(entry.observed_at,Date.parse(observed),Math.max(86_400_000,p.ai_management.maxHoldingSeconds*1000)));
        const exits=j.exit_fills??[];
        requireValue(Array.isArray(exits)&&new Set(exits.map((e:Row)=>e.fill_order_id)).size===exits.length
          &&exits.every((e:Row)=>e.fill_order_id&&positive(e.quantity)&&positive(e.price)&&fresh(e.observed_at,Date.parse(proof.observedAt),Math.max(86_400_000,p.ai_management.maxHoldingSeconds*1000)))
          &&Date.parse(entry.observed_at)<=Date.parse(proof.observedAt)&&near(entry.quantity-exits.reduce((n:number,e:Row)=>n+e.quantity,0),o.remaining_quantity));
        positions=[{id:null,symbol,side,quantity:o.remaining_quantity,entryPrice:entry.price}];
      }else{
        const t=item.mt5Truth,e=t?.last_provider_evidence;
        requireValue(t&&!item.cryptoOrder&&t.customer_id===proof.customerId&&t.execution_account_id===proof.executionAccountId&&t.execution_plan_id===p.execution_plan_id
          &&t.mt5_account_id===proof.providerAccountIdentity&&proof.bridgeId&&t.bridge_id===proof.bridgeId&&['PROTECTED','BREAKEVEN','TP1_PROTECTED'].includes(t.lifecycle_state)
          &&e?.execution_plan_id===p.execution_plan_id&&stableFingerprint(e.ai_management)===stableFingerprint(m)&&Array.isArray(e.position_observations)&&e.position_observations.length>0&&Array.isArray(e.children)&&Array.isArray(e.exit_observations)
          &&!e.error_code&&!e.management);
        observed=e.native_observed_at;
        const planned=p.orders.filter((o:Row)=>o.role==='ENTRY_TP1'||o.role==='ENTRY_TP2');
        requireValue(e.children.length===planned.length&&e.children.every((c:Row)=>planned.some((o:Row)=>o.client_order_id===c.client_order_id&&near(o.quantity,c.filled_quantity)&&c.position_id&&positive(c.opened_at)&&c.opened_at*1000<=Date.parse(proof.observedAt))));
        requireValue(new Set(e.exit_observations.map((d:Row)=>String(d.ticket))).size===e.exit_observations.length);
        for(const child of e.children){
          const exits=e.exit_observations.filter((d:Row)=>String(d.position_id)===String(child.position_identifier??child.position_id));
          requireValue(exits.every((d:Row)=>d.ticket&&d.is_exit===true&&positive(d.volume)&&positive(d.price)&&positive(d.time)&&d.time*1000<=Date.parse(proof.observedAt)));
          const live=e.position_observations.filter((o:Row)=>o.position_id===String(child.position_id));
          requireValue(live.length<=1&&near((live[0]?.quantity??0)+exits.reduce((n:number,d:Row)=>n+d.volume,0),child.filled_quantity));
        }
        positions=e.position_observations.map((o:Row)=>{
          const child=e.children.filter((c:Row)=>String(c.position_id)===o.position_id&&String(c.position_identifier??c.position_id)===o.position_identifier);
          requireValue(child.length===1&&o.symbol===symbol&&o.side===side&&positive(o.quantity)&&o.quantity<=child[0].filled_quantity&&positive(o.entry_price));
          return {id:o.position_id,identifier:o.position_identifier,symbol:o.symbol,side:o.side,quantity:o.quantity,entryPrice:o.entry_price};
        });
      }
      // A monitor may re-read an unchanged position just after the account
      // snapshot. Every actual entry/exit above must precede that snapshot.
      requireValue(fresh(observed!,at,60_000));
      const resources:string[]=[];
      for(const position of positions){
        const native=proof.positions.filter(n=>n.symbol===position.symbol&&n.side===position.side&&(position.id===null||n.positionId===position.id&&n.positionIdentifier===position.identifier));
        requireValue(native.length===1&&near(native[0].quantity,position.quantity)&&near(native[0].entryPrice,position.entryPrice));
        resources.push(`${proof.providerAccountIdentity}:${position.symbol}:${position.side}:${position.id??'ONE_WAY'}`);
      }
      requireValue(new Set(resources).size===resources.length);matches.push({id:r.decision_id,resources});
    }catch{/* Keep all unproven reservation amounts in the account envelope. */}
  }
  const counts=new Map<string,number>(),ids=new Map<string,number>();
  for(const match of matches){ids.set(match.id,(ids.get(match.id)??0)+1);for(const key of match.resources)counts.set(key,(counts.get(key)??0)+1);}
  return matches.filter(m=>ids.get(m.id)===1&&m.resources.every(key=>counts.get(key)===1)).map(m=>m.id);
}
