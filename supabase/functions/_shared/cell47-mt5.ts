import {cell47VenueQuantity,type planCell47Entry} from './cell47-planner.ts';

export async function prepareCell47Mt5Draft(db:any,account:any,entry:NonNullable<ReturnType<typeof planCell47Entry>>,now:number){
  if(account.provider!=='MT5_PROP')throw Error('CELL47_MT5_ACCOUNT_REQUIRED');
  const broker=await db.from('mt5_accounts').select('id,bridge_id').eq('id',account.provider_account_identity).eq('user_id',account.customer_id).single();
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
  const lots=cell47VenueQuantity(entry.quantity,Number(s.contract_size),Number(s.volume_step),Number(s.volume_min),Number(s.volume_max),entry.runner);
  return {mt5AccountId:broker.data.id,bridgeId:broker.data.bridge_id,canonicalSymbol:terminalSymbol,
    venueSymbol:s.broker_symbol,approvedLotsPreview:lots,quote:price,stopLoss:entry.stop,takeProfit1:entry.takeProfit,
    takeProfit2:entry.runner?0:entry.takeProfit,runnerSymbol:entry.runner?entry.symbol:null};
}
