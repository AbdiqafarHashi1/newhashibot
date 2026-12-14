import {AI_DEFAULT_CONSUMER_CATALOG as catalog} from '../../supabase/functions/_shared/ai-consumer-profiles.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { selectVipCandidates,coordinateVipBatches,vipCandidate,type VipCandidate } from '../../supabase/functions/_shared/vip-engine/unified-arbitration.ts';
import { advanceNative,emptyNativeState,type NativeSeries } from '../../supabase/functions/_shared/vip-engine/native-reference.ts';
import type { Bar } from '../../supabase/functions/_shared/vip-engine/types.ts';
import {signalProfileReasons} from '../../supabase/functions/_shared/signal-consumer-profile.ts';

const c=(id:string,score:number,lane:VipCandidate['lane']='native',symbol='SOLUSDT',direction:VipCandidate['direction']='LONG',channel:VipCandidate['channel']='vip_crypto'):VipCandidate=>({id,score,lane,symbol,direction,channel});
const bounded=(id:string,score:number,lane:VipCandidate['lane']='native'):VipCandidate=>({...vipCandidate(id,'SOLUSDT','vip_crypto','LONG',lane,100,95,110,[],{
 strategyId:'CR-COMPRESSION',frame:'15m',source:'BINANCE_USDM_KLINES',regime:'Fixture observed range',entryExpiresAt:Date.UTC(2026,11,15),management:'Original fixed target',maximumHoldingSeconds:2700},catalog),score});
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
 const trace:string[]=[];const n=bounded('n',55),l=bounded('l',90,'legacy');
 const r=await coordinateVipBatches<{occupied:string[];errors:string[];confirmed:number},{confirmed:number}>(async a=>{
   trace.push('native-discover');assert.equal(a.collect(n),false);
   a.defer(async gate=>{trace.push('native-commit');assert.equal(gate(n),false);return {occupied:[],errors:[],confirmed:0};});
   return {occupied:['BTCUSDT'],errors:[],confirmed:0};
 },async(occupied,a)=>{
   trace.push('legacy-discover');assert.deepEqual(occupied,['BTCUSDT']);assert.equal(a.collect(l),false);
   a.defer(async gate=>{trace.push('legacy-commit');assert.equal(gate(l),true);return {confirmed:1};});
   return {confirmed:0};
 },{catalog});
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
 const input={at,series,consumerCatalog:catalog,allows:(id:string,s:string)=>id==='EXT-SPOT-PowerTower'&&s===symbol};
 const candidates:VipCandidate[]=[];
 const p=advanceNative(emptyNativeState(),{...input,candidateGate:x=>{candidates.push(x);return false;}});
 assert.equal(candidates.length,1);assert.equal(p.events.length,0);assert.equal(Object.keys(p.state.positions).length,0);
 assert.equal(candidates[0].context!.consumerProfile!.maximumHoldingSeconds,null);
 assert.ok(signalProfileReasons(candidates[0],catalog).includes('SIGNAL_STANDARD_PROFILE_HOLD_UNBOUNDED'));
 const r=advanceNative(emptyNativeState(),{...input,candidateGate:x=>x.id===candidates[0].id});
 assert.equal(r.events.filter(x=>x.signal_status==='CONFIRMED').length,1);
});
test('geometry score is bounded and never invents a target for native exits',()=>{
 const rows:Bar[]=Array.from({length:60},(_,i)=>({at:i*300000,open:100+i,close:100.8+i,low:99+i,high:101+i,volume:1}));
 const a=vipCandidate('id','BTCUSDT','vip_crypto','LONG','native',159.8,154,null,rows);
 assert.ok(a.score>=0&&a.score<=100);
 assert.ok(vipCandidate('id','BTCUSDT','vip_crypto','LONG','native',159.8,154,180,rows).score>a.score);
});

test('real native M5 intraday deadline supplies the profile bound while old unbounded exits keep running',()=>{
 const five=300000,start=Date.UTC(2026,1,3),at=start+11*3600000+five;
 const bar=(at:number,c:number,spread=.01):Bar=>({at,open:c,close:c,high:c+spread,low:c-spread,volume:10});
 const rows=Array.from({length:(at-start)/five},(_,i)=>bar(start+(i+1)*five,150,.1));rows[rows.length-1]=bar(at,150.3,.05);
 const selected:VipCandidate[]=[];
 const fx=advanceNative(emptyNativeState(),{at,series:[{symbol:'USDJPY',venue:'FX_BID',frame:'5m',bars:rows}],
  allows:(id,symbol)=>id==='FX-EXT-LONDON-M5'&&symbol==='USDJPY',fxCalendarClear:()=>true,consumerCatalog:catalog,
  candidateGate:c=>{selected.push(c);return signalProfileReasons(c,catalog).length===0;}});
 assert.equal(selected.length,1);const proposal=selected[0],position=Object.values(fx.state.positions)[0];
 assert.equal(proposal.context!.consumerProfile!.track,'INTRADAY');assert.equal(proposal.context!.frame,'5m');
 assert.equal(proposal.context!.consumerProfile!.maximumHoldingSeconds,(position.deadline!-position.openedAt)/1000);
 assert.equal(proposal.context!.consumerProfile!.maximumHoldingSeconds,21600);assert.equal(proposal.context!.target,null);
 const old=emptyNativeState();old.at=at;
 old.positions['EXT-SPOT-PowerTower:DOGEUSDT']={id:'old-native',strategy:'EXT-SPOT-PowerTower',symbol:'DOGEUSDT',channel:'vip_crypto',direction:'LONG',
  entry:.1,initialStop:.0712,stop:.0712,target:null,deadline:null,openedAt:at,lastAt:at,peak:.1,version:'1.0.0'};
 const closed=advanceNative(old,{at:at+five,series:[{symbol:'DOGEUSDT',venue:'SPOT',frame:'5m',bars:[bar(at+five,.13,.001)]}],allows:()=>false,candidateGate:()=>false});
 assert.equal(closed.results[0].outcome,'TP1');assert.equal(Object.keys(closed.state.positions).length,0);assert.equal(closed.events.length,0);
});
