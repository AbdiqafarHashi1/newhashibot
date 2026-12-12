import {PGlite} from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
const owner='ba732abc-1051-4f14-ba5a-d8d922a9e050',account='7314baae-4303-4601-b06d-b4c78096ab1c',admin='084c101c-55f7-418a-807d-c873b6175f56',proof='7be8bd1c-a8a7-4a86-b808-869bfed1808c',demo='8792a7db-d2c8-45fe-b4ee-e8e32b6ec85a';
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role service_role;create role anon;create role authenticated;create schema auth;
 create function auth.role() returns text language sql as $$select coalesce(nullif(current_setting('request.role',true),''),'service_role')$$;
 create table connected_execution_accounts(id uuid,customer_id uuid,environment text,policy_version text,policy_preset text,policy_overrides jsonb);
 create table account_live_permissions(execution_account_id uuid,customer_id uuid,expires_at timestamptz,authorized_at timestamptz,revoked_at timestamptz,maximum_equity numeric,maximum_risk_pct numeric,policy_version text,policy_configuration jsonb,certification_run_id uuid,demo_account_id uuid);
 create table customer_system_certification_runs(id uuid,execution_account_id uuid,customer_id uuid,status text,protection_state text,strategy_id text,strategy_version text);
 create function execution_environment_permitted(uuid) returns boolean language sql as $$select true$$;`);
 const sql=readFileSync(new URL('../../supabase/migrations/20261212131000_cell47_customer_execution_scope.sql',import.meta.url),'utf8');
 await db.exec(sql.split('do $patch$')[0]);
 await db.query(`insert into connected_execution_accounts values($1,$2,'live','v1','PROP_FIRM','{"policy_configuration":{"riskPerTradePct":0.25}}')`,[account,owner]);
 await db.query(`insert into account_live_permissions values($1,$2,clock_timestamp()+interval '1 hour',clock_timestamp()-interval '1 hour',null,25000,.25,'v1','{"preset":"PROP_FIRM","riskPerTradePct":0.25}',$3,$4)`,[account,owner,proof,demo]);
 await db.query(`insert into customer_system_certification_runs values($1,$2,$3,'PASSED','VERIFIED','C2_DONCHIAN','cell47/v1')`,[proof,demo,owner]);
 return db;
}
test('Cell47 SQL rejects missing, revoked, stale-policy, excessive-risk and mismatched-engine live grants',async()=>{
 const db=await fixture();try{
  const check=async(engine='C2_DONCHIAN',equity=10000,risk=.25)=>(await db.query('select cell47_live_entry_authorized($1,$2,$3,$4) ok',[account,engine,equity,risk])).rows[0].ok;
  assert.equal(await check(),true);assert.equal(await check('C1_FVG'),false);assert.equal(await check('C2_DONCHIAN',25001),false);assert.equal(await check('C2_DONCHIAN',10000,.251),false);
  assert.equal(await check('C2_DONCHIAN','NaN'),false);assert.equal(await check('C2_DONCHIAN',10000,'Infinity'),false);
  await db.exec('update account_live_permissions set maximum_equity=null');assert.equal(await check(),false);
  await db.exec("update account_live_permissions set maximum_equity=25000,revoked_at=clock_timestamp()");assert.equal(await check(),false);
  await db.exec("update account_live_permissions set revoked_at=null,policy_version='stale'");assert.equal(await check(),false);
  await db.exec("update account_live_permissions set policy_version='v1',expires_at=clock_timestamp()-interval '1 second'");assert.equal(await check(),false);
  await db.exec("update account_live_permissions set expires_at=clock_timestamp()+interval '1 hour';update customer_system_certification_runs set protection_state='MISSING'");assert.equal(await check(),false);
  await db.exec("update customer_system_certification_runs set protection_state='VERIFIED';set request.role='authenticated'");assert.equal(await check(),false);
 }finally{await db.close();}
});
test('Cell47 SQL binds customer selections and native adapters without promoting a Hyro demo contract to live',async()=>{
 const db=await fixture();try{
  const scope={schema:'cell47-account-selection/v1',customer_id:owner,execution_account_id:account,provider:'MT5_PROP',environment:'live',mode:'PROP_EVALUATION',selected_by:admin,availability_authority:'OWNER_APPROVED_EXTERNAL_TEST'};
  const rules={firm_profile:'CFT_2STEP',account_stage:'PHASE_1',demo_product:'TWO_STEP',strategy_lineup:['C2_DONCHIAN'],strategy_selection:scope};
  const check=async(r=rules,p='MT5_PROP',env='live')=>(await db.query('select cell47_customer_selection_valid($1,$2,$3,$4,$5,$6) ok',[JSON.stringify(r),account,owner,p,env,admin])).rows[0].ok;
  assert.equal(await check(),true);
  for(const patch of [{customer_id:admin},{execution_account_id:demo},{selected_by:owner},{environment:'demo'},{mode:'PROP_FUNDED'}])assert.equal(await check({...rules,strategy_selection:{...scope,...patch}}),false);
  assert.equal(await check({...rules,strategy_lineup:['crypto.custom-evaluation-retest-v2']}),false);
  assert.equal(await check({...rules,strategy_lineup:['C1_FVG','C1_FVG']}),false);
  const hyro={...rules,firm_profile:'HYRO_BYBIT_2STEP',account_stage:'FUNDED',demo_product:'INSTANT',strategy_lineup:['crypto.custom-instant-retest-v2'],strategy_selection:{...scope,provider:'BYBIT',environment:'demo',mode:'PROP_INSTANT'}};
  assert.equal(await check(hyro,'bybit','demo'),true);
  assert.equal(await check({...hyro,strategy_selection:{...hyro.strategy_selection,environment:'live'}},'bybit','live'),false);
 }finally{await db.close();}
});
