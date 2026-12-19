import assert from 'node:assert/strict';
import test from 'node:test';
import {conditionalMessage,type ConditionalSetup} from '../../supabase/functions/_shared/conditional-signal-service.ts';
import {renderAiOpportunity} from '../../supabase/functions/_shared/ai-opportunity-publication.ts';
import {advanceAiOpportunity,initialAiOpportunityState} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import {renderCanonicalVipSignal,renderEditorialPublication,type EditorialPublication} from '../../supabase/functions/_shared/telegram-product.ts';
import {renderMarketOutlookTemplate,renderTelegramTemplate} from '../../supabase/functions/_shared/telegram-templates.ts';
import {escapeSubscriberHtml,subscriberDisplayTime,subscriberSourceLink,subscriberSymbol} from '../../supabase/functions/_shared/subscriber-copy.ts';
import {opportunity,SOURCE_AT,iso,bar,feed} from '../aiPolicy/aiOpportunity.fixtures.ts';

const reference='11111111-1111-4111-8111-111111111111';
const visible=(value:string)=>value.replace(/<[^>]*>/g,'');
const terms=():ConditionalSetup=>({id:reference,symbol:'BTCUSDT',timeframe:'15m',track:'INTRADAY',side:'sell',
  strategy:'crypto.conditional-intraday',variant:'TREND_PULLBACK',policy:'conditional-signals/v1',
  sourceClose:'2026-12-18T07:15:00Z',source:'Bybit USDT perpetual reference',trigger:95000,stop:95400,tp1:94500,tp2:94000,
  expiresAt:'2026-12-18T09:00:00Z',holdBars:8,score:85,reason:'Long internal analysis '.repeat(50),
  status:'WAITING',version:1,lastBar:'2026-12-18T07:00:00Z',management:{partialFraction:.5,breakEvenAfterTp1:false,maximumChaseR:.25}});

test('watch, entry and terminal copy remain distinct while the original state remains intact',()=>{
  const watch=terms(),before=structuredClone(watch),rendered=conditionalMessage(watch),text=visible(rendered);
  assert.match(rendered,/<b>👀 BTC\/USDT — WATCH<\/b>\n\n/);
  assert.match(text,/WAIT · no entry[\s\S]*15m close below 95,000[\s\S]*12:00 EAT/);
  assert.match(rendered,/Cancel level: <b>95,400<\/b>/);
  assert.doesNotMatch(text,/SELL|SHORT SIGNAL|SL:|Ref:|Long internal analysis/);
  assert(!text.includes(reference));assert.deepEqual(watch,before);
  const active={...watch,status:'ACTIVE' as const,fill:94980,fillAt:'2026-12-18T07:30:00Z',armedAt:'2026-12-18T07:30:00Z'};
  assert.match(visible(conditionalMessage(active)),/— SELL[\s\S]*CONFIRMED · INTRADAY · 15m[\s\S]*94,980[\s\S]*SL: 95,400[\s\S]*TP1: 94,500[\s\S]*TP2: 94,000/);
  assert.match(conditionalMessage(active),/max hold: 2h/i);
  for(const status of ['EXPIRED','INVALIDATED'] as const){
    const ended=conditionalMessage({...watch,status});
    assert.match(ended,/No entry activated/);assert.doesNotMatch(ended,/loss|stop reached|TP1 REACHED|profit/i);
  }
  assert.throws(()=>conditionalMessage({...active,fill:undefined}),/CONDITIONAL_SIGNAL_TERMS_INVALID/);
});

test('TP1 describes only configured protection and reports a later stop without account profit',()=>{
  const active={...terms(),status:'ACTIVE' as const,fill:94980,partial:true,armedAt:'2026-12-18T07:30:00Z',netR:999};
  const unchanged=visible(conditionalMessage(active));
  assert.match(unchanged,/TP1 REACHED[\s\S]*Next target: 94,000[\s\S]*Stop remains: 95,400/);
  assert.doesNotMatch(unchanged,/999|profit|realized|stop at entry/i);
  const configured=visible(conditionalMessage({...active,management:{...active.management!,breakEvenAfterTp1:true}}));
  assert.match(configured,/Stop at entry: 94,980/);
  const stopped=visible(conditionalMessage({...active,status:'CLOSED',exit:95400,result:'STOP'}));
  assert.match(stopped,/STOP REACHED[\s\S]*Observed exit: 95,400[\s\S]*closed after TP1/);
  assert.doesNotMatch(stopped,/full loss|profit|999|net.*R/i);
});

test('selected AI free signals retain the complete plan under the existing proof and freshness gates',async()=>{
  const p=await opportunity({timeframe:'15m',side:'sell',confirmation:{kind:'CLOSED_CANDLE',operator:'BELOW',price:95000},stop:95400,tp1:94500,tp2:94000,
    maxHoldBars:4,management:{kind:'TP1_THEN_RUNNER',tp1Fraction:.5,breakEvenAfterTp1:false}});
  const at=SOURCE_AT+900000+10000;
  const next=advanceAiOpportunity(p,initialAiOpportunityState(p),feed(p,at,[bar(SOURCE_AT+900000,95000,95050,94950,94970)],94980),at);
  const event=next.events.find(e=>e.type==='ACTIVE')!;assert(event);
  const payload={allowed:true,opportunity_id:p.id,plan_hash:p.provenance.planHash,event_id:event.id,plan:p,state:next.state,event,free_sampled:true,current_status:'ACTIVE'};
  const rendered=renderAiOpportunity(payload,'free',at),text=visible(rendered);
  assert.match(rendered,/<b>🔴 BTC\/USDT — SELL<\/b>\n✅ CONFIRMED · SCALP · 15m/);
  assert.match(rendered,/SL: <b>95,400<\/b>\n🎯 TP1: <b>94,500<\/b>\n🎯 TP2: <b>94,000<\/b>/);
  assert.match(text,/Selected free signal[\s\S]*Entry reference: 94,980[\s\S]*SL: 95,400[\s\S]*TP1: 94,500[\s\S]*TP2: 94,000/);
  assert.match(text,/max hold 1h/);assert.match(text,/BINANCE · Spot trade candles/);
  assert.match(text,/Entry until \d+ \w+, \d\d:\d\d:\d\d EAT/);assert.match(text,/Skip a missed entry/);
  assert.doesNotMatch(rendered,/hashibot.app\//);
  const promoted=renderAiOpportunity({...payload,_signal_upgrade_allowed:true},'free',at);
  assert.match(promoted,/<a href="https:\/\/hashibot.app\/vip">Get VIP signals &amp; updates<\/a>/);
  assert.match(renderAiOpportunity({...payload,_signal_upgrade_allowed:true},'vip_crypto',at),/https:\/\/hashibot.app\/execution/);
  assert.doesNotMatch(text,/Reasoning:|Ref |source entry.*fill|move.*entry/i);
  assert(!text.includes(p.id));assert(!text.includes(p.thesis));
  assert.throws(()=>renderAiOpportunity({...payload,free_sampled:false},'free',at),/AI_OPPORTUNITY_PUBLICATION_INVALID/);
  assert.throws(()=>renderAiOpportunity({...payload,allowed:false},'free',at),/AI_OPPORTUNITY_PUBLICATION_INVALID/);
  assert.throws(()=>renderAiOpportunity(payload,'vip_forex_gold',at),/AI_OPPORTUNITY_PUBLICATION_INVALID/);
  assert.throws(()=>renderAiOpportunity(payload,'vip_crypto',SOURCE_AT+900000+90000),/SUPERSEDED_OR_EXPIRED/);
  const waiting=initialAiOpportunityState(p),fake={...event,type:'TP1' as const,stateVersion:waiting.version};
  assert.throws(()=>renderAiOpportunity({...payload,state:waiting,event:fake},'free',at),/AI_OPPORTUNITY_PUBLICATION_INVALID/);
});

test('canonical signal displays real optional levels and preserves strategy admission guards',()=>{
  const signal={signal_id:reference,market:'forex',symbol:'EURUSD',direction:'buy',occurred_at:'2026-12-18T07:15:00Z',entry_low:1.085,entry_high:1.0852,
    stop_loss:1.082,targets:[1.088],strategy:'forex.native-band-reentry-60-12-2-5'};
  const rendered=renderCanonicalVipSignal(signal),text=visible(rendered);
  assert.match(rendered,/<b>🟢 EUR\/USD — BUY<\/b>/);assert.match(text,/Entry: 1.08500 – 1.08520/);
  assert.match(text,/Target: 1.08800/);assert.match(text,/10:15 EAT/);
  assert.doesNotMatch(text,/TP2|TP3|A\+|Ref|move.*entry|guaranteed/);assert(!text.includes(reference));
  assert.throws(()=>renderCanonicalVipSignal({...signal,strategy:'unapproved'}),/VIP_STRATEGY_NOT_ADMITTED/);
  assert.throws(()=>renderCanonicalVipSignal({...signal,stop_loss:1.09}),/VIP_PLAN_GEOMETRY_REQUIRED/);
});

test('editorial is bounded to three observations and a takeaway with safe existing source links',()=>{
  const now=Date.now(),paragraph='Recorded market observation '.repeat(60);
  const editorial:EditorialPublication={content_id:reference,content_type:'MORNING_BRIEF',audience:'free',title:'Markets & <context>',
    sections:[...Array.from({length:5},(_,i)=>({heading:`Observation ${i+1}`,body:paragraph})),{heading:'Takeaway',body:paragraph},
      {heading:'Sources',body:'https://api.bybit.com/v5/market/kline?category=linear https://www.federalreserve.gov/newsevents/pressreleases.htm'}],
    source_type:'APPROVED_INTELLIGENCE',source_ids:[reference],generated_at:new Date(now).toISOString(),expires_at:new Date(now+600000).toISOString(),
    evidence_class:'LIVE',author_type:'NEWS_AGENT',requires_approval:true,approval_state:'APPROVED',compliance_state:'APPROVED',dedupe_key:'brief'};
  const before=structuredClone(editorial),text=renderEditorialPublication(editorial);
  assert.equal((text.match(/^• /gm)??[]).length,3);
  assert(text.replace(/<[^>]+>/g,'').trim().split(/\s+/).length<=100);
  assert.match(text,/<a href="https:\/\/www.federalreserve.gov\/newsevents\/pressreleases.htm">Source<\/a>/);
  assert.doesNotMatch(text,/api\.bybit|<context>|content_id|2026-\d\d-\d\dT/);
  assert(!text.includes(reference));assert.deepEqual(editorial,before);
  assert.throws(()=>renderEditorialPublication({...editorial,approval_state:'PENDING'}),/EDITORIAL_APPROVAL_REQUIRED/);
  assert.throws(()=>renderEditorialPublication({...editorial,sections:[{body:'Realized profit: $500'}]}),/SUBSCRIBER_ACCOUNT_RESULT_BLOCKED/);
});

test('briefs do not invent observations, previews stay redacted and terminal events never become new signals',()=>{
  const brief=renderMarketOutlookTemplate({eventType:'MARKET_OUTLOOK',timestamp:'2026-12-18T07:15:00Z'});
  assert.doesNotMatch(brief,/Normal volatility|Trending|Ranging \/ Neutral|London \/ New York/);
  const preview=renderTelegramTemplate({eventType:'FREE_SELECTED_SIGNAL',symbol:'BTCUSDT',direction:'sell',entryLow:94950,entryHigh:95000,stopLoss:95400,tp1:94500,tp2:94000},'free');
  assert.match(preview,/VIP PREVIEW/);assert.doesNotMatch(preview,/94950|95000|95400|94500|94000/);
  const cancelled=renderTelegramTemplate({eventType:'SIGNAL_CANCELLED',symbol:'BTCUSDT',direction:'sell',entryLow:94950,stopLoss:95400},'vip');
  assert.match(cancelled,/CANCELLED/);assert.doesNotMatch(cancelled,/SHORT SIGNAL|✅ Confirmed|Entry:|SL:/);
  assert.throws(()=>renderTelegramTemplate({eventType:'NEWS_DIGEST',details:'Realized profit: $500'},'free'),/SUBSCRIBER_ACCOUNT_RESULT_BLOCKED/);
  const tp1=renderTelegramTemplate({eventType:'TP1_HIT',symbol:'BTCUSDT',eventPrice:94500,stopLoss:95400,details:'Move the stop to entry and book profit.'},'vip');
  assert.doesNotMatch(tp1,/Move the stop|book profit/,'an arbitrary details string must not invent management instructions');
});

test('grounded brief sections preserve whole claims, conditions and exact values instead of cutting sentences',()=>{
  const now=Date.now(),claim='The observed change is 0.0123456789012345; momentum is not confirmed unless the next closed candle also holds above the recorded boundary.';
  const publication:EditorialPublication={content_id:reference,content_type:'NEWS_DIGEST',audience:'free',title:'Market update',
    sections:[{heading:'Observation',body:claim},{heading:'Observation',body:'The latest recorded volume is lower than the prior closed candle.'},
      {heading:'Interpretation',body:'The price move may be fragile while participation declines.'},{heading:'Watch next',body:'Watch the next closed candle for continued demand.'},
      {heading:'Uncertainty',body:'The next candle could invalidate this interpretation.'},{heading:'Spot market context',body:'Compatibility-only metadata stays outside the brief.'},
      {heading:'Sources',body:'https://fapi.binance.com/fapi/v1/klines https://www.federalreserve.gov/newsevents/pressreleases.htm'}],
    source_type:'APPROVED_INTELLIGENCE',source_ids:[reference],generated_at:new Date(now).toISOString(),expires_at:new Date(now+600000).toISOString(),
    evidence_class:'LIVE',author_type:'NEWS_AGENT',requires_approval:false,approval_state:'NOT_REQUIRED',compliance_state:'APPROVED',dedupe_key:'whole-brief'};
  const rendered=renderEditorialPublication(publication);
  assert(rendered.includes(claim));assert.doesNotMatch(rendered,/…|Compatibility-only|fapi\.binance/);
  assert.match(rendered,/Analysis only · no entry signal\./);
  assert.match(rendered,/<a href="https:\/\/www.federalreserve.gov\/newsevents\/pressreleases.htm">Source<\/a>/);
  assert(visible(rendered).trim().split(/\s+/).length<=120);
  assert.deepEqual(publication.sections[0],{heading:'Observation',body:claim});
});

test('display helpers preserve real quote currency and escape HTML without exposing credentials or endpoints',()=>{
  assert.equal(subscriberSymbol('EURUSDT'),'EUR/USDT');assert.notEqual(subscriberSymbol('EURUSDT'),'EUR/USD');
  assert.equal(subscriberSymbol('GLOBAL'),'GLOBAL');
  assert.equal(subscriberDisplayTime('2026-12-18T07:15:00Z'),'10:15 EAT');
  assert.match(subscriberDisplayTime('2026-12-18T22:15:00Z',true),/19 Dec, 01:15 EAT/);
  assert.equal(escapeSubscriberHtml('<b title="x">A&B</b>'),'&lt;b title=&quot;x&quot;&gt;A&amp;B&lt;/b&gt;');
  for(const url of ['https://api.bybit.com/v5/market/kline','https://fapi.binance.com/fapi/v1/klines','https://169.254.169.254/latest','https://example.org/report?token=secret','https://user:secret@example.org/report','javascript:alert(1)'])assert.equal(subscriberSourceLink([url]),'');
  assert.equal(subscriberSourceLink(['https://example.org/report?a=1&b=2']),'<a href="https://example.org/report?a=1&amp;b=2">Source</a>');
  assert.equal(subscriberSourceLink([reference]),'');
});
