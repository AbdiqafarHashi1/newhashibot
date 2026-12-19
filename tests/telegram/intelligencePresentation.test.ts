import assert from 'node:assert/strict';
import test from 'node:test';
import {groundIntelligence} from '../../supabase/functions/_shared/grounded-intelligence-runtime.ts';
import {subscriberFact} from '../../supabase/functions/_shared/grounded-subscriber-sections.ts';
import {intelligencePublication} from '../../supabase/functions/_shared/intelligence-publication.ts';
import {renderEditorialPublication} from '../../supabase/functions/_shared/telegram-product.ts';
import {storeIntelligenceEvent,type IntelligenceOutput} from '../../supabase/functions/_shared/intelligence-engine.ts';
import {requireGroundedAnalysis,type GroundedAnalysisContent,type GroundedEvidence,type IntelligenceKind} from '../../supabase/functions/_shared/grounded-intelligence.ts';
import {fixtureIntelligenceGenerator,fixtureIntelligenceSources} from '../fixtures/groundedIntelligence.ts';

type Adjust=(content:GroundedAnalysisContent,evidence:GroundedEvidence[])=>void;
async function generated(kind:IntelligenceKind='morning_brief',options:{adjust?:Adjust;source?:(source:IntelligenceOutput)=>void}={}){
 const now=Date.now(),source=fixtureIntelligenceSources({now,market:'forex',kind}),calls:any[]=[];
 if(kind==='news_digest'){
  const headline=(source.metadata.feed_health as any[])[0].value.headlines[0];
  headline.source='Federal Reserve';headline.url='https://www.federalreserve.gov/newsevents/pressreleases.htm';
 }
 options.source?.(source);
 const output=await groundIntelligence({},source,{now,webResearch:async()=>({state:'OFF',evidence:[]}),generate:async(db,request)=>{
  calls.push(request);const response=await fixtureIntelligenceGenerator(db,request);
  const content=response.structured as GroundedAnalysisContent;
  options.adjust?.(content,(request.input as {evidence:GroundedEvidence[]}).evidence);
  return{...response,structured:content,text:JSON.stringify(content)};
 }});
 assert.equal(output.status,'generated',JSON.stringify(output.metadata.analysis));
 return{output,now:Date.parse(output.freshness.generated_at as string),calls};
}
const visible=(html:string)=>html.replace(/<[^>]*>/g,'').replace(/&(?:amp|lt|gt|quot|#39);/g,' ').trim();

test('actual grounded publication selects five whole claims while full analysis and provenance remain stored',async()=>{
 const {output,now,calls}=await generated('morning_brief',{adjust:content=>{
  const claim=content.observations[0];
  content.observations.push({...claim,text:'An additional completed observation remains in the full source report.',factRefs:[]});
  content.interpretation.push({...claim,text:'If wider conditions change, the secondary interpretation would require another review.',factRefs:[]});
  content.watchNext.push({...claim,text:'Watch whether the secondary observation changes during the following completed candle.',factRefs:[]});
 }});
 const before=structuredClone(output),analysis=requireGroundedAnalysis(output.metadata.analysis,now);
 const publication=intelligencePublication(output,'vip',now);
 assert.deepEqual(publication.sections.map(s=>s.heading),['Observation','Observation','Interpretation','Watch next','Uncertainty','Sources']);
 assert(publication.sections[0].body.startsWith(analysis.content.observations[0].text));
 assert.equal(publication.sections[2].body,analysis.content.interpretation[0].text);
 assert.equal(publication.sections[3].body,analysis.content.watchNext[0].text);
 assert.equal(publication.sections[4].body,analysis.content.uncertainty[0].text);
 const text=renderEditorialPublication(publication);
 assert.doesNotMatch(text,/additional completed observation|secondary interpretation|Base condition|Alternative \/ invalidation|\[S\d+\]/);
 assert.match(text,/Analysis only/);assert.doesNotMatch(text,/subscription|confidence|entry confirmed/i);
 assert.deepEqual(output,before,'presentation cannot rewrite the stored full analysis or generation receipt');
 const stored:{table:string;value:any}[]=[];
 await storeIntelligenceEvent({from(table:string){return{insert:async(value:any)=>{stored.push({table,value});return{error:null};}};}} as never,output);
 assert.equal(stored[0].table,'intelligence_events');assert.equal(stored[0].value.summary,before.summary);
 assert.deepEqual(stored[0].value.metadata,before.metadata);assert(stored[0].value.summary.includes(analysis.content.baseScenario.text));
 assert(stored[0].value.summary.includes(analysis.content.alternativeScenario.text));assert.equal(calls.length,1);
 assert.match(calls[0].instructions,/one short sentence per claim/i);assert.match(calls[0].instructions,/16 words/);assert.match(calls[0].instructions,/uncertainty text to 12 words/);
 assert.equal(calls[0].schema.schema.additionalProperties,false,'the structured evidence schema remains strict');
});

test('actual brief and news render as spaced phone summaries for both subscriber audiences',async()=>{
 for(const kind of ['morning_brief','news_digest'] as const){
  const {output,now}=await generated(kind);
  for(const audience of ['free','vip'] as const){
   const publication=intelligencePublication(output,audience,now),html=renderEditorialPublication(publication),text=visible(html);
   for(const section of publication.sections.slice(0,5))assert(text.includes(section.body),`${kind}/${audience}: whole ${section.heading}`);
   const words=text.split(/\s+/).length;assert(words>=80&&words<=120,`${kind}/${audience}: ${words} words`);
   assert(html.split('\n\n').length>=5,'headline, observations, interpretation, watch and uncertainty have breathing room');
   assert.match(text,/Watch next/);assert.match(text,/Uncertainty/);assert.match(text,/Analysis only/);assert.match(text,/EAT/);
   assert.doesNotMatch(text,/As of|Valid until|Base condition|Current recorded sources|\[S\d+\]|https:\/\//);
   if(kind==='news_digest')assert.match(html,/<a href="https:\/\/www\.federalreserve\.gov\/newsevents\/pressreleases.htm">[^<]*Source/i);
  }
 }
});

test('legacy long conditions, negation and every numeric fact reference survive the actual rendered brief',async()=>{
 const interpretation='The compressed range alone does not establish a directional move, and the current reading would weaken if completed candles return inside the previously observed boundaries before further confirmation.';
 const watch='Watch whether USDJPY closes below the observed range low and stays below it; if subsequent closes return inside the range, the downside interpretation would no longer hold.';
 const uncertainty='No current news or verified calendar events were supplied, so this evidence does not establish a catalyst for the decline or identify the next scheduled risk.';
 const rangeLow=160.491023456789,change=-0.6533324321987654;
 const {output,now}=await generated('morning_brief',{source:source=>{
  source.symbols=['USDJPY','XAUUSD'];const snapshots=source.metadata.snapshots as any[];
  snapshots[0].symbol='USDJPY';snapshots[0].rangeLow=rangeLow;snapshots[0].rangeHigh=162;snapshots[0].last=161;
  snapshots[1].changePct=change;
 },adjust:(content,evidence)=>{
  const candles=evidence.filter(e=>e.kind==='CLOSED_CANDLES');
  content.interpretation[0].text=interpretation;content.watchNext[0]={text:watch,sourceIds:[candles[0].id],factRefs:[{sourceId:candles[0].id,field:'rangeLow'}]};
  content.observations[1]={text:'XAUUSD stayed inside the recorded range, but its observed change was negative.',sourceIds:[candles[1].id],factRefs:[{sourceId:candles[1].id,field:'windowChangePercent'}]};
  content.uncertainty[0].text=uncertainty;
 }});
 const before=structuredClone(output),publication=intelligencePublication(output,'vip',now),text=visible(renderEditorialPublication(publication));
 for(const complete of [interpretation,watch,uncertainty])assert(text.includes(complete),'legacy conditions must not be clipped or split at a semicolon');
 assert(text.includes('USDJPY low 160.491'));assert(text.includes('XAUUSD −0.65%'));
 assert(!text.includes(String(rangeLow))&&!text.includes(String(change)));
 const facts=requireGroundedAnalysis(output.metadata.analysis,now).evidence.map(e=>e.facts);
 assert(facts.some(e=>e.rangeLow===rangeLow)&&facts.some(e=>e.windowChangePercent===change));
 assert.doesNotMatch(text,/…|\.\.\./);assert.deepEqual(output,before);
 assert.equal(publication.sections.filter(s=>s.heading!=='Sources').length,5,'long history does not reintroduce every scenario');
});

test('the crypto wrap pairs readable changes with the matching window, confirmation and invalidation',async()=>{
 const {output,now,calls}=await generated('market_wrap',{source:source=>{
  source.market='crypto';source.symbols=['BTCUSDT','ETHUSDT'];source.title='HashiBot AI Crypto Analysis';
  const snapshots=source.metadata.snapshots as any[];
  snapshots.forEach((s,i)=>Object.assign(s,{symbol:source.symbols[i],dataSource:'BYBIT_LINEAR_KLINES',windowStart:new Date(Date.parse(s.observedAt)-48*3600000).toISOString(),
    last:i?1550:47000,changePct:i?4.701347455922765:1.9589489726434508,rangeHigh:i?1589.49:47472.3,rangeLow:i?1450:43000,averageClose:i?1499.876666666667:45870.36666666666}));
 },adjust:(c,evidence)=>{
  const sources=evidence.filter(e=>e.kind==='CLOSED_CANDLES');
  const both=(text:string,field:string)=>({text,sourceIds:sources.map(s=>s.id),factRefs:sources.map(s=>({sourceId:s.id,field}))});
  c.observations[0]=both('ETHUSDT outpaced BTCUSDT over the same period.','windowChangePercent');
  c.watchNext[0]=both('Look for both markets to close above their highs.','rangeHigh');
  c.alternativeScenario=both('If both close below their averages, the rise could fade.','averageClose');
 }});
 const before=structuredClone(output);
 for(const audience of ['free','vip'] as const){
  const text=visible(renderEditorialPublication(intelligencePublication(output,audience,now)));
  assert.match(text,/48h window/);assert.match(text,/BTCUSDT \+1\.96% · ETHUSDT \+4\.70%/);
  assert(text.includes('BTCUSDT high 47,472.3 · ETHUSDT high 1,589.49'));
  assert(text.includes('What would change this'));assert(text.includes('ETHUSDT average 1,499.88'));
  assert.doesNotMatch(text,/window change percent|\.\d{6,}/);
 }
 assert.deepEqual(output,before);
 assert.match(calls[0].instructions,/relative strength/);
 const e=(output.metadata.analysis as any).evidence[0];
 const fact=(field:string,n:number)=>subscriberFact({...e,symbol:'BTCUSDT',facts:{[field]:n}},field);
 assert.equal(fact('windowChangePercent',.00002),'BTCUSDT up <0.01%');
 assert.equal(fact('windowChangePercent',-.00002),'BTCUSDT down <0.01%');
 assert.equal(fact('windowChangePercent',0),'BTCUSDT 0%');
 assert.equal(fact('fundingRate',.0001),'BTCUSDT funding +0.01%');
 assert.equal(fact('lastClose',.0000123456),'BTCUSDT last close 0.000012346');
});

test('new presentation keeps existing evidence, expiry and source-binding rejection paths',async()=>{
 const {output,now}=await generated();
 assert.throws(()=>intelligencePublication({...output,summary:output.summary+' Unbound interpretation.'},'vip',now),/SOURCE_BINDING/);
 assert.throws(()=>intelligencePublication(output,'free',now+31*60_000),/PROVENANCE/);
 const altered=structuredClone(output),analysis=altered.metadata.analysis as any;
 analysis.content.watchNext[0].factRefs=[{sourceId:analysis.sourceIds[0],field:'inventedRange'}];
 assert.throws(()=>intelligencePublication(altered,'vip',now),/FACT_REFERENCE/);
});
