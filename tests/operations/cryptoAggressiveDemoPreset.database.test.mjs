import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {accountSchema} from './support/accountSchema.mjs';

test('applies only fixed 5R and its limits atomically to an owned Crypto sandbox account',async()=>{
  const db=new PGlite();
  try {
    await db.exec(accountSchema.replace("('binance','bybit','MT5_PERSONAL','MT5_PROP')",
      "('binance','bybit','BINANCE','BYBIT','MT5_PERSONAL','MT5_PROP')"));
    for(const migration of ['20261112172016_account_strategy_selection.sql',
      '20261118233000_smart_growth_history.sql','20261207090000_apply_crypto_aggressive_demo.sql']){
      // The Smart Growth migration also contains unrelated history functions.
      const sql=await readFile('supabase/migrations/'+migration,'utf8');
      if(migration.startsWith('20261118233000')){
        const start=sql.indexOf('create or replace function public.admin_set_account_controls');
        const end=sql.indexOf('create or replace function public.persist_house_money_decision',start);
        await db.exec(sql.slice(start,end));
      }else await db.exec(sql);
    }
    const owner='11111111-1111-4111-8111-111111111111';
    const admin='22222222-2222-4222-8222-222222222222';
    const initial={preset:'GROWTH',allowedStrategies:['crypto.other']};
    const config={...initial,personalRiskProfile:'GROWTH_2PCT',houseMoney:'house-money/v1',
      riskPerTradePct:2,concurrentCryptoGuard:true,maxLeverage:10,maxConcurrentPositions:1,
      maxDailyDrawdownPct:6,maxTotalDrawdownPct:20,maxCorrelatedRiskPct:4.5,
      allowedSymbols:['BTCUSDT','ETHUSDT','SOLUSDT']};
    const strategy='crypto.launch-trend-pullback-48-1.5-5';
    await db.query("insert into profiles values($1,'admin')",[admin]);
    const seed=async(provider,environment)=>{
      const id=crypto.randomUUID();
      await db.query(`insert into connected_execution_accounts
       (id,customer_id,provider,environment,account_mode,credential_ref,policy_version,policy_overrides,execution_enabled,monitor_enabled)
       values($1,$2,$3,$4,'PERSONAL','vault','1',$5,true,true)`,[id,owner,provider,environment,{policy_configuration:initial}]);
      return id;
    };
    const apply=(id,{actor=admin,customer=owner,version='1',expected=initial,limits=config}={})=>
      db.query('select admin_apply_crypto_aggressive_demo($1,$2,$3,$4,$5,$6)',[actor,customer,id,version,expected,limits]);
    for(const [provider,environment] of [['binance','testnet'],['bybit','demo']]){
      const id=await seed(provider,environment);
      await assert.rejects(apply(id,{actor:owner}),/ADMIN_REQUIRED/);
      await assert.rejects(apply(id,{customer:admin}),/ACCOUNT_OWNERSHIP_REQUIRED/);
      await assert.rejects(apply(id,{version:'2'}),/ACCOUNT_CONFIGURATION_CHANGED_RELOAD/);
      await assert.rejects(apply(id,{limits:{...config,riskPerTradePct:5}}),/EXACT_CRYPTO_AGGRESSIVE_DEMO_LIMITS_REQUIRED/);
      await assert.rejects(apply(id,{limits:{...config,allowedStrategies:['crypto.changed']}}),/ACCOUNT_ASSIGNMENT_CHANGED_RELOAD_REQUIRED/);
      await apply(id);
      await assert.rejects(apply(id),/ACCOUNT_CONFIGURATION_CHANGED_RELOAD/);
      const row=(await db.query('select * from connected_execution_accounts where id=$1',[id])).rows[0];
      assert.deepEqual(row.policy_overrides.policy_configuration,{...config,allowedStrategies:[strategy]});
      assert.deepEqual(row.policy_overrides.admin_selected_strategies,[strategy]);
      assert.equal(row.execution_enabled,false);
      assert.equal(row.monitor_enabled,true);
      assert.equal(row.phase_h_certification_status,'REQUIRED');
    }
    await assert.rejects(apply(await seed('binance','live')),/CRYPTO_AGGRESSIVE_DEMO_ACCOUNT_REQUIRED/);
    const failed=await seed('binance','testnet');
    await db.exec(`create function reject_strategy_audit() returns trigger language plpgsql as $$
      begin
        if new.event_type='ACCOUNT_STRATEGIES_SELECTED' then raise exception 'STRATEGY_WRITE_FAILED'; end if;
        return new;
      end $$;
      create trigger reject_strategy_audit before insert on phase_h_audit_events
        for each row execute function reject_strategy_audit();`);
    await assert.rejects(apply(failed),/STRATEGY_WRITE_FAILED/);
    const untouched=(await db.query('select * from connected_execution_accounts where id=$1',[failed])).rows[0];
    assert.deepEqual(untouched.policy_overrides.policy_configuration,initial);
    assert.equal(untouched.execution_enabled,true);

  }finally{await db.close();}
});
