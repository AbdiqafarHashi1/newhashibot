import {requireGroundedAnalysis,type GroundedAnalysis,type GroundedClaim} from './grounded-intelligence.ts';
import {subscriberTime} from './subscriber-delivery.ts';

/** Select whole validated claims; never manufacture a shorter trading conclusion. */
export function groundedSubscriberSections(analysis:GroundedAnalysis,now=Date.now()):Array<{heading:string;body:string}>{
 requireGroundedAnalysis(analysis,now);
 const body=(claim:GroundedClaim)=>{
  const facts=claim.factRefs.map(ref=>{
   const source=analysis.evidence.find(e=>e.id===ref.sourceId)!;
   const field=ref.field.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase(),value=source.facts[ref.field];
   // String(number) preserves the recorded JSON number; display precision must
   // not round a range boundary, percentage or other sourced fact.
   return `${source.symbol?source.symbol+' ':''}${field}: ${typeof value==='number'?String(value):subscriberTime(String(value))}.`;
  });
  return [claim.text.trim(),...facts].join(' ');
 };
 return [
  ...analysis.content.observations.slice(0,2).map(claim=>({heading:'Observation',body:body(claim)})),
  {heading:'Interpretation',body:body(analysis.content.interpretation[0])},
  {heading:'Watch next',body:body(analysis.content.watchNext[0])},
  {heading:'Uncertainty',body:body(analysis.content.uncertainty[0])},
 ];
}
