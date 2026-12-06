import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';

const original=JSON.parse(gunzipSync(readFileSync(
 'docs/research/crypto-vip-canonical-smoke/scored.json.gz')));
const fresh=JSON.parse(readFileSync(process.argv[2],'utf8'));
const output={};
for(const panel of ['core','ten']){
 const old=original[panel], current=fresh[panel];
 assert.equal(old.confirmed,current.confirmed);
 assert.equal(old.daysWithoutSignals,current.daysWithoutSignals);
 const arms=current.arms.map(arm=>{
  const {delay,cost}=arm, filter=r=>r.delay===delay&&r.cost===cost;
  const before=old.trades.filter(filter), after=current.trades.filter(filter);
  assert.deepEqual(before.map(r=>r.id),after.map(r=>r.id));
  assert.equal(after.length,current.confirmed);
  assert(!after.some(r=>r.status==='TIMING_UNAVAILABLE'));
  const paired=before.filter(r=>r.status==='COMPLETED').flatMap(r=>{
   const n=after.find(o=>o.id===r.id);
   return n.status==='COMPLETED'?[{earlier:r.netR,native:n.netR}]:[];
  });
  return {...arm,pairedCompleted:paired.length,pairedR:paired.reduce((s,r)=>({
   earlier:s.earlier+r.earlier,native:s.native+r.native
  }),{earlier:0,native:0}), changedCompletion:before.filter((r,i)=>
   r.status!=='TIMING_UNAVAILABLE'&&(r.status==='COMPLETED')!==(after[i].status==='COMPLETED')).length};
 });
 output[panel]={confirmed:current.confirmed,daysWithoutSignals:current.daysWithoutSignals,arms};
}
console.log(JSON.stringify(output,null,2));
