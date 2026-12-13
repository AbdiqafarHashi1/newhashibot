import {aiOpportunityHash,type AiOpportunityPlan} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';
import type {AiOpportunityFeed} from '../../supabase/functions/_shared/ai-opportunity-lifecycle.ts';
import type {Bar} from '../../supabase/functions/_shared/vip-engine/types.ts';
export const SOURCE_AT=Date.parse('2030-01-01T09:00:00Z');
export const iso=(n:number)=>new Date(n).toISOString();
export async function opportunity(overrides:Partial<AiOpportunityPlan>={}):Promise<AiOpportunityPlan>{
 const p:AiOpportunityPlan={schema:'ai-opportunity-plan/v1',origin:'AI_ORIGIN',id:'11111111-1111-4111-8111-111111111111',policyVersion:2,
 market:'crypto',symbol:'BTCUSDT',sourceSymbol:'BTCUSDT',timeframe:'5m',track:'SCALP',side:'buy',
 source:{source:'BINANCE_SPOT_KLINES',provider:'BINANCE',identity:'BINANCE_SPOT',priceBasis:'Spot trade candles',instrumentType:'SPOT',observationId:'obs-btc',closedAt:iso(SOURCE_AT)},
 confirmation:{kind:'CLOSED_CANDLE',operator:'ABOVE',price:100},entry:{kind:'NEXT_OBSERVED_OPEN',maxChaseR:0.5},stop:95,tp1:105,tp2:110,
 management:{kind:'TP1_THEN_RUNNER',tp1Fraction:0.5,breakEvenAfterTp1:true},expiresAt:iso(SOURCE_AT+30*60_000),maxHoldBars:6,
 setupFamily:'Range break and continuation',thesis:'Completed price structure supports a conditional continuation.',invalidationReason:'A return below the original structural protection invalidates the setup.',evidenceIds:['obs-btc'],
 provenance:{generationId:'22222222-2222-4222-8222-222222222222',requestKey:'ai-opportunity:'+'a'.repeat(64),responseId:'resp-fixture',provider:'openai',model:'gpt-6.2-sol',promptVersion:'ai-opportunity-discovery/v1',policyHash:'b'.repeat(64),sourceHash:'c'.repeat(64),inputHash:'a'.repeat(64),generatedAt:iso(SOURCE_AT+10000),planHash:''},...overrides};
 p.provenance={...p.provenance,planHash:''};p.provenance.planHash=await aiOpportunityHash(p);return p;
}
export const bar=(at:number,open=100,high=102,low=98,close=101):Bar=>({at,open,high,low,close,volume:100});
export function feed(p:AiOpportunityPlan,now:number,bars:Bar[],entry?:number):AiOpportunityFeed{return {identity:p.source.identity,provider:p.source.provider,priceBasis:p.source.priceBasis,sourceSymbol:p.sourceSymbol,bars,observedAt:iso(now),...(entry==null?{}:{currentOpen:{openedAt:iso(Math.floor(now/300000)*300000),price:entry}})};}
