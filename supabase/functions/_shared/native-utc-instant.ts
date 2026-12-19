/** The archive serializes milliseconds with Z. PostgreSQL uses +00:00
 * and strips trailing zeroes. Do not lose a nonzero sub-millisecond digit
 * or accept timestamps with an implicit local timezone. */
export function sameNativeInstant(a:string,b:string){
  const exact=(v:string)=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3}0*)?(?:Z|[+-]\d\d:\d\d)$/.test(v);
  return exact(a)&&exact(b)&&Date.parse(a)===Date.parse(b);
}
