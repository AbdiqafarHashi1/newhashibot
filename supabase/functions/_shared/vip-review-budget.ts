import type {specialistRequest} from './strategy-specialist.ts';
// Use the 45-minute validity of the signed receipt. Leave at least one scan
// for renewal. Only an actionable pending setup brings the request forward.
export function deferRoutineReview(remainingMs:number,urgent:boolean,complete:boolean){
 return !urgent&&complete&&Number.isFinite(remainingMs)&&remainingMs<=2700000&&remainingMs>6*60000;
}
type Wire=ReturnType<typeof specialistRequest>;
function tabulate(objects:Record<string,unknown>[]){
 const fields=[...new Set(objects.flatMap(o=>Object.keys(o)))].sort();
 return {fields,rows:objects.map(row=>fields.map(k=>row[k]??null))};
}
export function condenseReview(w:Wire){
 const facts=tabulate(w.observations.map(o=>o.facts));
 const measured=tabulate(w.setupPolicy.structure.map((row)=>{
  const {pressure,tape,...r}:Record<string,unknown>=row;
  return {
  ...r,...(pressure?Object.fromEntries(Object.entries(pressure).map(([k,v])=>['pressure.'+k,v])):{}),
  ...(tape?Object.fromEntries(Object.entries(tape).map(([k,v])=>['tape.'+k,v])):{})
 };}));
 return {...w,factFields:facts.fields,
  observations:w.observations.map((o,i)=>({...o,facts:facts.rows[i]})),
  setupPolicy:{...w.setupPolicy,structureFields:measured.fields,structure:measured.rows}};
}
export const compactGuide=' Use factFields as ordered keys for each facts array, structureFields for each structure row in identical chart order. Dotted keys represent nested fields. Null means unavailable. Keep original prices and timestamps. Evaluate each 5m scalp, 15m intraday and 1h swing separately. Look for a break with its first defended retest or a pullback through the prior eight-bar mean and a strong close back with the trend. Require an unspent structural objective within the stated horizon after costs. On gold also check session retests and a completed 4h reclaim confirmed on 1h. Reject a late chase or a move through the objective. Set study to NONE and all research ideas to NONE. Only assess current trades. Do not force a minimum number of trades.';
