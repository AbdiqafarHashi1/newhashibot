// Shared choice for a *single* market. The caller owns eligibility, capacity,
// settlement, sizing, source rank, firm rules and enforcement of one winner.
export function operatingChoice(mode:'PERSONAL'|'PROP',track:string,netR:number,costShare:number,concentration:number){
 if(![netR,costShare,concentration].every(Number.isFinite)||netR<=0||costShare<0||concentration<0)return -Infinity;
 // Limit the influence of distant rewards. Prefer lower execution drag.
 const drag=mode==='PROP'?2:1;
 return Math.min(netR,3)/(1+drag*(costShare+concentration))*(track==='SCALP'&&mode==='PROP'?.8:1);
}
