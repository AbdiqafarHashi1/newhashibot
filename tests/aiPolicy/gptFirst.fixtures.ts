import {bybitMarketReader,bybitSymbol} from '../../supabase/functions/_shared/bybit-opportunity-market.ts';
import {AI_CONTEXT_FRAMES,buildAiMultiTimeframeContext} from '../../supabase/functions/_shared/ai-opportunity-multiframe.ts';
import {buildAiOpportunityInput,type AiOpportunityPolicy} from '../../supabase/functions/_shared/ai-opportunity-generation.ts';
import {SOURCE_AT,opportunityConsumerOptions,opportunityPolicy,opportunityResponse} from './aiOpportunity.fixtures.ts';
import {instrument,ticker} from './bybitMarket.fixtures.ts';
export const now=SOURCE_AT+10000;
export const symbols=['BTCUSDT','ETHUSDT'];
export const publicMock:typeof fetch=async url=>{
 const u=new URL(String(url)),symbol=u.searchParams.get('symbol')!,interval=u.searchParams.get('interval');
 const width=interval==='D'?86400000:Number(interval)*60000;
 const list=interval?Array.from({length:61},(_,i)=>[String((Math.floor(now/width)-i)*width),'100','102','98','100','50','5000'])
  :[u.pathname.endsWith('tickers')?ticker(symbol,now):instrument(symbol)];
 return Response.json({retCode:0,time:now,result:{category:'linear',symbol,list}});
};
export async function packet(policy:AiOpportunityPolicy={...opportunityPolicy(),bybit_first:true,swing_enabled:true},signalOnly=false,roster=symbols){
 const reader=bybitMarketReader(publicMock,()=>now);
 const assets=await Promise.all(roster.map(async symbol=>{
  const native=bybitSymbol(symbol);
  const acquired=await Promise.all(AI_CONTEXT_FRAMES.map(async frame=>{
   const r=await reader.load({symbol,market:'crypto',source_symbol:native,enabled:true,position:0},frame);
   return {...r,bars:r.feed.bars};
  }));
  const triggers=acquired.flatMap(x=>x.observation&&x.observation.frame!=='4h'?[x.observation]:[]);
  return {triggers,context:buildAiMultiTimeframeContext(acquired,triggers,now),bybit:await reader.context(native)};
 }));
 const input=await buildAiOpportunityInput(assets.flatMap(x=>x.triggers),policy,now,{requested:2,failed:[],...opportunityConsumerOptions(roster,signalOnly?['SIGNAL_CRYPTO']:undefined),multiTimeframe:assets.map(x=>x.context),bybit:assets.map(x=>x.bybit)});
 const response=await opportunityResponse(input),output=response.structured as any;
 const row={...output.plans[0],rank:1,rankReason:'Strongest support and tighter spread with fresh evidence.',entryKind:'IMMEDIATE',confirmationPrice:99.9,stop:94.9,tp1:104.9,tp2:109.9,rewardR:1.5,maxSpreadBps:5,maxFundingBps:20,watchBars:1};
 const second=input.observations[3].id;
 output.plans=[row,{...row,entryKind:'CONDITIONAL',confirmationPrice:101,stop:96,tp1:106,tp2:111,watchBars:3,rank:2,observationId:second,evidenceIds:[second]}];
 response.text=JSON.stringify(output);
 return {input,policy,response,output};
}
