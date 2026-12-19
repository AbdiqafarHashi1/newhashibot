/** Already approved owner sample accounts only. Intersect a short list of
 * presets with the actual exchange grid and all applicable ceilings. Never
 * round a previously approved order or change its exposure at transport. */
export function demoLeverageLevels(minimum:number,step:number,ceiling:number):number[]{
  if (![minimum, step, ceiling].every(n=>Number.isFinite(n)&&n>0)) return [];
  const scale=100_000_000;
  const base=Math.round(minimum*scale), stride=Math.round(step*scale);
  if (!Number.isSafeInteger(base)||!Number.isSafeInteger(stride)||stride<=0||
      base/scale!==minimum||stride/scale!==step) return [];
  const allowed=(x:number)=>x>=minimum && x<=ceiling && (x*scale-base)%stride===0;
  const presets=[5,10,15,20].filter(allowed);
  // A lower venue or account cap must never be raised to reach a preset.
  return presets.length ? presets : [1,2,3,4].filter(allowed);
}

export function demoLeverageFor(levels:readonly number[],notional:number,usableMargin:number):number|null{
  if (!(Number.isFinite(notional)&&notional>0&&Number.isFinite(usableMargin)&&usableMargin>0)) return null;
  return levels.find(value=>notional/value<=usableMargin)??null;
}
