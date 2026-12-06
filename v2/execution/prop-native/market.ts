import {execFile} from 'node:child_process';
import {resolve} from 'node:path';
import {BybitExchangeProvider} from '../adapters/bybit/provider.js';

export const QUARTER=900_000, HOUR=3_600_000, DAY=86_400_000;
type Row=Record<string,unknown>;
type Candle={t:number;o:number;h:number;l:number;c:number;v:number};
export type Setup={strategy:'E'|'G';symbol:string;side:'long'|'short';reference:number;stop:number;riskCap:number|null};
export type FrameDecision={candidates:Setup[];trails:Record<string,{direction:'long'|'short';supertrend:number}>};
export type MarketRule={mark:number;tick:number;qtyStep:number;minQty:number;minNotional:number;maxQty:number};
export type VenuePosition={symbol:string;side:'long'|'short';qty:number;stop:number;target:number;mark:number;entry:number;leverage:number};
export type Exposure={equity:number;available:number;positions:VenuePosition[];orders:Row[]};

function numeric(value: unknown, field:string, allowZero=false) {
  const v=Number(value);
  if (value===undefined || value===null || value==='' || !Number.isFinite(v) || (allowZero?v<0:v<=0)) {
    throw new Error(`Invalid Bybit ${field}`);
  }
  return v;
}
export function normalizeKlines(list: string[][], at:number, width:number): Candle[] {
  return list.map(([t,o,h,l,c,v])=>({t:Number(t),o:Number(o),h:Number(h),l:Number(l),c:Number(c),v:Number(v)}))
    .filter(b=>b.t+width<=at).sort((a,b)=>a.t-b.t);
}

export class PropMarket {
  private ruleCache=new Map<string,{expires:number;rule:Omit<MarketRule,'mark'>}>();
  constructor(private provider:BybitExchangeProvider,private transport:typeof fetch=fetch) {}

  private async publicRead<T>(path:string, params:Record<string,string>) {
    // Demo and live share mainnet public market data. Private account calls use the configured provider.
    const url=new URL(`https://api.bybit.com/v5/market/${path}`);
    url.search=new URLSearchParams({category:'linear',...params}).toString();
    const response=await this.transport(url,{signal:AbortSignal.timeout(5_000),redirect:'error'});
    const result=await response.json() as {retCode:number;result:T};
    if (!response.ok || result.retCode!==0) throw new Error(`Bybit public ${path} unavailable`);
    return result.result;
  }

  async candles(symbols:string[],at:number) {
    const frames:Record<string,Record<string,Candle[]>>={};
    for (const symbol of symbols) {
      const rows=await Promise.all(([
        ['15m','15',QUARTER],['1h','60',HOUR],['4h','240',4*HOUR],
      ] as const).map(async ([name,interval,width])=>{
        const {list}=await this.publicRead<{list:string[][]}>('kline',{symbol,interval,limit:'301',end:String(at)});
        return [name,normalizeKlines(list,at,width)] as const;
      }));
      frames[symbol]=Object.fromEntries(rows);
    }
    return frames;
  }

  async rule(symbol:string):Promise<MarketRule> {
    const current=await this.publicRead<{list:Row[]}>('tickers',{symbol});
    const quote=current.list.find(x=>x.symbol===symbol);
    const mark=numeric(quote?.markPrice,'markPrice');
    const cached=this.ruleCache.get(symbol);
    if (cached && cached.expires>Date.now()) return {...cached.rule,mark};
    const {list}=await this.publicRead<{list:Row[]}>('instruments-info',{symbol});
    const contract=list.find(x=>x.symbol===symbol);
    if (contract?.contractType!=='LinearPerpetual' || contract.settleCoin!=='USDT' || contract.status!=='Trading') {
      throw new Error('Expected a tradeable linear USDT perpetual');
    }
    const lot=contract.lotSizeFilter as Row, price=contract.priceFilter as Row;
    const rule={tick:numeric(price?.tickSize,'tick'),qtyStep:numeric(lot?.qtyStep,'step'),
      minQty:numeric(lot?.minOrderQty,'minimum quantity'),minNotional:numeric(lot?.minNotionalValue,'minimum notional'),
      maxQty:numeric(lot?.maxMktOrderQty,'maximum market quantity')};
    this.ruleCache.set(symbol,{expires:Date.now()+3_600_000,rule});
    return {...rule,mark};
  }

  private async fullList(path:string,params:Row) {
    const rows:Row[]=[];
    let cursor:string|undefined;
    for (let page=0;page<10;page++) {
      const r=await this.provider.request<{list:Row[];nextPageCursor?:string}>('GET',path,
        {...params,limit:50,cursor},AbortSignal.timeout(5_000));
      if (!Array.isArray(r.list)) throw new Error('Incomplete Bybit account inventory');
      rows.push(...r.list);
      cursor=r.nextPageCursor;
      if (!cursor) return rows;
    }
    throw new Error('Bybit account inventory exceeded reconciliation capacity');
  }

  async exposure():Promise<Exposure> {
    const [wallet,raw,orders,stops]=await Promise.all([
      this.provider.request<{list:Row[]}>('GET','/v5/account/wallet-balance',{accountType:'UNIFIED'},AbortSignal.timeout(5000)),
      this.fullList('/v5/position/list',{category:'linear',settleCoin:'USDT'}),
      this.fullList('/v5/order/realtime',{category:'linear',settleCoin:'USDT',openOnly:0,orderFilter:'Order'}),
      this.fullList('/v5/order/realtime',{category:'linear',settleCoin:'USDT',openOnly:0,orderFilter:'StopOrder'}),
    ]);
    if (wallet.list.length!==1) throw new Error('Expected a single dedicated unified account');
    const account=wallet.list[0];
    const coins=account.coin as Row[];
    if (!Array.isArray(coins) || coins.some(c=>c.coin!=='USDT' && Number(c.equity)!==0) ||
        !coins.some(c=>c.coin==='USDT')) throw new Error('Prop worker requires USDT-only collateral');
    const positions=raw.filter(p=>Number(p.size)!==0).map(p=>{
      if (Number(p.positionIdx)!==0 || !['Buy','Sell'].includes(String(p.side))) throw new Error('Unexpected position mode');
      return {symbol:String(p.symbol),side:p.side==='Buy'?'long' as const:'short' as const,
        qty:numeric(p.size,'position size'),mark:numeric(p.markPrice,'position mark'),
        entry:numeric(p.avgPrice,'position entry'),leverage:numeric(p.leverage,'position leverage'),
        stop:Number(p.stopLoss)||0,target:Number(p.takeProfit)||0};
    });
    const equity=Number(account.totalEquity), available=Number(account.totalAvailableBalance);
    if (!Number.isFinite(equity) || !Number.isFinite(available) ||
        account.totalEquity==='' || account.totalAvailableBalance==='') throw new Error('Incomplete equity evidence');
    return {equity,available:Math.max(0,available),positions,orders:[...orders,...stops]};
  }

  async enforceLeverage(symbol:string) {
    const result=await this.provider.request<{list:Row[]}>('GET','/v5/position/list',
      {category:'linear',symbol},AbortSignal.timeout(4_000));
    if (!result.list.length || result.list.some(row=>Number(row.positionIdx)!==0 || Number(row.size)!==0)) {
      throw new Error('Expected a flat one-way position before leverage selection');
    }
    if (result.list.every(row=>Number(row.leverage)===5)) return;
    await this.provider.request('POST','/v5/position/set-leverage',
      {category:'linear',symbol,buyLeverage:'5',sellLeverage:'5'},AbortSignal.timeout(4_000));
  }
}

export function runPython(script:string,input:unknown,args:string[]=[]):Promise<string> {
  return new Promise((resolveResult,reject)=>{
    const child=execFile('python3',[resolve('scripts/research/mission1',script),...args],
      {timeout:20_000,maxBuffer:4_000_000},(error,out)=>error?reject(new Error(`Prop helper ${script} failed`)):resolveResult(out));
    child.stdin?.on('error',()=>{ /* child error is handled by execFile */ });
    child.stdin?.end(input===undefined?undefined:JSON.stringify(input));
  });
}

export async function evaluateLive(market:PropMarket,symbols:string[],at:number):Promise<FrameDecision> {
  const frames=await market.candles(symbols,at);
  return JSON.parse(await runPython('crypto_prop_scheduler_signals.py',{closedAt:at,frames})) as FrameDecision;
}
