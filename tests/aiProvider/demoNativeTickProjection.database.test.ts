import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {aiMappedPrice} from '../../supabase/functions/_shared/ai-opportunity-contract.ts';

const source=readFileSync('supabase/migrations/20261213130000_ai_execution_authority.sql','utf8');
const projection=source.slice(source.indexOf('create function public.ai_account_price_projection('),source.indexOf('revoke all on function public.ai_account_price_projection('));
const migration=readFileSync('supabase/migrations/20261219201221_mirror_native_tick_projection.sql','utf8');

test('approved sandbox projection agrees with the immutable native mapping before hashing and keeps source levels',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create schema hashibot_private;create role anon;create role authenticated;
   ${projection}
   create function hashibot_private.ai_demo_signal_mirror_scope(a jsonb) returns jsonb language sql as $$select a->'approval'$$;
   create table fixture(x jsonb);
   create function public.load_ai_execution_authorization_input(uuid,uuid,uuid) returns jsonb language plpgsql as $$
    declare result jsonb;a jsonb;
    begin
     select x into a from fixture;
     result:=public.ai_account_price_projection(a);
     result:=result||jsonb_build_object('ai_demo_signal_mirror',hashibot_private.ai_demo_signal_mirror_scope(a));
     return result||jsonb_build_object('evidence_hash',md5(result::text));
    end$$;`);
  await db.exec(migration);await db.exec(migration);
  const run=async(provider:string,environment:string,side:string,levels:number[],grant:Record<string,unknown>={})=>{
   const [stop,tp1,tp2]=levels;
   const approval={schema:'ai-demo-signal-mirror/v1',mode:'SAMPLE_ALL_PUBLISHED',accountId:'demo',customerId:'owner',approvedBy:'owner',
    provider:provider.toUpperCase(),environment:environment.toUpperCase(),...grant};
   const plan={market:'crypto',source:{instrumentType:'USDT_PERPETUAL'},side,stop,tp1,tp2};
   const input={account:{id:'demo',customer_id:'owner',provider,environment},approval,ai_opportunity:{plan},signal:{entry_low:7.848,entry_high:7.848},
    ai_evidence:{quote:{quoteCurrency:'USDT',observedAt:'2026-12-19T20:05:03.250Z'}},provider_evidence_id:'quote',contract:{kind:'CRYPTO',tick_size:0.001},
    strategy_plan:{provenance:{ai_origin:{}},risk_proposal:{},entry_plan:{}}};
   await db.exec('delete from fixture');
   await db.query('insert into fixture values($1::jsonb)',[JSON.stringify(input)]);
   const {rows:[row]}=await db.query<any>(`select v,md5((v-'evidence_hash')::text)=v->>'evidence_hash' as bound from (select load_ai_execution_authorization_input(null,null,null) v) z`);
   assert.equal(row.bound,true);assert.deepEqual(row.v.ai_opportunity.plan,plan);assert.deepEqual(row.v.ai_source_signal,input.signal);
   const {initial_stop,...targets}=row.v.strategy_plan.risk_proposal;
   assert.equal(initial_stop,row.v.signal.stop_loss);assert.equal(targets.tp1,row.v.signal.tp1);assert.equal(targets.tp2,row.v.signal.tp2);
   return row.v;
  };
  for(const [provider,environment] of [['bybit','demo'],['binance','testnet']]){
   for(const [side,levels] of [['sell',[7.85755,7.8020000000000005,7.8020000000000005]],['buy',[7.8020000000000005,7.909999999999999,7.989999999999999]],
    ['sell',[7.911,7.80201,7.799000001]],['buy',[7.8219,7.8819,7.9907]]] as const){
    const v=await run(provider,environment,side,[...levels]);
    for(const [i,role] of (['STOP','TP1','TP2'] as const).entries()){
     const expected=aiMappedPrice(v.ai_opportunity.plan,levels[i],role,v.strategy_plan.provenance.ai_origin.priceMapping);
     assert.ok(Math.abs(v.signal[['stop_loss','tp1','tp2'][i]]-expected)<1e-12);
    }
   }
  }
  for(const overrides of [{mode:null},{customerId:'other'},{accountId:'other'},{approvedBy:'other'},{environment:'LIVE'}]){
   assert.equal((await run('binance','testnet','sell',[7.85755,7.8020000000000005,7.8020000000000005],overrides)).signal.tp2,7.803);
  }
  assert.equal((await run('bybit','live','sell',[7.85755,7.8020000000000005,7.8020000000000005])).signal.tp2,7.803);
 }finally{await db.close();}
});
