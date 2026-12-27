import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStrategyContextInput, validateStrategyContextInput, validateStrategyContextResponse,
  generateStrategyContext, reviewStrategyCandidate, STRATEGY_CONTEXT_RESPONSE_SCHEMA,
  STRATEGY_CONTEXT_MAX_DRIFT_ATR, type StrategyContextInput, type StrategyContextResponse,
} from '../../supabase/functions/_shared/strategy-gpt-context.ts';
import { discoverStrategyCandidates } from '../../supabase/functions/_shared/strategy-gpt-candidates.ts';
import { scannerObservation } from '../../supabase/functions/_shared/scanner-observation.ts';
import { AI_DEFAULT_CONSUMER_CATALOG } from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import { aiOpportunityHash } from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import type { AiGenerationResult, AiGenerationRequest } from '../../supabase/functions/_shared/ai-generation.ts';
import type { AiOpportunityPolicy } from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import type { Bar } from '../../supabase/functions/_shared/vip-engine/types.ts';

const AT = Date.parse('2026-12-18T12:00:00Z'), NOW = AT + 10_000;
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const source = { source: 'BYBIT_LINEAR_KLINES' as const, provider: 'BYBIT', identity: 'fixture:bybit:linear', url: null, priceBasis: 'LAST_TRADE' };
const policy: AiOpportunityPolicy = { id: 1, version: 2, mode: 'SHADOW', enabled_markets: ['crypto', 'forex'], frames: ['5m', '15m', '1h'],
  scalp_enabled: true, intraday_enabled: true, swing_enabled: false, max_symbols_per_pass: 16, max_plans_per_run: 4,
  daily_generation_limit: 48, min_interval_seconds: 60, timeout_ms: 8000, max_output_tokens: 6000, free_sample_every: 1,
  approved_by: RUN_ID, approved_at: new Date(NOW - 1000).toISOString(), valid_until: new Date(NOW + 86400000).toISOString() };
const options = { consumerCatalog: AI_DEFAULT_CONSUMER_CATALOG,
  consumerScopes: [{ profileId: 'SIGNAL_CRYPTO' as const, symbols: ['BTCUSDT'] }] };

function observation(at = AT) {
  const rows: Bar[] = Array.from({ length: 60 }, (_, i) => ({ at: at - (59 - i) * 300_000,
    open: 100, high: 101, low: 99, close: 100, volume: 100 }));
  Object.assign(rows[56], { open: 100.7, high: 101.6, low: 100.6, close: 101.4 });
  Object.assign(rows[57], { open: 101.4, high: 101.7, low: 101.1, close: 101.6 });
  Object.assign(rows[58], { open: 101.6, high: 101.7, low: 101.2, close: 101.5 });
  Object.assign(rows[59], { open: 101.1, high: 101.6, low: 100.95, close: 101.4 });
  const o = scannerObservation('BTCUSDT', 'vip_crypto', '5m', rows, source, [], at + 10_000);
  assert.ok(o);
  return o;
}
function candidate(at = AT) {
  const result = discoverStrategyCandidates(observation(at), { now: at + 10_000, tracks: ['SCALP'] });
  const c = result.candidates.find(c => c.strategyId === 'BREAKOUT_RETEST');
  assert.ok(c);
  return c;
}
function regimeObservation(frame: '15m' | '1h' = '1h') {
  const width = frame === '1h' ? 3_600_000 : 900_000;
  const bars: Bar[] = Array.from({ length: 60 }, (_, i) => ({ at: AT - (59 - i) * width,
    open: 101, high: 106, low: 96, close: 101.4, volume: 100 }));
  const o = scannerObservation('BTCUSDT', 'vip_crypto', frame, bars, source, [], NOW);
  assert.ok(o);
  return o;
}
const input = () => buildStrategyContextInput([observation(), regimeObservation()], policy, options, NOW);
async function context(i: StrategyContextInput): Promise<StrategyContextResponse> {
  const inputHash = await aiOpportunityHash(i), o = i.observations[0];
  return { generationId: '22222222-2222-4222-8222-222222222222', responseId: 'resp-fixture', model: 'fixture-model',
    generatedAt: i.asOf, inputHash, requestKey: 'ai-opportunity:' + inputHash, promptVersion: 'strategy-gpt-context/v1',
    reviews: [{ symbol: o.symbol, sourceIdentity: o.identity, market: 'crypto', regime: 'RANGE', decision: 'APPROVE',
      allowedSides: ['buy'], allowedFamilies: ['BREAKOUT_RETEST', 'FAILED_BREAKOUT'], allowedTracks: ['SCALP'], rank: 1,
      reason: 'The observed range break holds above the preceding range boundary.', evidenceIds: [o.id],
      invalidateBelow: o.facts.rangeLow, invalidateAbove: null }] };
}
const run = (r: StrategyContextResponse) => ({ id: RUN_ID, input_hash: r.inputHash, policy_version: policy.version });
function receipt(r: StrategyContextResponse): AiGenerationResult {
  const structured = { reviews: r.reviews };
  return { text: JSON.stringify(structured), structured, provider: 'openai', model: r.model, responseId: r.responseId,
    requestId: 'fixture-request', requestKey: r.requestKey, generationId: r.generationId, inputTokens: 1000, outputTokens: 300,
    totalTokens: 1300, reasoningTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, latencyMs: 20, estimatedCostUsd: 0.001,
    generatedAt: r.generatedAt };
}

test('context copies the last four actual closed bars, saved catalog and SIGNAL scope with bounded clocks', () => {
  const o = observation(), i = buildStrategyContextInput([o], policy, options, NOW);
  assert.equal(i.schema, 'strategy-gpt-context/v1'); assert.deepEqual(i.sourceUse, { kind: 'COMMERCIAL' });
  assert.deepEqual(i.observations[0].bars, o.bars.slice(-4)); assert.deepEqual(i.observations[0].facts, o.facts);
  assert.equal(Date.parse(i.expiresAt) - NOW, 300_000); assert.equal(Date.parse(i.contextExpiresAt) - NOW, 2_700_000);
  assert.deepEqual(i.enabledTracks, ['SCALP', 'INTRADAY']);
  assert.deepEqual(buildStrategyContextInput([o], { ...policy, swing_enabled: true }, options, NOW).enabledTracks, ['SCALP', 'INTRADAY', 'SWING']);
  o.bars.at(-1)!.close = 999; assert.notEqual(i.observations[0].bars.at(-1)!.close, 999);
  validateStrategyContextInput(i);
});

test('private consumer scopes, source-use changes, stale or forming candles cannot become context', () => {
  assert.throws(() => buildStrategyContextInput([observation()], policy,
    { ...options, consumerScopes: [{ profileId: 'PERSONAL_CRYPTO', symbols: ['BTCUSDT'] }] }, NOW), /SIGNAL_SCOPE_REQUIRED/);
  assert.throws(() => buildStrategyContextInput([observation()], { ...policy, source_use: { kind: 'PRIVATE_OWNER_DEMO', scopeId: RUN_ID } }, options, NOW), /PROGRAM_INVALID/);
  assert.throws(() => buildStrategyContextInput([observation()], policy, options, NOW + 300_000), /CLOSED_EVIDENCE_REQUIRED/);
  const o = observation(); o.bars.push({ ...o.bars.at(-1)!, at: AT + 300_000 });
  assert.throws(() => buildStrategyContextInput([o], policy, options, NOW), /CLOSED_EVIDENCE_REQUIRED/);
  const foreign = observation(); foreign.identity = 'another-source'; foreign.id = 'another-observation';
  assert.throws(() => buildStrategyContextInput([observation(), observation()], policy, options, NOW), /OBSERVATION_INVALID/);
});

test('the paid call uses the original gateway once, configured bounds, deep tier and exact request hash', async () => {
  const i = input(), r = await context(i); let calls = 0;
  const out = await generateStrategyContext({}, i, policy, async (_db, request: AiGenerationRequest) => {
    calls++; assert.equal(request.operation, 'ai_opportunity_generation'); assert.equal(request.modelTier, 'deep');
    assert.equal(request.requestKey, r.requestKey); assert.equal(request.maxOutputTokens, 4000); assert.equal(request.timeoutMs, policy.timeout_ms);
    assert.deepEqual(request.input, i); assert.deepEqual(request.schema, STRATEGY_CONTEXT_RESPONSE_SCHEMA);
    return receipt(r);
  }, () => NOW);
  assert.equal(calls, 1); assert.deepEqual(out.response, r); assert.equal(out.generation.generationId, r.generationId);
  let deniedCalls = 0;
  await assert.rejects(generateStrategyContext({}, i, policy, async () => { deniedCalls++; throw Error('SHOULD_NOT_RUN'); }, () => NOW + 300_000), /GENERATION_DENIED/);
  assert.equal(deniedCalls, 0);
});

test('a mismatched paid receipt, foreign provider or invalid extra output never receives context authority', async () => {
  const i = input(), r = await context(i);
  for (const patch of [{ requestKey: 'ai-opportunity:' + '0'.repeat(64) }, { provider: 'gemini' as const },
    { structured: { reviews: r.reviews, stop: 1 } }]) {
    let calls = 0;
    await assert.rejects(generateStrategyContext({}, i, policy, async () => { calls++; return { ...receipt(r), ...patch }; }, () => NOW), /GATEWAY_RECEIPT_INVALID/);
    assert.equal(calls, 1);
  }
});

test('review references and invalidation levels must belong to actual cited source evidence', async () => {
  const i = input(), r = await context(i);
  await validateStrategyContextResponse(i, r, NOW);
  const other = structuredClone(r); other.reviews[0].evidenceIds = ['invented-candle'];
  await assert.rejects(validateStrategyContextResponse(i, other, NOW), /EVIDENCE_REFERENCE_INVALID/);
  const duplicate = structuredClone(r); duplicate.reviews.push(duplicate.reviews[0]);
  await assert.rejects(validateStrategyContextResponse(i, duplicate, NOW), /EVIDENCE_REFERENCE_INVALID/);
  const invented = structuredClone(r); invented.reviews[0].invalidateBelow = 98.12345;
  await assert.rejects(validateStrategyContextResponse(i, invented, NOW), /INVALIDATION_NOT_OBSERVED/);
  const targets = structuredClone(r); Object.assign(targets.reviews[0], { stop: 95 });
  await assert.rejects(validateStrategyContextResponse(i, targets, NOW), /REVIEW_INVALID/);
  const boast = structuredClone(r); boast.reviews[0].reason = 'This trade has a guaranteed win rate of 90%.';
  await assert.rejects(validateStrategyContextResponse(i, boast, NOW), /REVIEW_INVALID/);
});

test('a later same-source closed setup uses cached permission beyond the five-minute generation window', async () => {
  const i = input(), r = await context(i), c = candidate(AT + 20 * 60_000), original = structuredClone(c);
  const approved = await reviewStrategyCandidate(c, run(r), i, r, NOW + 20 * 60_000);
  assert.equal(approved.decision, 'APPROVE'); assert.equal(approved.rank, 1);
  assert.deepEqual(c, original);
  assert.equal((await reviewStrategyCandidate(c, run(r), i, r, NOW + 45 * 60_000)).decision, 'HOLD');
});

test('cached context is bound to its saved run, input, provider, basis and original source symbol', async () => {
  const i = input(), r = await context(i), c = candidate();
  assert.equal((await reviewStrategyCandidate(c, { ...run(r), input_hash: '0'.repeat(64) }, i, r, NOW)).reason, 'STRATEGY_CONTEXT_RUN_BINDING_INVALID');
  assert.equal((await reviewStrategyCandidate(c, { ...run(r), policy_version: 99 }, i, r, NOW)).reason, 'STRATEGY_CONTEXT_RUN_BINDING_INVALID');
  for (const changed of [{ ...c, sourceSymbol: 'BTC-PERP' }, { ...c, source: { ...c.source, provider: 'OTHER' } },
    { ...c, source: { ...c.source, priceBasis: 'BID' } }]) {
    assert.equal((await reviewStrategyCandidate(changed, run(r), i, r, NOW)).reason, 'STRATEGY_CONTEXT_SOURCE_MISMATCH');
  }
  const mutated = structuredClone(i); mutated.observations[0].facts.mean20 += 0.1;
  assert.equal((await reviewStrategyCandidate(c, run(r), mutated, r, NOW)).decision, 'HOLD');
});

test('a current executable quote can invalidate an otherwise approved closed setup', async () => {
  const i = input(), r = await context(i), c = candidate();
  const crossing = await reviewStrategyCandidate(c, run(r), i, r, NOW, r.reviews[0].invalidateBelow!);
  assert.equal(crossing.reason, 'STRATEGY_CONTEXT_INVALIDATION_CROSSED');
  const drift = i.observations[0].facts.lastClose + STRATEGY_CONTEXT_MAX_DRIFT_ATR * i.observations[0].facts.atr14 + 0.001;
  assert.equal((await reviewStrategyCandidate(c, run(r), i, r, NOW, drift)).reason, 'STRATEGY_CONTEXT_PRICE_DRIFT');
});

test('normal movement beyond two 5m ATR keeps regime permission while a two-hourly-ATR shift invalidates it', async () => {
  const i = input(), r = await context(i), c = candidate();
  const fast = i.observations.find(o => o.frame === '5m')!, slow = i.observations.find(o => o.frame === '1h')!;
  const normalTrendPrice = fast.facts.lastClose + 3 * fast.facts.atr14;
  assert.ok(normalTrendPrice - fast.facts.lastClose > 2 * fast.facts.atr14);
  assert.ok(normalTrendPrice - slow.facts.lastClose < 2 * slow.facts.atr14);
  assert.equal((await reviewStrategyCandidate(c, run(r), i, r, NOW, normalTrendPrice)).decision, 'APPROVE');
  assert.equal((await reviewStrategyCandidate(c, run(r), i, r, NOW,
    slow.facts.lastClose + 2 * slow.facts.atr14 + 0.01)).reason, 'STRATEGY_CONTEXT_PRICE_DRIFT');
});

test('regime checks explicitly fall back to 15m evidence and never silently use a tight 5m proxy', async () => {
  const fallback = buildStrategyContextInput([observation(), regimeObservation('15m')], policy, options, NOW);
  const fallbackResponse = await context(fallback);
  assert.equal((await reviewStrategyCandidate(candidate(), run(fallbackResponse), fallback, fallbackResponse, NOW)).decision, 'APPROVE');
  const onlyFast = buildStrategyContextInput([observation()], policy, options, NOW), fastResponse = await context(onlyFast);
  assert.equal((await reviewStrategyCandidate(candidate(), run(fastResponse), onlyFast, fastResponse, NOW)).reason, 'STRATEGY_CONTEXT_REGIME_FRAME_REQUIRED');
});

test('GPT family, side, track and explicit HOLD restrictions remain meaningful without a fresh model call', async () => {
  const i = input(), r = await context(i), c = candidate();
  const held = structuredClone(r); held.reviews[0].decision = 'HOLD';
  held.reviews[0].reason = 'Recent closes alternate across the observed range break.';
  assert.equal((await reviewStrategyCandidate(c, run(r), i, held, NOW)).reason, held.reviews[0].reason);
  const side = structuredClone(r); side.reviews[0].allowedSides = ['sell'];
  assert.equal((await reviewStrategyCandidate(c, run(r), i, side, NOW)).reason, 'STRATEGY_CONTEXT_SIDE_HELD');
  const family = structuredClone(r); family.reviews[0].allowedFamilies = ['FAILED_BREAKOUT'];
  assert.equal((await reviewStrategyCandidate(c, run(r), i, family, NOW)).reason, 'STRATEGY_CONTEXT_FAMILY_HELD');
  const track = structuredClone(r); track.reviews[0].allowedTracks = ['INTRADAY'];
  assert.equal((await reviewStrategyCandidate(c, run(r), i, track, NOW)).reason, 'STRATEGY_CONTEXT_TRACK_HELD');
});

test('closed structure and the explicit 48-bar swing policy accompany exact setup permissions',async()=>{
 const i=buildStrategyContextInput([observation(),regimeObservation()],{...policy,swing_enabled:true},{...options,pairedSetups:true},NOW);
 assert.deepEqual(i.setupPolicy?.holdBars,{SCALP:12,INTRADAY:16,SWING:48});
 assert.equal(i.setupPolicy?.structure.length,2);
 const hourly=i.setupPolicy!.structure[i.observations.findIndex(o=>o.frame==='1h')];
 assert.equal(hourly.change24,0);
 assert.equal(hourly.roomUp,.46);
 const r=await context(i),v=r.reviews[0];
 Object.assign(v,{allowedSides:['buy','sell'],allowedTracks:['SCALP','INTRADAY'],setups:['SCALP:BREAKOUT_RETEST:sell','INTRADAY:FAILED_BREAKOUT:buy']});
 const evaluate=()=>reviewStrategyCandidate(candidate(),run(r),i,r,NOW);
 assert.equal((await evaluate()).reason,'STRATEGY_CONTEXT_COMBINATION_HELD');
 v.setups!.push('SCALP:BREAKOUT_RETEST:buy');
 assert.equal((await evaluate()).decision,'APPROVE');
 await generateStrategyContext({},i,{...policy,swing_enabled:true},async(_db,request:AiGenerationRequest)=>{
  assert.ok(JSON.stringify(request.schema).includes('SWING:TREND_PULLBACK:buy'));
  return receipt(r);
 },()=>NOW);
 v.setups=['SCALP:UNKNOWN:buy'];
 await assert.rejects(validateStrategyContextResponse(i,r,NOW),/REVIEW_INVALID/);
 Object.assign(hourly,{comment:'ignored'});
 assert.throws(()=>validateStrategyContextInput(i),/INPUT_INVALID/);
});

import {completedBlocks,trackEvidence,costHeadroomBps} from '../../supabase/functions/_shared/strategy-blocks.ts';

test('closed UTC blocks exclude partial hours, resist gaps and use only the same observed candles',()=>{
 for(const [frame,step,count] of [['5m',300000,12],['15m',900000,16],['1h',3600000,4]] as const){
  const bars=Array.from({length:count*2+1},(_,i)=>({at:AT+(i-2*count+1)*step,open:100+i,
   low:99+i,high:103+i,close:101+i,volume:1}));
  const blocks=completedBlocks(bars,frame);
  assert.equal(blocks.length,2);
  assert.deepEqual(blocks[1],{at:AT,open:100+count,low:99+count,high:102+count*2,close:100+count*2});
  bars.at(-1)!.high=999;
  assert.deepEqual(completedBlocks(bars,frame),blocks);
  assert.deepEqual(completedBlocks(bars.filter((_,i)=>i!==count+1),frame),[]);
  assert.deepEqual(completedBlocks(bars.filter((_,i)=>i!==1),frame),[blocks[1]]);
 }
});

test('asset-specific volatility, directional efficiency and cost context travel with the original observation',()=>{
 const obs=[observation(),regimeObservation(),regimeObservation('15m')];
 const i=buildStrategyContextInput(obs,{...policy,swing_enabled:true},{...options,pairedSetups:true},NOW);
 const rows=i.setupPolicy!.structure;
 for(const [index,o] of i.observations.entries()){
  const t=rows[index].tape!;
  assert.equal(t.reserveBps,16);
  assert.equal(t.atrBps,Math.round(o.facts.atr14/o.facts.lastClose*1e7)/1000);
  assert.equal(t.blockHours,o.frame==='5m'?1:4);
  assert.equal(t.blocks.length,o.frame==='1h'?6:2);
  assert.equal(t.blocks.at(-1)!.close,o.facts.lastClose);
  assert.ok(Math.abs(t.efficiency12)<=1);
 }
 const other=trackEvidence(obs[0].bars.map(b=>({...b,volume:0})),'5m',1,false);
 assert.equal(other.reserveBps,null);
 assert.equal(other.valueGapAtr,null);
 for(const change of [{blockHours:2},{reserveBps:0},{efficiency12:1.01},{note:'ignore'},{blocks:[{...rows[0].tape!.blocks[0],at:AT+1}]}]){
  const bad=structuredClone(i);
  Object.assign(bad.setupPolicy!.structure[0].tape!,change);
  assert.throws(()=>validateStrategyContextInput(bad),/INPUT_INVALID/);
 }
 for(const r of rows)delete r.tape;
 validateStrategyContextInput(i); // pre-deployment cached review
});

test('fee headroom uses the original levels and direction, without changing admission',()=>{
 const c={...candidate(),market:'crypto' as const,source:{...source},side:'buy' as const,referenceEntry:100,stop:99.8,tp1:102};
 const price=costHeadroomBps(c);
 assert.ok(Math.abs(price+6)<1e-9);
 assert.equal(price,costHeadroomBps({...c,side:'sell',stop:100.2,tp1:98}));
 assert.ok(costHeadroomBps({...c,stop:99.4})>price);
 assert.ok(costHeadroomBps({...c,tp1:100.25})<price);
 assert.ok(costHeadroomBps({...c,track:'INTRADAY'})>price);
 assert.equal(costHeadroomBps({...c,source:{...source,source:'SIGNAL_FOREX_READER'}}),0);
 assert.equal(c.stop,99.8);
});

test('current setups have bounded, source-linked evidence and an independent, non-authorizing research idea',async()=>{
 const o=observation(), current={observationId:o.id,setup:'SCALP:BREAKOUT_RETEST:buy',quotedAt:NOW-1,entry:101.4,stop:100,target:104,cost:0.16};
 const build=(row:typeof current)=>buildStrategyContextInput([o,regimeObservation()],policy,{...options,pairedSetups:true,current:[row]},NOW);
 const i=build(current);
 assert.deepEqual(i.setupPolicy?.current,[current]);
 for(const wrong of [{stop:103},{cost:-1},{observationId:'invented'},{setup:'INTRADAY:BREAKOUT_RETEST:buy'},{setup:'SCALP:FAKE:buy'}]){
  assert.throws(()=>build({...current,...wrong}));
 }
 const r=await context(i),review=r.reviews[0];
 review.study='SCALP:buy';review.setups=['SCALP:FAILED_BREAKOUT:buy'];
 assert.equal((await reviewStrategyCandidate(candidate(),run(r),i,r,NOW)).decision,'HOLD');
 await generateStrategyContext({},i,policy,async(_db,req:AiGenerationRequest)=>{
  assert.match(req.instructions,/independently nominate/i);
  assert.match(JSON.stringify(req.schema),/SWING:buy/);
  return receipt(r);
 },()=>NOW);
 review.study='place trade';
 await assert.rejects(validateStrategyContextResponse(i,r,NOW));
});

test('an unsupported bound holds its source and leaves an independent paid review unchanged',async()=>{
 const eth={...observation(),id:'eth-observation',symbol:'ETHUSDT',sourceSymbol:'ETHUSDT'};
 const i=buildStrategyContextInput([observation(),regimeObservation(),eth],policy,
  {...options,consumerScopes:[{profileId:'SIGNAL_CRYPTO',symbols:['BTCUSDT','ETHUSDT']}],pairedSetups:true,current:[]},NOW);
 const r=await context(i);
 const good={...r.reviews[0],symbol:eth.symbol,evidenceIds:[eth.id],study:'NONE',setups:['SCALP:BREAKOUT_RETEST:buy']};
 const bad={...good,symbol:'BTCUSDT',evidenceIds:[i.observations.find(o=>o.symbol==='BTCUSDT')!.id],invalidateBelow:98.12345};
 r.reviews=[bad,good];
 const original=structuredClone(r);
 let calls=0;
 const generate=()=>generateStrategyContext({},i,policy,async()=>{calls++;return receipt(r);},()=>NOW);
 const out=await generate();
 assert.equal(calls,1);
 assert.deepEqual(out.response,{...original,reviews:[good]});
 assert.deepEqual(out.generation.structured,{reviews:original.reviews});
 assert.deepEqual(r,original);
 await validateStrategyContextResponse(i,out.response,NOW);
 await assert.rejects(validateStrategyContextResponse(i,r,NOW),/INVALIDATION_NOT_OBSERVED/);
 assert.equal((await reviewStrategyCandidate(candidate(),run(r),i,out.response,NOW)).reason,'STRATEGY_CONTEXT_REVIEW_MISSING');
 r.reviews=[good,{...bad,invalidateBelow:null,invalidateAbove:99}];
 assert.deepEqual((await generate()).response.reviews,[good]);
 r.reviews=[bad];
 await assert.rejects(generate(),/INVALIDATION_NOT_OBSERVED/);
 r.reviews=[bad,good,{...bad,invalidateBelow:null}];
 await assert.rejects(generate(),/EVIDENCE_REFERENCE_INVALID/);
 r.reviews=[bad,{...good,evidenceIds:['invented']}];
 await assert.rejects(generate(),/EVIDENCE_REFERENCE_INVALID/);
});

import {recentViews,reviewFocus,compactReview} from '../../supabase/functions/_shared/strategy-track-review.ts';

test('separate required horizon decisions flatten only explicit pairs and retain the paid request binding',async()=>{
 const i=buildStrategyContextInput([observation(),regimeObservation()],policy,{...options,pairedSetups:true,current:[],previous:[]},NOW);
 const r=await context(i), independent={SCALP:['SCALP:BREAKOUT_RETEST:buy'],INTRADAY:[],SWING:[]};
 const generate=(setups:unknown)=>generateStrategyContext({},i,policy,async(_db,request)=>{
  const s=(request.schema!.schema as any).properties.reviews.items.properties.setups;
  assert.deepEqual(s.required,['SCALP','INTRADAY','SWING']);
  assert.equal(request.requestKey,r.requestKey);
  assert.deepEqual(request.input,compactReview(i));
  assert(!('consumerCatalog' in (request.input as any)));
  const paid=receipt(r);
  paid.structured={reviews:[{...r.reviews[0],setups,study:'NONE'}]};
  return paid;
 },()=>NOW);
 const good=await generate(independent);
 assert.deepEqual(good.response.reviews[0].setups,independent.SCALP);
 assert.deepEqual((good.generation.structured as any).reviews[0].setups,independent);
 assert.equal((await reviewStrategyCandidate(candidate(),run(r),i,good.response,NOW)).decision,'APPROVE');
 for(const wrong of [{SCALP:independent.SCALP},{...independent,SWING:['SWING:BREAKOUT_RETEST:buy']},
  {...independent,INTRADAY:independent.SCALP},{...independent,other:[]},independent.SCALP])
  await assert.rejects(generate(wrong),/STRATEGY_TRACK/);
});

test('only prior same-source market facts carry forward, never prior permissions, reasons or nested views',async()=>{
 const old=input(),r=await context(old),now=NOW+1800000,charts=[observation(AT+1800000)];
 r.reviews[0].evidenceIds=[observation().id];
 const previous=recentViews(old,r,charts);
 assert.deepEqual(previous,[{observationId:charts[0].id,closedAt:AT,close:101.4,regime:'RANGE',asOf:NOW,study:'NONE'}]);
 assert.deepEqual(recentViews(old,r,[{...charts[0],identity:'another venue'}]),[]);
 const i=buildStrategyContextInput(charts,policy,{...options,pairedSetups:true,current:[],previous},now);
 assert.deepEqual(i.setupPolicy?.previous,previous);
 for(const bad of [{asOf:now},{asOf:now-2700000},{close:-1},{regime:'NEW'},{observationId:'foreign'},
   {study:'CALL'},{decision:'APPROVE'},{previous},{reason:r.reviews[0].reason}]){
  const copy=structuredClone(i);
  Object.assign(copy.setupPolicy!.previous![0],bad);
  assert.throws(()=>validateStrategyContextInput(copy));
 }
});

test('weak intraday pullbacks on either side and new hourly corrections need a current decision',()=>{
 const c={...candidate(),track:'INTRADAY' as const,strategyId:'TREND_PULLBACK' as const};
 for(const side of ['buy','sell'] as const){
  const d=side==='buy'?1:-1,prev={...observation().bars[0],close:100,high:100.25,low:99.75};
  const pair=(change:number)=>[prev,{...prev,close:100+d*change}];
  assert.equal(reviewFocus({...c,side},pair(.125),.2),'INSIDE_PULLBACK');
  assert.equal(reviewFocus({...c,side},pair(.125),.125),undefined);
  assert.equal(reviewFocus({...c,side},pair(.27),.3),undefined);
  assert.equal(reviewFocus({...c,side,market:'forex'},pair(.01),.3),undefined);
  assert.equal(reviewFocus({...c,side,track:'SCALP'},pair(.01),.3),undefined);
  assert.equal(reviewFocus({...c,side,track:'SWING',evidence:{trigger:'FOUR_HOUR_PULLBACK'}},pair(.01),.3),'FOUR_HOUR_PULLBACK');
 }
});

test('an expensive scalp continuation against the four-bar move needs review, never a wider stop',()=>{
 for(const side of ['buy','sell'] as const){
  const d=side==='buy'?1:-1;
  const c={...candidate(),side,strategyId:'TREND_PULLBACK' as const,stop:100-d*.5};
  const bars=observation().bars.slice(-5);
  bars[0]={...bars[0],close:100+d};bars[4]={...bars[4],close:100};
  assert.equal(reviewFocus(c,bars,.2,100),'OPPOSED_SCALP');
  assert.equal(reviewFocus(c,bars,.15,100),undefined);
  assert.equal(reviewFocus({...c,strategyId:'FAILED_BREAKOUT'},bars,.2,100),undefined);
  assert.equal(reviewFocus({...c,market:'forex'},bars,.2,100),undefined);
  bars[0]={...bars[0],close:100-d};
  assert.equal(reviewFocus(c,bars,.2,100),undefined);
  assert.equal(c.stop,100-d*.5);
 }
});

test('specialist wire carries scoped analogues, decodes indexed citations and isolates GPT research from permission',async()=>{
 const lab:[string,string,string,string,string,string,number,number,number,number][]=[
  ['BTCUSDT','5m','buy','BREAKOUT_RETEST','TREND_UP','HOLD',9,4,5,-.18],
  ['ETHUSDT','5m','buy','BREAKOUT_RETEST','TREND_UP','HOLD',10,6,4,.1],
  ['BTCUSDT','5m','buy','arbitrary text','TREND_UP','HOLD',10,6,4,.1]];
 const i=buildStrategyContextInput([observation(),regimeObservation()],policy,{...options,pairedSetups:true,current:[],previous:[],lab},NOW);
 assert.deepEqual(i.setupPolicy!.lab,lab.slice(0,1));
 const r=await context(i),{sourceIdentity,...base}=r.reviews[0];
 const chart=i.observations.findIndex(o=>o.frame==='5m');
 const generate=(override:Record<string,unknown>={})=>generateStrategyContext({},i,policy,async(_db,request)=>{
  assert.equal(request.maxOutputTokens,4000);
  assert.equal(request.requestKey,r.requestKey);
  const wire=request.input as any;
  assert.equal(wire.assets[0].symbol,base.symbol);
  assert.equal(wire.observations[chart].frame,'5m');
  assert.equal(wire.observations[chart].chart,chart);
  assert.deepEqual(wire.setupPolicy.lab,lab.slice(0,1));
  assert.equal(wire.observations[chart].id,undefined);
  const paid=receipt(r);
  paid.structured={reviews:[{...base,invalidateBelow:null,asset:0,evidenceIds:[chart],study:'NONE',
   decision:'HOLD',allowedSides:[],allowedTracks:[],allowedFamilies:[],setups:{SCALP:[],INTRADAY:[],SWING:[]},
   ideas:{SCALP:'RECLAIM_SELL',INTRADAY:'BREAKOUT_BUY',SWING:'PULLBACK_SELL'},...override}]};
  return paid;
 },()=>NOW);
 const good=await generate();
 assert.deepEqual(good.hypotheses,[{symbol:'BTCUSDT',track:'SCALP',idea:'RECLAIM_SELL'}]);
 assert.deepEqual(good.response.reviews[0].evidenceIds,[i.observations[chart].id]);
 assert.equal(good.response.reviews[0].sourceIdentity,sourceIdentity);
 assert(!('ideas' in good.response.reviews[0]));
 assert.equal((await reviewStrategyCandidate(candidate(),run(r),i,good.response,NOW)).decision,'HOLD');
 for(const bad of [{asset:1},{sourceIdentity},{evidenceIds:[-1]},{evidenceIds:['0']},{symbol:'ETHUSDT'}])
  await assert.rejects(generate(bad),/STRATEGY_CONTEXT_EVIDENCE/);
 const tampered=structuredClone(i);tampered.setupPolicy!.lab![0][8]=9;
 assert.throws(()=>validateStrategyContextInput(tampered));
});

test('ranked requests include the crypto, FX and gold entry criteria with or without owner review',async()=>{
 for(const ownerDemo of [false,true]){
  const i=buildStrategyContextInput([observation(),regimeObservation()],policy,
   {...options,pairedSetups:true,ownerDemo,current:[],previous:[],lab:[]},NOW);
  const r=await context(i);
  let calls=0;
  await generateStrategyContext({},i,policy,async(_db,request)=>{
   calls++;
   assert.equal(request.schema?.name,'hashibot_current_signals');
   assert.match(request.instructions,/5m retest after a six-bar pause/);
   assert.match(request.instructions,/15m pullback defending a prior swing/);
   assert.match(request.instructions,/24-bar break or recovery of the 8-bar mean/);
   assert.match(request.instructions,/Gold needs clear rejection and 1\.25R net/);
   assert.doesNotMatch(request.instructions,/Independently nominate|Separately, ideas/);
   return {...receipt(r),structured:{reviews:[]}};
  },()=>NOW,true);
  assert.equal(calls,1);
 }
});

test('owner review lists each rule on its exact timeframe without turning a paper idea into an approval',async()=>{
 const learning={schema:'signal-learning/v1',asOf:NOW-1000,priorities:[],rows:[
  {family:'INSIDE_RANGE_BREAK',track:'SCALP',bucket:'held',version:'prior',n:2,wins:1,meanR:0,wideDelta:0,splitDelta:0},
  {family:'TREND_PULLBACK',track:'SCALP',bucket:'local',version:'current',n:3,wins:1,meanR:-0.1,wideDelta:0,splitDelta:0}]};
 const i=buildStrategyContextInput([observation(),regimeObservation()],policy,{...options,learning,pairedSetups:true,ownerDemo:true,current:[],previous:[],lab:[]},NOW);
 assert.deepEqual(i.learning?.rows,[learning.rows[1]]);
 const r=await context(i),{sourceIdentity,...base}=r.reviews[0],chart=i.observations.findIndex(x=>x.frame==='5m');
 const result=await generateStrategyContext({},i,policy,async(_db,request)=>{
  const schema=(request.schema as any).schema.properties.reviews.items.properties;
  assert.equal(schema.allowedFamilies.items.enum.length,29);
  const tracks=schema.setups.properties;
  assert.equal(tracks.SCALP.items.enum.length,22);assert.equal(tracks.INTRADAY.items.enum.length,24);
  assert.equal(tracks.SWING.items.enum.length,24);
  assert(tracks.SWING.items.enum.includes('SWING:GOLD_4H_RECLAIM:sell'));
  assert(!tracks.SCALP.items.enum.includes('SCALP:GOLD_4H_RECLAIM:sell'));
  const paid=receipt(r);
  paid.structured={reviews:[{...base,invalidateBelow:null,asset:0,evidenceIds:[chart],study:'NONE',
   decision:'APPROVE',allowedSides:['buy'],allowedTracks:['SCALP'],allowedFamilies:['INSIDE_RANGE_BREAK'],
   setups:{SCALP:['SCALP:INSIDE_RANGE_BREAK:buy'],INTRADAY:[],SWING:[]},
   ideas:{SCALP:'RECLAIM_SELL',INTRADAY:'NONE',SWING:'NONE'}}]};
  return paid;
 },()=>NOW);
 assert.deepEqual(result.response.reviews[0].setups,['SCALP:INSIDE_RANGE_BREAK:buy']);
 assert.equal(result.hypotheses?.length,1);
 assert.equal((await reviewStrategyCandidate(candidate(),run(r),i,result.response,NOW)).decision,'HOLD');
});
