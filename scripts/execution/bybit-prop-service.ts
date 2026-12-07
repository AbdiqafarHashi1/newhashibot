import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {BybitExchangeProvider} from '../../v2/execution/adapters/bybit/provider.js';
import {BybitNativeVenue} from '../../v2/execution/prop-native/bybit.js';
import {readPropConfig} from '../../v2/execution/prop-native/config.js';
import {evaluateLive,PropMarket,QUARTER,runPython} from '../../v2/execution/prop-native/market.js';
import {PropScheduler,confirmedBoundary} from '../../v2/execution/prop-native/scheduler.js';
import {DurableJson,VenueJournal} from '../../v2/execution/prop-native/state.js';
import {NativePropWorker,telegramCriticalRelay} from '../../v2/execution/prop-native/worker.js';

const config=readPropConfig(process.env);
const paperPath=join(config.stateDir,'bot_state.json');
const paperControl=new DurableJson<{locked:boolean;updateId:number}>(join(config.stateDir,'paper-control.json'),value=>{
  if (typeof value.locked!=='boolean' || !Number.isSafeInteger(value.updateId)) throw new Error('Invalid dry-run controls');
});
const telegram=config.telegram;

async function send(text:string) {
  if (!telegram) return;
  const response=await fetch(`https://api.telegram.org/bot${telegram.token}/sendMessage`,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(4_000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({chat_id:telegram.chat,text}),
  });
  if (!response.ok || !(await response.json()).ok) throw new Error('Prop Telegram delivery failed');
}

let scheduler:PropScheduler|undefined;
if (!config.dryRun) {
  const provider=new BybitExchangeProvider({apiKey:config.apiKey,apiSecret:config.apiSecret,environment:config.environment});
  const venue=new BybitNativeVenue(provider);
  const market=new PropMarket(provider);
  const relay=telegram?telegramCriticalRelay(telegram.token,telegram.chat):undefined;
  scheduler=new PropScheduler(config,{
    exposure:()=>market.exposure(),evaluate:at=>evaluateLive(market,config.symbols,at),
    rule:symbol=>market.rule(symbol),leverage:symbol=>market.enforceLeverage(symbol),
    execution:id=>new NativePropWorker(venue,new VenueJournal(join(config.stateDir,'orders',id+'.json'),config.binding),false,relay),
    alert:telegram?send:undefined,
  });
}

let busy:Promise<void>|undefined;
let lastFailure=false;
let lastPaperCutoff=0;
let lastPaperAlert=-1;
async function runPaper() {
  if (!config.paperSnapshot) return;
  const control=await paperControl.load();
  if (control?.locked) return;
  const snapshot=JSON.parse(await readFile(config.paperSnapshot,'utf8')) as {start:number;end:number};
  const at=Math.min(confirmedBoundary(Date.now()),snapshot.end-QUARTER);
  if (at<snapshot.start || at===lastPaperCutoff) return;
  await runPython('crypto_prop_paper_worker.py',undefined,[
    '--state',paperPath,'advance',config.paperSnapshot,
    '--account','prop-scheduler-paper','--phase',config.phase,'--as-of-ms',String(at),
    '--symbols',config.symbols.join(','),
  ]);
  const state=JSON.parse(await readFile(paperPath,'utf8')) as {account:{balance:number;sequence:number};alert_sequence:number};
  lastPaperCutoff=at;
  if (state.alert_sequence!==lastPaperAlert) {
    console.log(JSON.stringify({type:'prop-dry-run',closedAt:at,
      equity:state.account.balance,simulatedOrders:state.account.sequence}));
    lastPaperAlert=state.alert_sequence;
  }
}

function trigger() {
  if (!busy) {
    busy=(scheduler?scheduler.tick():runPaper()).then(()=>{lastFailure=false;}).catch(()=>{
      lastFailure=true;
      // Provider responses and credentials never go to shared logs.
      console.error('Isolated Bybit Prop tick blocked. Check the dedicated worker state and account.');
    }).finally(()=>{busy=undefined;});
  }
  return busy;
}
function secureMatch(received:unknown,expected:string) {
  if (typeof received!=='string' || !expected) return false;
  const a=Buffer.from(received),b=Buffer.from(expected);
  return a.length===b.length && timingSafeEqual(a,b);
}
function json(res:ServerResponse,status:number,value:object) {
  res.writeHead(status,{'Content-Type':'application/json'});
  res.end(JSON.stringify(value));
}
async function body(req:IncomingMessage) {
  const parts:Buffer[]=[];
  let n=0;
  for await (const part of req) {
    n+=part.length;
    if (n>65536) throw new Error('Request too large');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

async function paperCommand(updateId:number,command:string) {
  await busy;
  return paperControl.exclusive(async()=>{
    const state=await paperControl.load()??{locked:false,updateId:-1};
    if (updateId<=state.updateId) return null;
    state.updateId=updateId;
    if (command==='/lock_bot') {
      state.locked=true;
      await paperControl.save(state);
      if (config.paperSnapshot) {
        await runPython('crypto_prop_paper_worker.py',undefined,
          ['--state',paperPath,'lock-paper',config.paperSnapshot]).catch(()=>{});
      }
      return 'Paper bot locked. No exchange requests were made.';
    }
    await paperControl.save(state);
    if (command==='/unlock_next_month') {
      const source=JSON.parse(await readFile(paperPath,'utf8'));
      if (!state.locked && source.phase==='FUNDED_MONTHLY' && source.account.cycle.target_at &&
          !source.account.static_locked && !Object.keys(source.account.positions).length) {
        await runPython('crypto_prop_paper_worker.py',{updateId},['--state',paperPath,'schedule-paper-reset']);
        return 'Paper payout reset scheduled for the next UTC month.';
      }
      return 'Paper reset declined. Requires a flat Funded payout lock.';
    }
    try {
      const paper=JSON.parse(await readFile(paperPath,'utf8'));
      return `DRY RUN · ${config.phase} · ${state.locked?'locked':'ready'} · balance $${Number(paper.account.balance).toFixed(2)} · ${paper.account.sequence} simulated orders`;
    } catch {
      return `DRY RUN · ${config.phase} · ${state.locked?'locked':'waiting for a closed-bar snapshot'}`;
    }
  });
}

const server=createServer(async(req,res)=>{
  try {
    if (req.method==='GET' && req.url==='/health') {
      json(res,lastFailure?503:200,{service:'bybit-prop',mode:config.mode,status:lastFailure?'blocked':'running'});
      return;
    }
    if (req.method==='POST' && req.url==='/internal/crypto-prop/tick') {
      if (config.wakeSecret.length<24 || !secureMatch(req.headers['x-prop-wake-secret'],config.wakeSecret)) {
        json(res,403,{error:'forbidden'});return;
      }
      void trigger();
      json(res,202,{accepted:true});return;
    }
    if (req.method==='POST' && req.url==='/telegram/crypto-prop') {
      if (!telegram || !secureMatch(req.headers['x-telegram-bot-api-secret-token'],telegram.webhookSecret)) {
        json(res,403,{error:'forbidden'});return;
      }
      const update=await body(req);
      const command=update.message?.text;
      if (!Number.isSafeInteger(update.update_id) || String(update.message?.from?.id)!==telegram.owner ||
          String(update.message?.chat?.id)!==telegram.chat || !['/status','/lock_bot','/unlock_next_month'].includes(command)) {
        json(res,200,{accepted:false});return;
      }
      const reply=scheduler?await scheduler.command(update.update_id,command):await paperCommand(update.update_id,command);
      if (reply) await send(reply);
      json(res,200,{accepted:!!reply});return;
    }
    json(res,404,{error:'not found'});
  } catch {
    json(res,503,{error:'prop request unavailable'});
  }
});

server.requestTimeout=15_000;
server.listen(config.port,'127.0.0.1',()=>{void trigger();});
const timer=setInterval(()=>{void trigger();},10_000);
function stop() {clearInterval(timer);server.close();}
process.once('SIGTERM',stop);
process.once('SIGINT',stop);
