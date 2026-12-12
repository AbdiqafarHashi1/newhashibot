import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ownerApprovedExecutionReleases} from '../../supabase/functions/_shared/owner-approved-execution-catalog.ts';
import {watchedStrategyCatalog} from '../../supabase/functions/_shared/watched-strategy-catalog.ts';
import {watchedDiscoveryStreams,watchedLifecycleTasks,watchedSourceInstrument} from '../../supabase/functions/_shared/watched-streams.ts';
import {runConditionalWatch} from '../../supabase/functions/_shared/conditional-watch.ts';
import {conditionalCandidates,advanceConditionalSetup,enterConditionalAtOpen,type ConditionalSetup} from '../../supabase/functions/_shared/conditional-signal-service.ts';
import {observeConditionalSymbol,type ConditionalStore} from '../../supabase/functions/_shared/conditional-signal-runtime.ts';
import {watchedMarketContext} from '../../supabase/functions/_shared/watched-market-context.ts';
import {watchWidth,type WatchTimeframe} from '../../supabase/functions/_shared/conditional-contract.ts';
import type {StrategyCandle} from '../../supabase/functions/_shared/professional-strategies.ts';

const t=Date.parse('2026-10-27T00:00:00Z'),w=900000,at=t+114*w,iso=(i:number)=>new Date(t+i*w).toISOString();
function initialRows(source:string):StrategyCandle[]{return Array.from({length:112},(_,i)=>({symbol:'ETHUSDT',market_type:'crypto',timeframe:'15m',open_time:iso(i),open:100+i*.1+(i===111?.2:-.05),high:100+i*.1+.3,low:100+i*.1-.3,close:100+i*.1,volume:100,source,instrument_type:watchedSourceInstrument(source)}));}
function active(source:string,id:string){
 const rows=initialRows(source);let setup=conditionalCandidates('ETHUSDT','15m',rows,t+112*w)[0];assert.ok(setup);
 setup={...setup,id};const risk=setup.trigger-setup.stop;
 const confirm:StrategyCandle={...rows.at(-1)!,open_time:iso(112),open:setup.trigger-risk*.1,high:setup.trigger+risk*.2,low:setup.trigger-risk*.2,close:setup.trigger+risk*.1};
 setup=advanceConditionalSetup(setup,confirm);assert.equal(setup.status,'ARMED');
 setup=enterConditionalAtOpen(setup,{...confirm,open_time:iso(113),open:setup.trigger},t+113*w+1000);assert.equal(setup.status,'ACTIVE');
 return {setup,rows:[...rows,confirm]};
}
function storeFor(saved:ConditionalSetup[]):ConditionalStore{return {
 open:async(symbol,timeframe)=>saved.filter(s=>s.symbol===symbol&&s.timeframe===timeframe&&['WAITING','ARMED','ACTIVE'].includes(s.status)),
 expire:async()=>0,rejected:async()=>{},admit:async()=>{throw Error('MANAGEMENT_MUST_NOT_ADMIT');},
 save:async(s,expected)=>{const i=saved.findIndex(v=>v.id===s.id);if(i<0||saved[i].version!==expected)return false;saved[i]=s;return true;}
};}
function outcomeBars(start:ReturnType<typeof active>,win:boolean):StrategyCandle[]{const s=start.setup,r=s.trigger-s.stop;return [...start.rows,{...start.rows.at(-1)!,open_time:iso(113),open:s.trigger,high:win?s.tp2+r:s.trigger+r*.1,low:win?s.trigger-r*.1:s.stop-r*.1,close:win?s.tp2:s.stop}];}
function contextRows(symbol:string,tf:WatchTimeframe,source:string):StrategyCandle[]{const width=watchWidth(tf),end=Math.floor(at/width)*width;return Array.from({length:110},(_,i)=>({symbol,timeframe:tf,market_type:'crypto',open_time:new Date(end-(110-i)*width).toISOString(),open:100,high:101,low:99,close:100,volume:100,source,instrument_type:watchedSourceInstrument(source)}));}

test('approval revocation preserves the active perpetual exit while discovery switches to Spot',async()=>{
 const approved=ownerApprovedExecutionReleases(),before=watchedStrategyCatalog([],[],undefined,approved),after=watchedStrategyCatalog([],[],undefined,approved.map(r=>({...r,state:'DISABLED'})));
 const stream=(definitions:typeof before)=>watchedDiscoveryStreams(definitions).filter(s=>s.symbol==='ETHUSDT'&&s.tf==='15m');
 assert.equal(stream(before)[0].source,'BINANCE_USDM_KLINES');assert.equal(stream(after)[0].source,'BINANCE_SPOT_KLINES');
 const prior=active('BINANCE_USDM_KLINES','retained-perpetual'),saved=[prior.setup],store=storeFor(saved),exit=outcomeBars(prior,true);
 // The main scanner's new discovery feed cannot mark the old venue DATA_GAP.
 await observeConditionalSymbol(store,'ETHUSDT','15m',exit.map(b=>({...b,source:'BINANCE_SPOT_KLINES',instrument_type:'SPOT'})),at);
 assert.equal(saved[0].status,'ACTIVE');assert.equal(saved[0].lastBar,iso(112));
 const calls=new Map<string,number>(),health:Record<string,unknown>[]=[],assessed:string[]=[];
 const result=await runConditionalWatch({store,streams:stream(after),additionalTasks:watchedLifecycleTasks(saved.map(s=>({symbol:s.symbol,timeframe:s.timeframe,state:s}))),
  discovery:{crypto:true,forex:false},health:async r=>{health.push(r);},
  feed:async(symbol,tf,_now,source)=>{assert.ok(source);const key=`${symbol}:${tf}:${source}`;calls.set(key,(calls.get(key)??0)+1);return {candles:symbol==='ETHUSDT'&&tf==='15m'?exit.map(b=>({...b,source,instrument_type:watchedSourceInstrument(source)})):contextRows(symbol,tf,source)};},
  assess:async({symbol,source,manageOnly,rows,load})=>{assert.ok(source);const [higher,anchor]=await Promise.all([load(symbol,'1h'),load('BTCUSDT','15m')]);assert.ok([...higher.candles,...anchor.candles].every(b=>b.source===source));assessed.push(`${source}:${manageOnly}`);return {setups:[],qualification:()=>false,intelligence:(prefix,time)=>watchedMarketContext(prefix,time,{higher:higher.candles,anchor:anchor.candles})};}
 },at);
 assert.equal(result.streams,2);assert.equal(result.admission.admitted,0);assert.equal(saved[0].status,'CLOSED');assert.ok(saved[0].netR!>0);assert.equal(saved[0].source,'BINANCE_USDM_KLINES');
 assert.deepEqual(assessed.sort(),['BINANCE_SPOT_KLINES:false','BINANCE_USDM_KLINES:true']);assert.equal(calls.size,6);assert.ok([...calls.values()].every(n=>n===1));assert.ok(health.every(r=>r.state==='HEALTHY'));
});

test('Spot and perpetual lifecycles on a shared symbol use separate cached prices and management cannot create a new entry',async()=>{
 const spot=active('BINANCE_SPOT_KLINES','legacy-spot'),perpetual=active('BINANCE_USDM_KLINES','native-perpetual'),saved=[spot.setup,perpetual.setup],store=storeFor(saved);
 const definitions=watchedStrategyCatalog([],[],undefined,ownerApprovedExecutionReleases()),calls:string[]=[];
 const result=await runConditionalWatch({store,streams:watchedDiscoveryStreams(definitions).filter(s=>s.symbol==='ETHUSDT'&&s.tf==='15m'),additionalTasks:watchedLifecycleTasks(saved.map(s=>({symbol:s.symbol,timeframe:s.timeframe,state:s}))),discovery:{crypto:false,forex:false},health:async()=>{},
  feed:async(_symbol,_tf,_now,source)=>{calls.push(source!);return {candles:source==='BINANCE_SPOT_KLINES'?outcomeBars(spot,true):outcomeBars(perpetual,false)};},
  assess:async()=>({setups:[{...spot.setup,id:'must-not-admit',status:'WAITING'}],qualification:()=>false,intelligence:(rows,time)=>watchedMarketContext(rows,time)})
 },at);
 assert.equal(result.streams,2);assert.deepEqual(calls.sort(),['BINANCE_SPOT_KLINES','BINANCE_USDM_KLINES']);assert.equal(result.admission.admitted,0);
 assert.equal(saved[0].status,'CLOSED');assert.ok(saved[0].netR!>0);assert.equal(saved[1].status,'CLOSED');assert.ok(saved[1].netR!<0);
});

test('a missing pinned venue is preserved as unavailable instead of using another venue for an exit',async()=>{
 const prior=active('BINANCE_USDM_KLINES','native-missing'),saved=[prior.setup],health:Record<string,unknown>[]=[];
 await runConditionalWatch({store:storeFor(saved),streams:[],additionalTasks:watchedLifecycleTasks(saved.map(s=>({symbol:s.symbol,timeframe:s.timeframe,state:s}))),discovery:{crypto:false,forex:false},health:async r=>{health.push(r);},feed:async()=>({candles:outcomeBars(prior,true).map(b=>({...b,source:'BINANCE_SPOT_KLINES',instrument_type:'SPOT'}))})},at);
 assert.equal(saved[0].status,'ACTIVE');assert.equal(saved[0].exit,undefined);assert.equal(health[0].state,'FEED_UNAVAILABLE');assert.equal(health[0].error,'WATCH_PINNED_SOURCE_MISMATCH');
 assert.equal(watchedSourceInstrument('BINANCE_KLINES'),'SPOT');assert.equal(watchedSourceInstrument('BINANCE_USDM_PUBLIC_API'),'USDT_PERPETUAL');assert.throws(()=>watchedSourceInstrument('UNRELATED_VENUE'),/UNSUPPORTED_WATCH_CRYPTO_SOURCE/);
});
