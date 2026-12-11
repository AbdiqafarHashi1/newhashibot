import test from 'node:test';
import assert from 'node:assert/strict';
import { selectVipCandidates,coordinateVipBatches,vipCandidate,type VipCandidate } from '../../supabase/functions/_shared/vip-engine/unified-arbitration.ts';
import { advanceNative,emptyNativeState,type NativeSeries } from '../../supabase/functions/_shared/vip-engine/native-reference.ts';
import type { Bar } from '../../supabase/functions/_shared/vip-engine/types.ts';

const c=(id:string,score:number,lane:VipCandidate['lane']='native',symbol='SOLUSDT',direction:VipCandidate['direction']='LONG',channel:VipCandidate['channel']='vip_crypto'):VipCandidate=>({id,score,lane,symbol,direction,channel});
test('best setup wins across lanes regardless of discovery order',()=>{
 const proposals=[c('native-first',55),c('legacy-better',88,'legacy'),c('native-better',90,'native','ETHUSDT'),c('legacy-other',70,'legacy','ETHUSDT')];
 assert.deepEqual([...selectVipCandidates(proposals)],['native-better','legacy-better']);
 assert.deepEqual([...selectVipCandidates(proposals.reverse())],['native-better','legacy-better']);
});
test('opposing directions abstain across Spot/perpetual aliases',()=>{
 assert.equal(selectVipCandidates([c('spot',99,'native','PEPEUSDT'),c('perp',70,'legacy','1000PEPEUSDT','SHORT')]).size,0);
 assert.deepEqual([...selectVipCandidates([c('spot',60,'native','PEPEUSDT'),c('perp',70,'legacy','1000PEPEUSDT')])],['perp']);
});
test('capacity limits and exact-score ties remain deterministic',()=>{
 const candidates=Array.from({length:6},(_,i)=>c('n'+i,i,'native','COIN'+i));
 const legacy=Array.from({length:4},(_,i)=>c('l'+i,i,'legacy','PAIR'+i,'LONG','vip_forex_gold'));
 const selected=selectVipCandidates([...candidates,...legacy]);
 assert.equal(selected.size,6);assert.equal(selected.has('n0'),false);assert.equal(selected.has('l0'),false);
 assert.deepEqual([...selectVipCandidates([c('z',80),c('a',80,'legacy')])],['a']);
});
test('a capacity-blocked first choice does not discard an eligible alternative',()=>{
 const native=Array.from({length:4},(_,i)=>c('n'+i,95-i,'native','COIN'+i));
 const picks=selectVipCandidates([...native,c('n-low',80),c('l-fallback',75,'legacy')]);
 assert.equal(picks.has('n-low'),false);assert.equal(picks.has('l-fallback'),true);
});
test('native and legacy candidates are collected before either commits',async()=>{
 const trace:string[]=[];const n=c('n',55),l=c('l',90,'legacy');
 const r=await coordinateVipBatches(async a=>{
   trace.push('native-discover');assert.equal(a.collect(n),false);
   a.defer(async gate=>{trace.push('native-commit');assert.equal(gate(n),false);return {occupied:[],errors:[],confirmed:0};});
   return {occupied:['BTCUSDT'],errors:[],confirmed:0};
 },async(occupied,a)=>{
   trace.push('legacy-discover');assert.deepEqual(occupied,['BTCUSDT']);assert.equal(a.collect(l),false);
   a.defer(async gate=>{trace.push('legacy-commit');assert.equal(gate(l),true);return {confirmed:1};});
   return {confirmed:0};
 });
 assert.deepEqual(trace,['native-discover','legacy-discover','native-commit','legacy-commit']);
 assert.equal(r.legacy.confirmed,1);assert.equal(r.selected,1);
});
test('failed native commit never commits legacy winners',async()=>{
 let committed=false;
 await assert.rejects(coordinateVipBatches(async a=>{
   a.defer(async()=>{throw Error('native commit failed');});return {occupied:[],errors:[]};
 },async(_,a)=>{a.defer(async()=>{committed=true;return {};});return {};}),/native commit failed/);
 assert.equal(committed,false);
});
test('native proposal does not create reference until selected',()=>{
 const five=300000,at=Date.UTC(2026,1,3,12),symbol='DOGEUSDT';
 const rows:Bar[]=Array.from({length:40},(_,i)=>({at:at-(39-i)*five,open:.1,close:.1,low:.099,high:.101,volume:10}));
 const series:NativeSeries[]=[{symbol,venue:'SPOT',frame:'5m',bars:rows,nextOpen:.1}];
 const input={at,series,allows:(id:string,s:string)=>id==='EXT-SPOT-PowerTower'&&s===symbol};
 const candidates:VipCandidate[]=[];
 const p=advanceNative(emptyNativeState(),{...input,candidateGate:x=>{candidates.push(x);return false;}});
 assert.equal(candidates.length,1);assert.equal(p.events.length,0);assert.equal(Object.keys(p.state.positions).length,0);
 const r=advanceNative(emptyNativeState(),{...input,candidateGate:x=>x.id===candidates[0].id});
 assert.equal(r.events.filter(x=>x.signal_status==='CONFIRMED').length,1);
});
test('geometry score is bounded and never invents a target for native exits',()=>{
 const rows:Bar[]=Array.from({length:60},(_,i)=>({at:i*300000,open:100+i,close:100.8+i,low:99+i,high:101+i,volume:1}));
 const a=vipCandidate('id','BTCUSDT','vip_crypto','LONG','native',159.8,154,null,rows);
 assert.ok(a.score>=0&&a.score<=100);
 assert.ok(vipCandidate('id','BTCUSDT','vip_crypto','LONG','native',159.8,154,180,rows).score>a.score);
});
