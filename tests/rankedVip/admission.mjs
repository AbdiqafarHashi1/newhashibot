import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const sql=file=>readFileSync('supabase/migrations/'+file+'.sql','utf8');
const db=new PGlite();
try{
 await db.exec(`create schema hashibot_private;
 create role service_role;create role anon;create role authenticated;
 create table hashibot_private.strategy_gpt_candidates(candidate_key text);
 create table public.ai_opportunity_program(id int);
 create table public.ai_opportunity_runs(id uuid);
 create table public.ai_standard_consumer_catalog(id int);
 create table public.ai_opportunity_plans(plan jsonb,mode text,created_at timestamptz,status text,state jsonb);
 create function public.fixture_time() returns timestamptz language sql as $$select current_setting('test.time')::timestamptz$$;
 set test.time = '2030-05-02 17:00:00+03';`);
 const fn=sql('20261223104602_owner_rule_shadow_and_demo_delivery').split('CREATE OR REPLACE FUNCTION public.admit_strategy_gpt_opportunity')[1].split('$function$;')[0];
 await db.exec('CREATE OR REPLACE FUNCTION public.admit_strategy_gpt_opportunity'+fn+'$function$;');
 const sig='public.admit_strategy_gpt_opportunity(text,jsonb,text,jsonb,jsonb)';
 await db.exec('revoke all on function '+sig+' from public; grant execute on function '+sig+' to service_role');
 let migration=sql('20261227020513_ranked_vip_admission');
 await db.exec(migration.replaceAll('clock_timestamp()','public.fixture_time()').replace('transaction_timestamp()','public.fixture_time()'));
 const setup=(market='crypto',sourceSymbol='BTCUSDT',side='buy')=>({
   origin:'STRATEGY_GPT',market,sourceSymbol,side,expiresAt:'2030-05-02 17:04:00+03',
   source:{closedAt:'2030-05-02 17:00:00+03'},
   collaboration:{schema:'strategy-gpt-collaboration/v1',contextDecision:'APPROVE',contextRunId:'run',
    strategyId:'BREAKOUT_RETEST',contextExpiresAt:'2030-05-02 17:09:00+03',candidateCreatedAt:'2030-05-02 17:00:00+03'},
   provenance:{provider:'openai',generationId:'gen'}
 });
 const gate=async x=>(await db.query('select hashibot_private.ranked_vip_hold($1::jsonb) reason',[JSON.stringify(x)])).rows[0].reason;
 const existing=async(p,mins,mode='PUBLISH')=>db.query("insert into ai_opportunity_plans(plan,mode,created_at) values($1::jsonb,$2,fixture_time()-$3::int*interval '1 minute')",[JSON.stringify(p),mode,mins]);
 const p=setup(),fx=setup('forex','EURUSDUSDT');
 assert.equal(await gate(p),null);
 const gold={...setup('forex','XAUUSDT'),timeframe:'5m'};
 assert.equal(await gate(gold),null);assert.equal(await gate({...gold,timeframe:'1m'}),'VIP_PAPER_ONLY');
 assert.equal(await gate({...gold,timeframe:'15m'}),null);
 assert.equal(await gate(setup('forex','USDZAR')), 'VIP_PAPER_ONLY');
 await existing(setup('crypto','OTHER'),180);
 await db.exec("update ai_opportunity_plans set status='CLOSED',state=jsonb_build_object('closeReason','SL','closedAt',fixture_time()-interval '1 hour')");
 assert.equal(await gate(p),null);
 await db.exec("insert into ai_opportunity_plans select plan,mode,created_at,status,jsonb_set(state,'{closedAt}',to_jsonb(fixture_time()-interval '30 minutes')) from ai_opportunity_plans");
 assert.equal(await gate(p),null);assert.equal(await gate(fx),null);
 await db.exec("update ai_opportunity_plans set state=jsonb_set(state,'{closedAt}',to_jsonb(fixture_time()-interval '1 day'))");
 assert.equal(await gate(p),null);await db.exec('truncate ai_opportunity_plans');
 const bad=structuredClone(p);bad.collaboration.contextDecision='HOLD';assert.equal(await gate(bad),'VIP_APPROVAL_REQUIRED');
 bad.collaboration.contextDecision='APPROVE';bad.collaboration.strategyId='LIQUIDITY_SWEEP_REVERSAL';assert.equal(await gate(bad),'VIP_PAPER_ONLY');
 for(let i=0;i<25;i++){
  await existing(setup('crypto','COIN'+i),1+i);
  await existing(fx,1+i);
 }
 assert.equal(await gate(p),null);assert.equal(await gate(fx),null);
 await db.exec("set test.time='2030-05-03 00:00:05+03'");
 const fresh=JSON.parse(JSON.stringify(p).replaceAll('05-02 17','05-03 00'));
 await existing(fresh,0);
 assert.equal(await gate(fresh),null);
 assert.equal(await gate(p),'VIP_RANKED_QUOTE_EXPIRED');
 console.log('Uncapped VIP gate passed with recent entries, same exposure, stop history, 25 admissions, rollover and expiry.');
}finally{await db.close();}
