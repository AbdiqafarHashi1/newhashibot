type Fields=Record<string,unknown>;
const record=(value:unknown):Fields=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Fields:{};
const observedNumber=(value:unknown)=>value===null||value===undefined||typeof value==='boolean'||String(value).trim()===''||!Number.isFinite(Number(value))?null:Number(value);
const providerTime=(value:unknown)=>{
 const timestamp=observedNumber(value);
 if(timestamp===null||timestamp<=0)return null;
 const date=new Date(timestamp);return Number.isFinite(date.getTime())?date.toISOString():null;
};

/** Compact signed-GET financial evidence. Missing fields remain unknown and no
 * position P/L, configured capital or historical snapshot substitutes for them. */
export function providerReadFinancials(provider:'binance'|'bybit',payload:unknown,observedAt:string){
 const root=record(payload);
 const account=provider==='bybit'&&Array.isArray(root.list)&&root.list.length===1?record(root.list[0]):provider==='binance'?root:{};
 const value=(binance:string,bybit:string)=>observedNumber(account[provider==='binance'?binance:bybit]);
 const values={
  balance:value('totalWalletBalance','totalWalletBalance'),
  equity:value('totalMarginBalance','totalEquity'),
  floating_pnl:value('totalUnrealizedProfit','totalPerpUPL'),
  initial_margin:value('totalInitialMargin','totalInitialMargin'),
  maintenance_margin:value('totalMaintMargin','totalMaintenanceMargin'),
  available_balance:value('availableBalance','totalAvailableBalance'),
 };
 const currency=provider==='bybit'?Object.keys(account).length?'USD':null:typeof account.multiAssetsMargin==='boolean'?account.multiAssetsMargin?'USD':'USDT':null;
 const unavailableFields=[...Object.entries(values).filter(([,value])=>value===null).map(([key])=>key),...(currency===null?['currency']:[])];
 return {source:'SIGNED_PROVIDER_GET',source_endpoint:provider==='binance'?'/fapi/v2/account':'/v5/account/wallet-balance',observed_at:observedAt,
  provider_updated_at:provider==='binance'?providerTime(account.updateTime):null,currency,
  currency_basis:currency===null?'UNAVAILABLE':provider==='bybit'?'BYBIT_UNIFIED_ACCOUNT_TOTALS':account.multiAssetsMargin?'BINANCE_MULTI_ASSET_TOTALS':'BINANCE_USDT_ACCOUNT_TOTALS',
  ...values,availability:unavailableFields.length===0?'COMPLETE':Object.values(values).some(value=>value!==null)?'PARTIAL':'UNAVAILABLE',unavailable_fields:unavailableFields};
}
