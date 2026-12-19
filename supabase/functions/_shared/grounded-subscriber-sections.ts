import {requireGroundedAnalysis,type GroundedAnalysis,type GroundedClaim,type GroundedEvidence} from './grounded-intelligence.ts';
import {subscriberTime} from './subscriber-delivery.ts';

function percent(points:number,signed:boolean){
 const magnitude=Math.abs(points);
 if(points===0)return '0%';
 const direction=points<0?'−':signed?'+':'';
 if(magnitude<0.01)return points<0?'down <0.01%':signed?'up <0.01%':'<0.01%';
 return direction+magnitude.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+'%';
}

function displayNumber(value:number,symbol?:string){
 // Keep more significant digits on small contracts, without binary tails.
 const places=symbol?.endsWith('JPY')?3:symbol&&/^[A-Z]{3}(USD|EUR|GBP|CHF|CAD|AUD|NZD)$/.test(symbol)&&!/^XA[UG]/.test(symbol)?5:
  Math.abs(value)>=100?2:Math.abs(value)>=1?4:Math.min(12,Math.max(5,4-Math.floor(Math.log10(Math.abs(value)||1))));
 if(value!==0&&Math.abs(value)<10**-places)return value.toLocaleString('en-US',{maximumSignificantDigits:4});
 return value.toLocaleString('en-US',{maximumFractionDigits:places});
}

export function subscriberFact(source:GroundedEvidence,field:string):string{
 const v=source.facts[field],symbol=source.symbol;
 const labels:Record<string,string>={rangeHigh:'high',rangeLow:'low',lastClose:'last close',averageClose:'average',
  rangePercent:'range',changePercent:'change',windowChangePercent:'',fundingRate:'funding'};
 const label=labels[field]??field.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase();
 const value=typeof v!=='number'?subscriberTime(String(v)):
  field==='fundingRate'?percent(v*100,true):/Percent$/.test(field)?percent(v,field!=='rangePercent'):displayNumber(v,symbol??undefined);
 return [symbol,label,value].filter(Boolean).join(' ');
}

/** Format only verified references for display. The underlying evidence stays lossless. */
export function groundedSubscriberSections(analysis:GroundedAnalysis,now=Date.now(),wrap=false):Array<{heading:string;body:string}>{
 requireGroundedAnalysis(analysis,now);
 const body=(claim:GroundedClaim)=>{
  const facts=claim.factRefs.map(ref=>subscriberFact(analysis.evidence.find(e=>e.id===ref.sourceId)!,ref.field));
  return [claim.text.trim(),[...new Set(facts)].join(' · ')].filter(Boolean).join('\n');
 };
 const c=analysis.content;
 return [
  ...c.observations.slice(0,2).map(claim=>({heading:'Observation',body:body(claim)})),
  {heading:'Interpretation',body:body(c.interpretation[0])},
  {heading:'Watch next',body:body(c.watchNext[0])+
   (wrap&&c.alternativeScenario.factRefs.length>0&&c.alternativeScenario.text!==c.watchNext[0].text
    ?'\n\n↩️ What would change this\n'+body(c.alternativeScenario):'')},
  {heading:'Uncertainty',body:body(c.uncertainty[0])},
 ];
}
