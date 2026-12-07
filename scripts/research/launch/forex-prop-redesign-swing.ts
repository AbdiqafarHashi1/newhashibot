import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { replayPropCohort } from '../../../supabase/functions/_shared/historical-prop-campaign.ts';
import { createStrategyPlan } from '../../../supabase/functions/_shared/strategy-plan.ts';
import { calculateActiveIndicators } from '../../../supabase/functions/_shared/active-validation-runtime.ts';
import type { ConditionalSetup } from '../../../supabase/functions/_shared/conditional-signal-service.ts';
import type { HistoricalExecutionSpec } from '../../../supabase/functions/_shared/historical-account-ledger.ts';
import type { LegacyStrategyResult, StrategyCandle, StrategyDefinition } from '../../../supabase/functions/_shared/professional-strategies.ts';

const ROOT = '.tmp/prop-redesign';
const OUT = 'docs/research/forex-prop-redesign-20261207/swing-receipt.json.gz';
const END = Date.parse('2026-11-01');
const M5 = 300_000;
const H = 12 * M5;
const PROGRAM = 'Europe/London';
const SYMBOLS = ['GBPUSD','EURUSD','USDJPY','XAUUSD'];
const BREAK = 'research.prop-session-channel';
const PULL = 'research.prop-daily-ema-retest';
const IDS = [BREAK,PULL];
const sha = (raw: Buffer) => createHash('sha256').update(raw).digest('hex');
const clock = new Intl.DateTimeFormat('en-CA',{timeZone:PROGRAM,year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
type Quote = ReturnType<typeof loadData>['quotes'];
type Signal = {at:number;setup:ConditionalSetup};
type Profile = 'FULL' | 'PARTIAL';

function local(at:number) {
  const [year,month,day,hour,min] = clock.format(at).match(/\d+/g)!.map(Number);
  return {date:year*10000+month*100+day, minute:60*hour+min};
}

function loadData() {
  const quotes = new Map<number, StrategyCandle[]>(), series = new Map<string,StrategyCandle[]>(), sources = [];
  for (const symbol of SYMBOLS) for (let number=4;number<=10;number++) {
    const month = '2026-'+String(number).padStart(2,'0');
    const base = symbol!=='EURUSD'&&number<=5?'.tmp/forex-prop-apr-may':ROOT+'/'+symbol;
    const stem = base+'/'+symbol+'-5m-'+month;
    const raw=readFileSync(stem+'.json'), manifest=JSON.parse(readFileSync(stem+'.manifest.json','utf8'));
    const rows=JSON.parse(raw.toString()) as StrategyCandle[];
    if(rows.length!==manifest.rows||manifest.rowsSha256!==sha(raw)||manifest.symbol!==symbol||
       manifest.month!==month||manifest.source!=='EXNESS_BROKER_BID_ASK')throw Error('SOURCE_MISMATCH:'+stem);
    sources.push(manifest);
    const candles=series.get(symbol)??[];
    for(const r of rows) {
      const at=Date.parse(r.open_time);
      const list=quotes.get(at)??[];
      if(r.symbol!==symbol||r.source!==manifest.source||!Number.isFinite(at)||list.some(row=>row.symbol===symbol))
        throw Error('BAR_IDENTITY:'+stem);
      list.push(r);
      quotes.set(at,list);
      candles.push(r);
    }
    series.set(symbol,candles);
  }
  return {quotes,series,sources};
}

function consecutive(rows:StrategyCandle[], at:number, count:number) {
  return rows.length===count && rows.every((bar,i)=>Date.parse(bar.open_time)===at+i*M5);
}

function hour(rows:StrategyCandle[], at:number): StrategyCandle {
  return {...rows[0],timeframe:'1h',open_time:new Date(at).toISOString(),
    high:Math.max(...rows.map(b=>b.high)), low:Math.min(...rows.map(b=>b.low)),
    close:rows.at(-1)!.close,volume:rows.reduce((v,b)=>v+b.volume,0),
    ask_high:Math.max(...rows.map(b=>b.ask_high!)),ask_low:Math.min(...rows.map(b=>b.ask_low!)),
    ask_close:rows.at(-1)!.ask_close};
}

function signal(id:string,bar:StrategyCandle,history:StrategyCandle[],at:number,side:1|-1,distance:number,mode:Profile): Signal {
  const entry=bar.close, stop=entry-side*distance, tp1=entry+side*distance*(mode==='FULL'?2.5:1);
  const target=entry+side*distance*(mode==='FULL'?2.5:3), when=new Date(at).toISOString();
  const dir=side===1?'buy':'sell';
  const d:StrategyDefinition={id,legacyName:id,version:'1.0.0',market:'forex',lifecycle:'RESEARCH',
    publicationMode:'SHADOW',certification:'RESEARCH',config:{strategy_name:id,enabled:false,min_score:80,
      min_rr:1.5,max_bars_in_trade:168,allowed_symbols:[bar.symbol],allowed_timeframes:['1h'],params:{}},
    evaluate:()=>{throw Error('RESEARCH_GEOMETRY_ONLY');}};
  const geometry:LegacyStrategyResult={status:'candidate',direction:dir,entry_low:entry,entry_high:entry,stop_loss:stop,
    tp1,tp2:target,risk_reward:mode==='FULL'?2.5:3,confidence_score:85,grade:'A',reason:id,rejection_reason:'',score_breakdown:{}};
  const plan=createStrategyPlan(d,{symbol:bar.symbol,market:'forex',timeframe:'1h',evaluated_at:when,
    candles:history,indicators:calculateActiveIndicators(history)},geometry);
  const setupId=[id,bar.symbol,at,side,mode].join(':');
  return {at,setup:{id:setupId,strategy:id,variant:id,symbol:bar.symbol,market:'forex',timeframe:'1h',track:'SWING',
    side:dir,policy:'prop-redesign-research',sourceClose:when,source:bar.source,trigger:entry,fill:entry,fillAt:when,
    stop,tp1,tp2:target,expiresAt:new Date(at+M5).toISOString(),holdBars:168,score:85,reason:id,status:'ACTIVE',
    version:1,lastBar:bar.open_time,
    origin:{configuration:d.config,version:d.version,plan,thesis:{family:'TREND',boundary:stop,minimumVolumeRatio:0,
      maximumRangeAtr:3,sessions:[],higherRequired:false,maximumCostR:.4}},
    management:{partialFraction:mode==='PARTIAL'?.5:0,breakEvenAfterTp1:mode==='PARTIAL',maximumChaseR:.20},
    entryDecision:{schema:'entry-decision/v1',kind:'IMMEDIATE_CONFIRMED',opportunityId:setupId,strategyVersion:d.version,
      evaluatedAt:when,dataClose:when,reasons:[],netRewardRisk:geometry.risk_reward,
      authorizationScope:'RESEARCH',confirmation:'COMPLETE',executionEligible:false}}};
}

function entries(series:Map<string,StrategyCandle[]>,quotes:Quote) {
  const variants:Record<Profile,Signal[]>={FULL:[],PARTIAL:[]};
  for(const [symbol,rows] of series) {
    const daily:{date:number;high:number;low:number;close:number;fast:number;slow:number}[]=[];
    const reference:StrategyCandle[]=[];
    let marketDate=0, session:StrategyCandle[]=[];
    const entered=new Set<string>();
    for(let i=0;i<rows.length;i++) {
      const bar=rows[i], t=Date.parse(bar.open_time), stamp=local(t);
      if(stamp.date!==marketDate) {
        marketDate=stamp.date;
        session=[];
        entered.clear();
      }
      const minute=stamp.minute+5, at=t+M5;
      if(stamp.minute>=420&&stamp.minute<960)session.push(bar);
      if([480,720,960].includes(minute)&&consecutive(rows.slice(i-11,i+1),at-H,12)) {
        const current=hour(rows.slice(i-11,i+1),at-H);
        const previousRows=rows.slice(i-23,i-11);
        const previous=consecutive(previousRows,at-2*H,12)?hour(previousRows,at-2*H):null;
        for(let offset=12;offset>=1;offset--){
          const start=i-offset*12+1,end=start+12;
          if(start<0)continue;
          const segment=rows.slice(start,end), ticks=Date.parse(segment[0].open_time);
          if(consecutive(segment,ticks,12)&&(!reference.length||Date.parse(reference.at(-1)!.open_time)<ticks))
            reference.push(hour(segment,ticks));
        }
        if(previous&&daily.length>=10&&reference.length>=15&&quotes.get(at)?.some(q=>q.symbol===symbol)) {
          const last=daily.at(-1)!, pre=daily.at(-2)!, recent=daily.slice(-5);
          const upper=Math.max(...recent.map(d=>d.high)),lower=Math.min(...recent.map(d=>d.low));
          const volatility=daily.slice(-10).reduce((sum,d)=>sum+d.high-d.low,0)/10;
          const body=current.close-current.open;
          const breaks=Math.abs(body)<.5*(current.high-current.low)?0:
            current.close>upper&&previous.close<=upper?1:current.close<lower&&previous.close>=lower?-1:0;
          const pull=daily.length<21?0:
            last.fast>last.slow&&last.low<=pre.fast&&last.close<pre.close&&current.close>previous.high?1:
            last.fast<last.slow&&last.high>=pre.fast&&last.close>pre.close&&current.close<previous.low?-1:0;
          for(const [id,side] of [[BREAK,breaks],[PULL,pull]] as const) {
            if(!side||entered.has(id)||side*body<=0||volatility<=0)continue;
            const edge=side===1?current.low:current.high;
            const distance=Math.max(side*(current.close-edge),.45*volatility);
            if(distance>1.25*volatility)continue;
            entered.add(id);
            for(const mode of ['FULL','PARTIAL'] as const)
              variants[mode].push(signal(id,current,reference.slice(-63),at,side,distance,mode));
          }
        }
      }
      // The 16:00 decision sees the prior daily context only.
      if(minute===960&&consecutive(session,at-540*60_000,108)) {
        const close=session.at(-1)!.close, old=daily.at(-1);
        daily.push({date:marketDate,high:Math.max(...session.map(b=>b.high)),low:Math.min(...session.map(b=>b.low)),close,
          fast:old?old.fast+2*(close-old.fast)/9:close,slow:old?old.slow+2*(close-old.slow)/22:close});
      }
    }
  }
  return variants;
}

function businessDaysAfter(at:number, count:number) {
  const day=new Date(at);
  while(count>0){day.setUTCDate(day.getUTCDate()+1);if(day.getUTCDay()>=1&&day.getUTCDay()<=5)count--;}
  return day.getTime();
}

function main() {
  const {series,quotes,sources}=loadData(), variants=entries(series,quotes);
  const specs:HistoricalExecutionSpec[]=SYMBOLS.map(symbol=>({
    symbol,contractSize:symbol==='XAUUSD'?100:100000,tickSize:symbol==='XAUUSD'?.01:symbol==='USDJPY'?.001:.00001,
    quantityStep:.01,minimumQuantity:.01,minimumNotional:0,leverage:30,commissionPerQuantityPerSide:3.5,
    feeBpsPerSide:0,spreadBps:0,slippageBps:.5,minimumStopDistance:symbol==='XAUUSD'?.02:symbol==='USDJPY'?.002:.00002,
    allowShort:true,provenance:{kind:'DOCUMENTED_ASSUMPTION',source:'Exness M5 quote reference and prior Prop cost model',
      limitations:['Historical quotes and modeled fees are not actual MT5 fills']}}));
  const results=[];
  for(const mode of ['FULL','PARTIAL'] as const){
    const arms={FX_BREAK:variants[mode].filter(s=>s.setup.symbol!=='XAUUSD'&&s.setup.strategy===BREAK),
      FX_PULL:variants[mode].filter(s=>s.setup.symbol!=='XAUUSD'&&s.setup.strategy===PULL),
      FX_PAIR:variants[mode].filter(s=>s.setup.symbol!=='XAUUSD'),FX_GOLD:variants[mode]};
    for(const [arm,signals] of Object.entries(arms)){
      const ordered=signals.sort((a,b)=>a.at-b.at||a.setup.strategy.localeCompare(b.setup.strategy)||a.setup.symbol.localeCompare(b.setup.symbol));
      const phases: [string,number,number,'CHALLENGE'|'FUNDED'][]=[];
      for(let m=7;m<=10;m++){
        const start=Date.UTC(2026,m-1,1), end=Date.UTC(2026,m,1);
        phases.push(['TRANSFER_CHALLENGE',start,END,'CHALLENGE'],['TRANSFER_FUNDED_MONTH',start,end,'FUNDED']);
      }
      phases.push(['DEVELOPMENT_CHALLENGE',Date.UTC(2026,3,1),Date.UTC(2026,6,1),'CHALLENGE'],
        ['TRANSFER_FUNDED_CONTINUOUS',Date.UTC(2026,6,1),END,'FUNDED']);
      for(const [scope,start,end,initialPhase] of phases) for(const [riskPct,fundedRiskPct] of [[.5,.25],[.8,.5]]) for(
        const sensitivity of initialPhase==='CHALLENGE'?[false,true]:[false]){
        const r=replayPropCohort({bundleId:arm,maximumPositions:2,initialPhase,capital:25000,
          riskPct,fundedRiskPct,start,end,costScale:1.5,phaseDelayHours:24,signals:ordered,
          specs,bars:quotes,inspectPayout:true,
          ...(sensitivity?{challengeTargetPct:8 as const,evaluationMinimumDays:5 as const,firstRewardWaitDays:21 as const}:{})});
        const reward = r.payoutAnalysis?.firstRequestCandidate;
        const estimated = reward?businessDaysAfter(reward.at,4):null;
        const monthly=Object.fromEntries(Object.entries(r.fundedDaily).map(([day, snapshot])=>[
          day.slice(0,7),{day,...snapshot}
        ]));
        const {fundedDaily:_fundedDaily,...record}=r;
        results.push({scope,mode,program:sensitivity?'8_5_NUMERICAL':'FTMO_SWING',...record,fundedMonthEndObservations:monthly,
          estimatedFirstCashAt:estimated,firstCashDays:estimated!==null&&estimated<end?(estimated-start)/86400000:null});
      }
    }
  }
  writeFileSync(OUT,gzipSync(JSON.stringify({schema:'forex-prop-swing-redesign/v1',sources,specs,signals:Object.fromEntries(
    Object.entries(variants).map(([mode,sigs])=>[mode,Object.fromEntries(IDS.map(id=>[id,sigs.filter(s=>s.setup.strategy===id).length]))])),
    results},null,2)+'\n'));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main();
