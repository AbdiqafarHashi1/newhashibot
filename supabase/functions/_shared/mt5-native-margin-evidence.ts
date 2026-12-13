/** Authenticated bridge receipt only; admission must also join the latest native account snapshot. */
export function boundMt5MarginEvidence(value:unknown,scope:{accountId:string;bridgeId:string;server:string;symbol:string},now:string):Record<string,unknown>|null {
  if(value==null)return null;
  if(typeof value!=='object'||Array.isArray(value))throw Error('MT5_NATIVE_MARGIN_EVIDENCE_INVALID');
  const v=value as Record<string,unknown>,positive=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)&&x>0;
  const nonnegative=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
  const observed=Date.parse(String(v.observed_at??'')),tick=Date.parse(String(v.tick_at??'')),at=Date.parse(now);
  if(v.schema!=='mt5-native-margin/v1'||typeof v.evidence_id!=='string'||!(/^[a-f0-9]{64}$/).test(v.evidence_id)
    ||!scope.accountId||!scope.bridgeId||!scope.server||v.account_server!==scope.server||v.broker_symbol!==scope.symbol
    ||typeof v.account_login!=='string'||!(/^[1-9][0-9]*$/).test(v.account_login)||typeof v.account_currency!=='string'||!(/^[A-Z0-9]{2,12}$/).test(v.account_currency)
    ||!positive(v.leverage)||!positive(v.reference_volume)||!positive(v.bid)||!positive(v.ask)||Number(v.ask)<Number(v.bid)||!nonnegative(v.buy_margin)||!nonnegative(v.sell_margin)
    ||!Number.isFinite(at)||!Number.isFinite(observed)||!Number.isFinite(tick)||at-observed>60_000||observed-at>5_000||observed-tick>60_000||tick-observed>5_000)throw Error('MT5_NATIVE_MARGIN_EVIDENCE_INVALID');
  return {schema:v.schema,evidence_id:v.evidence_id,account_id:scope.accountId,bridge_id:scope.bridgeId,account_login:v.account_login,account_server:v.account_server,
    account_currency:v.account_currency,leverage:v.leverage,broker_symbol:v.broker_symbol,reference_volume:v.reference_volume,bid:v.bid,ask:v.ask,
    buy_margin:v.buy_margin,sell_margin:v.sell_margin,observed_at:v.observed_at,tick_at:v.tick_at,received_at:now};
}
