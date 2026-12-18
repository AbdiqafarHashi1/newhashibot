/** Opt-in public REST check. No SDK, account, credentials or order endpoints.
 * Do not put network observations into CI or seed production with these results.
 * Run with node --import tsx scripts/check-public-bybit.ts (requires curl).
 */
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {bybitMarketReader,BYBIT_TRADFI,nativeMarket} from '../supabase/functions/_shared/bybit-opportunity-market.ts';
const read:typeof fetch=async url=>{
 const u=new URL(String(url));
 if(u.origin!=='https://api.bybit.com'||!/^\/v5\/market\/(instruments-info|tickers|kline)$/.test(u.pathname))throw Error('PUBLIC_MARKET_ONLY');
 await delay(650);
 const raw=execFileSync('curl',['-q','-sS','--max-time','8','--write-out','\n%{response_code}',u.href],{encoding:'utf8'});
 const split=raw.lastIndexOf('\n');
 return new Response(raw.slice(0,split),{status:Number(raw.slice(split+1))});
};
const reader=bybitMarketReader(read,Date.now);
for(const symbol of ['BTCUSDT',...BYBIT_TRADFI]){
 try{
  const row={symbol,source_symbol:symbol,enabled:true,position:0,market:nativeMarket(symbol)!};
  const closes:Record<string,string>={};
  for(const frame of ['5m','15m','1h','4h'] as const){
   const obs=await reader.load(row,frame);
   if(!obs.observation)throw Error(frame+' '+obs.error);
   closes[frame]=new Date(obs.observation.closedAt).toISOString();
  }
  const {book,daily}=await reader.context(symbol);
  closes['1d']=new Date(daily.at(-1)!.at).toISOString();
  console.log(JSON.stringify({symbol,asOf:new Date(book.at).toISOString(),closes,book}));
 }catch(e){
  console.error(symbol,e instanceof Error?e.message:'Unavailable');process.exitCode=1;
  if(reader.queue.receipt.blockedUntil>Date.now())break;
 }
}
console.log(reader.queue.receipt);
