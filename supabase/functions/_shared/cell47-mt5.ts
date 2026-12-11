import {createMt5EntryCommand} from './mt5-phase-e-execution.ts';
import type {Cell47Symbol} from './cell47-profile.ts';
import {cell47Mt5QuoteQuantity,type planCell47Entry} from './cell47-planner.ts';

export async function prepareCell47Mt5Draft(db:any,account:any,entry:NonNullable<ReturnType<typeof planCell47Entry>>,now:number){
  if(account.provider!=='MT5_PROP')throw Error('CELL47_MT5_ACCOUNT_REQUIRED');
  const broker=await db.from('mt5_accounts').select('id,bridge_id,operational,execution_enabled,provider_health,last_heartbeat_at').eq('id',account.provider_account_identity).eq('user_id',account.customer_id).single();
  if(broker.error||!broker.data?.bridge_id)throw Error('CELL47_PAIRED_MT5_TERMINAL_REQUIRED');
  // Terminal mapping owns broker suffixes. No inferred instrument spec.
  const terminalSymbol=entry.symbol.replace(/USDT$/,'USD');
  const [spec,quote]=await Promise.all([
    db.from('mt5_symbol_specs').select('*').eq('account_id',broker.data.id).eq('canonical_symbol',terminalSymbol).maybeSingle(),
    db.from('mt5_market_data_latest').select('*').eq('account_id',broker.data.id).eq('owner_id',account.customer_id)
      .eq('bridge_id',broker.data.bridge_id).eq('canonical_symbol',terminalSymbol).maybeSingle(),
  ]);
  const s=spec.data,m=quote.data,observed=Date.parse(m?.last_update_at??'');
  if(spec.error||quote.error||!s||!m||!m.market_open||m.stale||m.broker_symbol!==s.broker_symbol||!(now-observed>=0&&now-observed<=30_000))
    throw Error('CELL47_MT5_SPEC_AND_QUOTE_REQUIRED');
  const price=Number(entry.side===1?m.ask:m.bid),bid=Number(m.bid),ask=Number(m.ask);
  if(!(ask>=bid&&bid>0)||Math.abs(price/entry.reference-1)>.0035||(ask-bid)/entry.reference>.0035)
    throw Error('CELL47_MT5_BASIS_SPREAD_GUARD');
  if(s.account_currency!=='USD')throw Error('CELL47_MT5_QUOTE_RISK_EVIDENCE_REQUIRED');
  const lots=cell47Mt5QuoteQuantity(entry,price,Number(s.contract_size),Number(s.tick_size),Number(s.tick_value),Number(s.volume_step),Number(s.volume_min),Number(s.volume_max));
  return {mt5AccountId:broker.data.id,bridgeId:broker.data.bridge_id,canonicalSymbol:terminalSymbol,
    venueSymbol:s.broker_symbol,terminal:broker.data,fillPolicy:s.fill_policies?.includes('fok')?'FOK':'IOC',approvedLotsPreview:lots,quote:price,stopLoss:entry.stop,takeProfit1:entry.takeProfit,
    takeProfit2:entry.runner?0:entry.takeProfit,runnerSymbol:entry.runner?entry.symbol:null};
}

export function certifyCell47Mt5Entry(account:any,item:any,draft:Awaited<ReturnType<typeof prepareCell47Mt5Draft>>,
 entry:NonNullable<ReturnType<typeof planCell47Entry>>,equity:number,now:number,liveAuthorized=false){
 const at=new Date(now).toISOString(),id='cell47:'+item.id,side=entry.side===1?'BUY':'SELL',terminal=draft.terminal;
 const stop=Number(draft.stopLoss),target=Number(draft.takeProfit1),lots=draft.approvedLotsPreview;
 if(!(entry.side*(draft.quote-stop)>0&&entry.side*(target-draft.quote)>0))throw Error('CELL47_MT5_PROTECTION_GEOMETRY');
 return createMt5EntryCommand({
  lineage:{decisionId:id,intentId:id,signalId:item.id,customerId:account.customer_id,executionAccountId:account.id,
   immutableAccountIdentity:account.immutable_identity,provider:'MT5_PROP',decision:'ALLOW',policyProfileId:account.policy_profile_id,
   policyVersion:account.policy_version,brainVersion:'cell47/v1',authorizedRiskPct:entry.risk*100,approvedQuantity:lots,evaluatedAt:at},
  route:{provider:'MT5_PROP',executionAccountId:account.id,mt5AccountId:draft.mt5AccountId,customerId:account.customer_id,
   immutableAccountIdentity:account.immutable_identity,bridgeId:draft.bridgeId,assignedBridgeId:draft.bridgeId,accountMode:account.account_mode,
   environment:String(account.environment).toUpperCase() as 'DEMO'|'LIVE',liveAuthorized,executionEnabled:account.enabled===true&&account.execution_enabled===true&&terminal.execution_enabled===true,
   operational:terminal.operational===true,providerHealth:String(terminal.provider_health).toUpperCase() as 'HEALTHY'|'DEGRADED'|'UNHEALTHY',lastHeartbeatAt:terminal.last_heartbeat_at},
  executionPlanId:id,deterministicOrderId:id,symbol:draft.venueSymbol,side,stopLoss:stop,
  takeProfit1:target,takeProfit2:draft.takeProfit2,now:at,maximumIntentAgeMs:120000,
  authorizedRiskAmount:Math.floor(equity*entry.risk*100)/100,cell47Symbol:entry.symbol as Cell47Symbol,
  ...(entry.runner?{cell47RunnerSymbol:entry.symbol as Cell47Symbol}:{}),
  nativeChildOrders:[{role:'ENTRY_TP2',action:'market',symbol:draft.venueSymbol,side,quantity:lots,sl:stop,tp:draft.takeProfit2,
   client_order_id:id,fill_policy:draft.fillPolicy}],
 });
}
