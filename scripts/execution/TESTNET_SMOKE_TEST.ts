import {createHash, randomBytes} from 'node:crypto';
import {BybitExchangeProvider,buildBybitMarketBracket} from '../../v2/execution/adapters/bybit/provider.js';
import {BybitNativeVenue} from '../../v2/execution/prop-native/bybit.js';
import {roundTrigger,withSixR} from '../../v2/execution/prop-native/reconciliation.js';
import {VenueJournal} from '../../v2/execution/prop-native/state.js';
import {NativePropWorker,telegramCriticalRelay} from '../../v2/execution/prop-native/worker.js';

const env=process.env;
const dryRun=env.DRY_RUN!=='false';
const symbol=env.BYBIT_SMOKE_SYMBOL??'BTCUSDT';
const synthetic = withSixR({strategy:'G',symbol,side:'long',quantity:0.001,
  reference:100000,stopLoss:99000,tick:0.1,clientOrderId:'hb-offline-smoke'});

async function smoke() {
  if (dryRun) {
    console.log(JSON.stringify({status:'dry_run',payload:buildBybitMarketBracket(synthetic)},null,2));
    return;
  }
  if (env.TESTNET_SMOKE_TEST!=='1') throw new Error('Explicit TESTNET_SMOKE_TEST=1 is required');
  const environment=env.BYBIT_SMOKE_ENV??'demo';
  if (environment!=='demo' && environment!=='testnet') throw new Error('Mainnet is forbidden for this smoke test');
  const prefix = environment==='demo'?'BYBIT_DEMO':'BYBIT_TESTNET';
  const apiKey=env[prefix+'_API_KEY'], apiSecret=env[prefix+'_API_SECRET'];
  if (!apiKey || !apiSecret) throw new Error(`Missing ${prefix} demo/testnet credentials`);
  if (!/^[A-Z0-9]+USDT$/.test(symbol)) throw new Error('Expected a linear USDT symbol');
  const provider=new BybitExchangeProvider({environment,apiKey,apiSecret});
  const venue=new BybitNativeVenue(provider);
  const binding=createHash('sha256').update(environment+':'+apiKey).digest('hex');
  const journal=new VenueJournal(env.BYBIT_SMOKE_STATE??'.tmp/crypto-prop-venue/bot_state.json',binding);
  const relay=env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ?
    telegramCriticalRelay(env.TELEGRAM_BOT_TOKEN,env.TELEGRAM_CHAT_ID) : undefined;
  const worker=new NativePropWorker(venue,journal,false,relay);
  const saved=await journal.load();
  if (saved) {
    if (env.BYBIT_SMOKE_RESUME!=='1' || saved.intent.symbol!==symbol) {
      throw new Error('An existing journal requires BYBIT_SMOKE_RESUME=1 and matching symbol');
    }
    if (!saved.intent.clientOrderId.startsWith('hb-smoke-')) throw new Error('Journal is not from the demo smoke test');
    // Recovery mode is cleanup only, so a lost acknowledgement cannot cause a second entry.
    await worker.resume();
    const recovered=await worker.flatten('Smoke restart cleanup');
    if (!recovered || !['closed','flat_after_recovery','no_fill'].includes(recovered.status)) {
      throw new Error('Existing smoke position requires venue verification');
    }
    console.log(JSON.stringify({status:'resumed_flat',orderId:saved.intent.clientOrderId}));
    return;
  }

  const [info,prices]=await Promise.all([
    provider.request<{list: {priceFilter:{tickSize:string};lotSizeFilter:{minOrderQty:string;qtyStep:string;minNotionalValue:string}}[]}>(
      'GET','/v5/market/instruments-info',{category:'linear',symbol},AbortSignal.timeout(4000)),
    provider.request<{list: {markPrice:string}[]}>('GET','/v5/market/tickers',{category:'linear',symbol},AbortSignal.timeout(4000)),
  ]);
  const instrument=info.list[0], ticker=prices.list[0];
  if (!instrument || !ticker) throw new Error('Unable to verify instrument and live quote');
  const tick=Number(instrument.priceFilter.tickSize), mark=Number(ticker.markPrice);
  const minQty=Number(instrument.lotSizeFilter.minOrderQty), minNotional=Number(instrument.lotSizeFilter.minNotionalValue);
  const step=Number(instrument.lotSizeFilter.qtyStep);
  if (![tick,mark,minQty,minNotional,step].every(v=>Number.isFinite(v)&&v>0)) throw new Error('Invalid instrument rules');
  const qty=Number(env.BYBIT_SMOKE_QTY);
  if (!Number.isFinite(qty) || qty<minQty || qty*mark<minNotional || qty*mark>1000 ||
      Math.abs(qty/step-Math.round(qty/step))>1e-8) {
    throw new Error('Set BYBIT_SMOKE_QTY to a valid venue size with a maximum $1,000 demo notional');
  }
  const reference=roundTrigger(mark,tick,false);
  const intent=withSixR({
    strategy:'G',symbol,quantity:qty,side:'long',tick,reference,
    stopLoss:reference*.99,clientOrderId:'hb-smoke-'+randomBytes(9).toString('hex'),
  });
  try {
    const result=await worker.submit(intent);
    if (result.status!=='protected') throw new Error(`Expected verified native protection, got ${result.status}`);
    const onDisk=await journal.load();
    if (onDisk?.status!=='protected' || onDisk.intent.clientOrderId!==intent.clientOrderId) {
      throw new Error('Protected entry did not survive journal reload');
    }
    const stop=roundTrigger((intent.stopLoss+reference)/2,tick,false);
    const trailing=await worker.hourly({closedAt:Math.floor(Date.now()/3_600_000)*3_600_000,
      direction:'long',supertrend:stop});
    if (trailing?.status!=='protected' || trailing.intent.stopLoss!==stop ||
        trailing.intent.takeProfit!==intent.takeProfit) {
      throw new Error('Trailing stop and unchanged 6R TP did not confirm');
    }
  } finally {
    // Only the journaled smoke intent can be closed, via reduce-only.
    const cleanup=await worker.flatten('Smoke cleanup',false);
    if (cleanup && !['closed','flat_after_recovery','no_fill'].includes(cleanup.status)) {
      throw new Error('Smoke cleanup is unconfirmed. Inspect the demo account and persisted journal.');
    }
  }
  console.log(JSON.stringify({status:'verified_and_flat',orderId:intent.clientOrderId,environment}));
}

smoke().catch(error=> {
  console.error(error instanceof Error?error.message:'Smoke test failed');
  process.exitCode=1;
});
