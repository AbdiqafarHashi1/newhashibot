import test from 'node:test';
import assert from 'node:assert/strict';
import {CRYPTO_SIGNAL_EXECUTION_POOL,cryptoExecutionProposals,type ExecutionCandidateScope} from '../../supabase/functions/_shared/crypto-execution-signal-candidates.ts';
import type {LifecycleEvent} from '../../supabase/functions/_shared/vip-engine/types.ts';
import type {NativeEvent} from '../../supabase/functions/_shared/vip-engine/native-reference.ts';
const now=Date.UTC(2026,5,1,12),timestamp=new Date(now).toISOString();
const e:Extract<LifecycleEvent,{signal_status:'CONFIRMED'}>={signal_status:'CONFIRMED',strategy_id:'basis_shock',strategy_version:'1.0.0',channel:'vip_crypto',symbol:'AAVEUSDT',direction:'LONG',entry_price:100,sl:96,tp1:108,tp2:108,entry_low:99,entry_high:101,management:'FULL_TARGET',setup_frame:'1h',exit_by:new Date(now+86400000).toISOString(),entry_expires_at:new Date(now+900000).toISOString(),timestamp_utc:timestamp,parent_conditional_id:'vip-v1:basis_shock:AAVEUSDT:LONG:'+now,atr:1,regime_tag:'flow',ranking_reason:'closed setup'};
const scope:ExecutionCandidateScope={mode:'PERSONAL_SMART',venue:'USDT_PERPETUAL',strategy:'basis_shock',version:'1.0.0',symbols:['AAVEUSDT']};
test('all eleven Crypto VIP engines are represented with native venue separation',()=>{
 assert.equal(CRYPTO_SIGNAL_EXECUTION_POOL.length,11);
 assert.equal(CRYPTO_SIGNAL_EXECUTION_POOL.filter(x=>x.venue==='SPOT').length,7);
 assert.equal(CRYPTO_SIGNAL_EXECUTION_POOL.filter(x=>x.venue==='USDT_PERPETUAL').length,4);
});
test('private candidate conversion requires a separate mode-specific instrument scope and does not use publication status',()=>{
 assert.equal(cryptoExecutionProposals([e],'PERSONAL_SMART','USDT_PERPETUAL',[],now).length,0);
 assert.equal(cryptoExecutionProposals([e],'FUNDED','USDT_PERPETUAL',[scope],now).length,0);
 assert.equal(cryptoExecutionProposals([e],'PERSONAL_SMART','SPOT',[scope],now).length,0);
 assert.equal(cryptoExecutionProposals([e],'PERSONAL_SMART','USDT_PERPETUAL',[{...scope,symbols:['ETHUSDT']}],now).length,0);
 const p=cryptoExecutionProposals([e,e],'PERSONAL_SMART','USDT_PERPETUAL',[scope],now);
 assert.equal(p.length,1);assert.equal(p[0].sourceTarget,108);assert.equal(p[0].sourceExitAt,now+86400000);
});
test('stale, future, wrong-version or invalid bracket events are not executable proposals',()=>{
 for(const bad of [{...e,entry_expires_at:timestamp},{...e,timestamp_utc:new Date(now+1).toISOString()},{...e,strategy_version:'2.0.0'},{...e,sl:102},{...e,tp1:99},{...e,parent_conditional_id:'fake'}])
 assert.equal(cryptoExecutionProposals([bad],'PERSONAL_SMART','USDT_PERPETUAL',[scope],now).length,0);
});
test('native Spot ROI geometry stays target-free and cannot be routed as a perpetual',()=>{
 const spot:NativeEvent={signal_status:'CONFIRMED',management:'NATIVE_REFERENCE',strategy_id:'EXT-SPOT-ADXMomentum',strategy_version:'1.0.0',symbol:'ETHUSDT',direction:'LONG',channel:'vip_crypto',instrument:'SPOT',track:'INTRADAY',expected_holding:'Native exit',setup_frame:'1h',timestamp_utc:timestamp,entry_price:100,entry_low:95,entry_high:105,sl:75,entry_expires_at:new Date(now+300000).toISOString(),parent_conditional_id:'vip-v1:EXT-SPOT-ADXMomentum:ETHUSDT:LONG:'+now,native_terms:{indicator_exit:true,roi:[[0,.01]]}};
 const allowed:ExecutionCandidateScope={...scope,venue:'SPOT',strategy:spot.strategy_id,symbols:['ETHUSDT']};
 assert.equal(cryptoExecutionProposals([spot],'PERSONAL_SMART','USDT_PERPETUAL',[{...allowed,venue:'USDT_PERPETUAL'}],now).length,0);
 const p=cryptoExecutionProposals([spot],'PERSONAL_SMART','SPOT',[allowed],now);
 assert.equal(p.length,1);assert.equal(p[0].sourceTarget,null);assert.equal(p[0].sourceExitAt,null);
});
