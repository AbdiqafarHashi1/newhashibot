import assert from 'node:assert/strict';
import test from 'node:test';
import { runVipBatch, settledFunding } from '../../supabase/functions/_shared/vip-engine/runtime.ts';
import { initialState } from '../../supabase/functions/_shared/vip-engine/state_manager.ts';
import { WIDTH, type Timeframe } from '../../supabase/functions/_shared/vip-engine/types.ts';

const at = Date.parse('2025-06-03T12:00:00Z');
const hour = WIDTH['1h'];
const quarter = WIDTH['15m'];

test('USD-M settlement cadence preserves as-of time, rejects stale and alternate cadence, accepts millisecond jitter', () => {
  const symbol = 'BTCUSDT';
  const midnight = at-12*hour;
  const row = (fundingTime:number) => ({symbol, fundingTime, fundingRate:'-0.0004'});
  const settled = [row(midnight+3),row(midnight+8*hour+11)];
  assert.equal(settledFunding(settled,symbol,midnight+8*hour),undefined);
  assert.equal(settledFunding(settled,symbol,at)?.at,midnight+8*hour+11);
  assert.equal(settledFunding(settled,symbol,midnight+16*hour),undefined);
  assert.equal(settledFunding([row(midnight+4*hour),settled[1]],symbol,at),undefined);
  assert.equal(settledFunding([row(midnight-8*hour),settled[1]],symbol,at),undefined);
  assert.equal(settledFunding([row(midnight+5000),settled[1]],symbol,at),undefined);
});

function fixtureFeed(): typeof fetch {
  return async request => {
    const url = new URL(String(request));
    const response = (body:unknown) => Response.json(body);
    if (url.pathname.endsWith('exchangeInfo')) return response({symbols:[
      {symbol:'BTCUSDT',status:'TRADING',contractType:'PERPETUAL',quoteAsset:'USDT'},
    ]});
    if (url.pathname.endsWith('ticker/24hr')) return response([{symbol:'BTCUSDT',quoteVolume:'300000000',closeTime:at}]);
    if (url.pathname.endsWith('fundingRate')) return response([]);
    assert.ok(url.pathname.endsWith('klines'));
    const width = WIDTH[url.searchParams.get('interval') as Timeframe];
    const last = Math.floor(at/width)*width;
    return response(Array.from({length:241},(_,i)=>{
      const t=last-(240-i)*width, c=76+i/10;
      const volume=i===239?350:100;
      return [t,c-.09,c+.04,c-.1,c,volume,t+width-1,volume*c,100,volume/2,volume*c/2,0];
    }));
  };
}

test('the real scanner confirms the same private fixture in isolated shadow and publication arbitration', async () => {
  const id = `vip-v1:CR-3:BTCUSDT:LONG:${at-hour}`;
  const state = initialState();
  state.at = at-quarter;
  state.edge['BTCUSDT:CR-3']=Array.from({length:60},()=>({win:true,r:.85}));
  state.pending[id]={id,symbol:'BTCUSDT',direction:'LONG',channel:'vip_crypto',strategy:'CR-3',
    armedAt:at-hour,observationAt:at-quarter,age:0,public:true,
    projected:{sl:90,tp1:110,tp2:117},params:{buffer:.5,volume:1.5,adx:25,tp1:.85},
    setup:{level:98,entry:99,invalidation:94,rule:'Close above the fixture level'}};
  const packets: any[]=[];
  for (const mode of ['SHADOW','PUBLISH'] as const) {
    const privateRun=mode==='SHADOW';
    const db={
      from(table:string) {
        assert.equal(table,privateRun?'vip_engine_shadow_state':'vip_engine_state');
        return {select:()=>({eq:()=>({single:async()=>({data:{version:7,state},error:null})})})};
      },
      async rpc(name:string,packet:any) {
        assert.equal(name,privateRun?'commit_vip_shadow_batch':'commit_vip_engine_batch');
        packets.push(packet);
        return {data:true,error:null};
      },
    };
    const batch=await runVipBatch(db,{crypto:true,forex:false,mode,now:at+1000,fetcher:fixtureFeed()});
    assert.deepEqual(batch.errors,[]);
    assert.ok(batch.confirmed>=1);
  }
  assert.deepEqual(packets[0],packets[1]);
  const confirmed=packets[0].p_events.find((e:any)=>e.signal_status==='CONFIRMED'&&e.parent_conditional_id===id);
  assert.ok(confirmed && confirmed.sl<confirmed.entry_price && confirmed.tp1>confirmed.entry_price);
});
