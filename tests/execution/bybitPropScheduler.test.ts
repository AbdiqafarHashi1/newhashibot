import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {BybitExchangeProvider} from '../../v2/execution/adapters/bybit/provider.js';
import {readPropConfig} from '../../v2/execution/prop-native/config.js';
import {initialState,rollRisk,monthlyFloor,target} from '../../v2/execution/prop-native/account-risk.js';
import {HOUR,QUARTER,normalizeKlines,type Exposure,type FrameDecision} from '../../v2/execution/prop-native/market.js';
import {PropScheduler,confirmedBoundary} from '../../v2/execution/prop-native/scheduler.js';
import {wakePropScheduler} from '../../supabase/functions/_shared/prop-scheduler-wakeup.js';
import type {Intent,Journal} from '../../v2/execution/prop-native/reconciliation.js';

const empty=():Exposure=>({equity:25000,available:25000,positions:[],orders:[]});
const start=Date.UTC(2026,10,1);
const rule={mark:100,tick:.1,qtyStep:.001,minQty:.001,minNotional:5,maxQty:100};
const setup={strategy:'G' as const,symbol:'BTCUSDT',side:'long' as const,reference:100,stop:96,riskCap:4};

test('scoped credentials route demo and live to distinct official private hosts and state directories',async()=>{
  assert.equal(readPropConfig({}).dryRun,true);
  assert.equal(readPropConfig({}).environment,'demo');
  assert.throws(()=>readPropConfig({DRY_RUN:'false',BYBIT_API_KEY:'legacy',BYBIT_API_SECRET:'legacy'}),/BYBIT_PROP_API/);
  assert.throws(()=>readPropConfig({DRY_RUN:'False'}));
  const env={DRY_RUN:'false',BYBIT_PROP_API_KEY:'test',BYBIT_PROP_API_SECRET:'test'};
  const demo=readPropConfig(env);
  const live=readPropConfig({...env,BYBIT_PROP_DEMO:'false'});
  assert.notEqual(demo.stateDir,live.stateDir);
  const hosts:string[]=[];
  for (const c of [demo,live]) {
    const p=new BybitExchangeProvider({environment:c.environment,apiKey:c.apiKey,apiSecret:c.apiSecret,
      fetchImpl:async u=>{hosts.push(new URL(String(u)).origin);return Response.json({retCode:0,result:{list:[]}});}});
    await p.request('GET','/v5/account/wallet-balance');
  }
  assert.deepEqual(hosts,['https://api-demo.bybit.com','https://api.bybit.com']);
  assert.throws(()=>initialState(live,{...empty(),equity:30000},start),/INITIAL_BALANCE/);
  assert.equal(initialState(demo,{...empty(),equity:50000},start).equity,25000);
});

test('scanner wake-up uses a dedicated credential and rejects unsafe URLs',async()=>{
  const secret='a-test-wake-key-with-sufficient-length';
  let called=0;
  const fake:typeof fetch=async(url,request)=>{
    called++;
    assert.equal(String(url),'https://prop.example/internal/crypto-prop/tick');
    assert.equal(new Headers(request?.headers).get('x-prop-wake-secret'),secret);
    assert.equal(request?.redirect,'error');
    return new Response(null,{status:202});
  };
  assert.equal(wakePropScheduler(undefined,secret,fake),undefined);
  assert.equal(wakePropScheduler('http://prop.example/internal/crypto-prop/tick',secret,fake),undefined);
  assert.equal(wakePropScheduler('https://prop.example/internal/crypto-prop/tick?foo=1',secret,fake),undefined);
  await wakePropScheduler('https://prop.example/internal/crypto-prop/tick',secret,fake);
  assert.equal(called,1);
});

test('public feed excludes a forming candle and exact boundary uses a finality buffer',()=>{
  assert.equal(confirmedBoundary(start+3_000),start-QUARTER);
  assert.equal(confirmedBoundary(start+5_000),start);
  const bars=normalizeKlines([[String(start),'1','2','1','2','4'],[String(start-QUARTER),'1','2','1','2','4']],start,QUARTER);
  assert.equal(bars.length,1);
  assert.equal(bars[0].t,start-QUARTER);
});

test('monthly reset, house profit floor and static breaker use actual marks',()=>{
  const config=readPropConfig({ACCOUNT_PHASE:'FUNDED_MONTHLY'});
  const account=initialState(config,empty(),start);
  rollRisk(account,25875,start+1000);
  assert.equal(monthlyFloor(account),25250);
  rollRisk(account,25249,start+2000);
  assert.equal(account.monthLocked,true);
  account.resetMonth='2026-11';
  const later=Date.UTC(2026,11,1);
  rollRisk(account,26500,later);
  assert.equal(target(account),26300);
  assert.equal(account.awaitingPayoutMark,true);
  rollRisk(account,25000,later+1000);
  assert.equal(account.awaitingPayoutMark,false);
  rollRisk(account,23490,later+2000);
  assert.equal(account.staticLocked,true);
});

test('scheduler deduplicates closes, sizes an approved G, audits restart, trails and emergency locks',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'prop-scheduler-'));
  try {
    const config=readPropConfig({DRY_RUN:'false',BYBIT_PROP_API_KEY:'fake',BYBIT_PROP_API_SECRET:'fake',
      BYBIT_PROP_STATE_DIR:dir,BYBIT_PROP_SYMBOLS:'BTCUSDT'});
    let now=start+7000,submitted=0,evaluated=0,audits=0,trails=0,closes=0;
    let venue=empty();
    let journal:Journal|null=null;
    const sources={
      exposure:async()=>structuredClone(venue),
      evaluate:async(at:number):Promise<FrameDecision>=>{
        evaluated++;
        return {candidates:evaluated===1?[setup]:[],trails:at%HOUR===0?{BTCUSDT:{direction:'long' as const,supertrend:98}}:{}};
      },
      rule:async()=>rule,leverage:async()=>{},
      execution:()=>({
        submit:async(intent:Intent)=>{
          submitted++;
          assert.equal(intent.strategy,'G');
          assert.ok(intent.takeProfit>intent.reference);
          journal={version:1,intent,status:'protected',repairs:0,alerts:[]};
          venue.positions=[{symbol:intent.symbol,side:intent.side,qty:intent.quantity,entry:intent.reference,
            stop:intent.stopLoss,target:intent.takeProfit,leverage:5,mark:100}];
          return journal;
        },
        audit:async()=>{audits++;return journal;},
        hourly:async()=>{trails++;return journal;},
        flatten:async()=>{
          closes++;
          venue=empty();
          if (journal) journal.status='flat_after_recovery';
          return journal;
        },
      }),
      now:()=>now,
    };
    let scheduler=new PropScheduler(config,sources);
    await Promise.all([scheduler.tick(),scheduler.tick()]);
    assert.equal(submitted,1);
    assert.equal(evaluated,1);
    now+=HOUR;
    scheduler=new PropScheduler(config,sources);
    await scheduler.tick();
    assert.equal(submitted,1);
    assert.ok(audits>0);
    assert.equal(trails,1);
    assert.match((await scheduler.command(1,'/status'))!,/1 active days/);
    assert.match((await scheduler.command(2,'/lock_bot'))!,/Bot locked/);
    assert.equal(closes,1);
    assert.equal(await scheduler.command(2,'/lock_bot'),null);
    now+=HOUR;
    await scheduler.tick();
    const disk=JSON.parse(await readFile(join(config.stateDir,'bot_state.json'),'utf8'));
    assert.equal(disk.manualLocked,true);
    assert.equal(Object.keys(disk.orders).length,0);
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('startup refuses pre-existing exposure without an owned execution journal',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'prop-startup-'));
  try {
    const config=readPropConfig({DRY_RUN:'false',BYBIT_PROP_API_KEY:'fake',BYBIT_PROP_API_SECRET:'fake',BYBIT_PROP_STATE_DIR:dir});
    const scheduler=new PropScheduler(config,{
      now:()=>start+7000,
      exposure:async()=>({...empty(),orders:[{symbol:'BTCUSDT',orderLinkId:'other-bot'}]}),
      evaluate:async()=>assert.fail('must not evaluate with unowned exposure'),
      rule:async()=>assert.fail('no allocation'),leverage:async()=>assert.fail('no exchange writes'),
      execution:()=>assert.fail('no ownership'),
    });
    await assert.rejects(scheduler.tick(),/dedicated and flat/);
  } finally {await rm(dir,{recursive:true,force:true});}
});
