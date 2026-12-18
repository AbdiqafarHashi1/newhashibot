import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const migration=readFileSync('supabase/migrations/20261218171312_scanner_ai_deadlines.sql','utf8');
const bootstrap=readFileSync('supabase/migrations/20260603172107_036_cron_pg_token_auth_fix.sql','utf8');
const scanner='hashibot_scheduled_market_scanner_5m';
const url='https://uqiwbzfcntlcyyewawfc.supabase.co/functions/v1/scheduled-market-scanner';
const current=(timeout=90000)=>`select net.http_post(url := '${url}',headers := jsonb_build_object('Content-Type','application/json','x-scanner-cron-secret',(select decrypted_secret from vault.decrypted_secrets where id='11111111-1111-4111-8111-111111111111'::uuid)),body := '{"source":"pg_cron","custom":"retain this exact value"}'::jsonb,timeout_milliseconds := ${timeout});`;

async function fixture(){
 const db=new PGlite();
 await db.exec(`
  create schema cron;
  create table public.ai_opportunity_program(id integer primary key,bybit_first boolean,version integer,timeout_ms integer,updated_at timestamptz,
   constraint ai_opportunity_program_timeout_ms_check check(timeout_ms between 1000 and 30000));
  create table public.phase_o_agent_configurations(role text primary key,timeout_ms integer,updated_at timestamptz,
   constraint phase_o_agent_configurations_timeout_ms_check check(timeout_ms between 1000 and 30000));
  insert into ai_opportunity_program values(1,true,11,30000,now());
  insert into phase_o_agent_configurations values('CONTENT_PROOF',30000,now()),('CUSTOMER_GUIDE',15000,now());
  create table public.scanner_config(id integer primary key,cron_job_active boolean,cron_job_name text,updated_at timestamptz);
  insert into scanner_config values(1,false,null,now());
  create table cron.job(jobid bigint generated always as identity primary key,jobname text unique,schedule text,command text,active boolean default false);
  create table cron.alter_calls(jobid bigint,command text);
  create function cron.schedule(p_name text,p_schedule text,p_command text) returns bigint language sql as $$
   insert into cron.job(jobname,schedule,command) values($1,$2,$3) returning jobid
  $$;
  create function cron.unschedule(p_id bigint) returns boolean language sql as $$
   delete from cron.job where jobid=$1 returning true
  $$;
  create function cron.alter_job(p_id bigint,command text) returns void language plpgsql as $$begin
   update cron.job j set command=alter_job.command where jobid=p_id;
   insert into cron.alter_calls values(p_id,command);
  end$$;
 `);
 return db;
}

test('scanner deadline migration preserves the live command and other jobs, and is idempotent at 130s',async()=>{
 const db=await fixture();
 try{
  const original=current();
  await db.query('select cron.schedule($1,$2,$3)',[scanner,'*/5 * * * *',original]);
  await db.query('select cron.schedule($1,$2,$3)',['unrelated-scanner-copy','7 * * * *',original]);
  const before=(await db.query('select * from cron.job order by jobid')).rows;
  await db.exec(migration);
  const after=(await db.query('select * from cron.job order by jobid')).rows;
  assert.deepEqual(after[0],{...before[0],command:original.replace('timeout_milliseconds := 90000','timeout_milliseconds := 130000')});
  assert.deepEqual(after[1],before[1]);
  const program=(await db.query('select version,timeout_ms from ai_opportunity_program')).rows;
  assert.deepEqual(program,[{version:12,timeout_ms:60000}]);
  await db.exec(migration);
  assert.deepEqual((await db.query('select * from cron.job order by jobid')).rows,after);
  assert.deepEqual((await db.query('select version,timeout_ms from ai_opportunity_program')).rows,program);
  assert.equal((await db.query('select count(*)::int n from cron.alter_calls')).rows[0].n,1);
  assert.equal((await db.query("select timeout_ms from phase_o_agent_configurations where role='CUSTOMER_GUIDE'")).rows[0].timeout_ms,15000);
  const existing130=current(130000).replace('timeout_milliseconds := 130000','timeout_milliseconds:=130000');
  await db.query('update cron.job set command=$1 where jobname=$2',[existing130,scanner]);
  await db.exec(migration);
  assert.equal((await db.query('select command from cron.job where jobname=$1',[scanner])).rows[0].command,existing130);
  assert.equal((await db.query('select count(*)::int n from cron.alter_calls')).rows[0].n,1,'An already-correct 130s command is not reformatted or rescheduled');
 }finally{await db.close();}
});

test('fresh replay uses the actual migration 036 SQL and only appends its missing timeout',async()=>{
 const db=await fixture();
 try{
  await db.exec(bootstrap);
  const before=(await db.query('select * from cron.job order by jobid')).rows;
  const original=String(before.find(row=>row.jobname===scanner)!.command);
  assert.doesNotMatch(original,/timeout_milliseconds/i);
  assert.match(original,/Authorization.*Bearer/);
  await db.exec(migration);
  const after=(await db.query('select * from cron.job order by jobid')).rows;
  const changed=String(after.find(row=>row.jobname===scanner)!.command);
  assert.equal(changed.replace(', timeout_milliseconds := 130000',''),original,'All original SQL bytes, including credentials expression, URL, body and alias, remain intact');
  for(const row of before)assert.deepEqual(after.find(candidate=>candidate.jobid===row.jobid),row.jobname===scanner?{...row,command:changed}:row);
  await db.exec(migration);
  assert.deepEqual((await db.query('select * from cron.job order by jobid')).rows,after);
 }finally{await db.close();}
});

test('unexpected scanner commands fail transactionally and never modify a job',async()=>{
 const db=await fixture();
 try{
  await db.query('select cron.schedule($1,$2,$3)',[scanner,'*/5 * * * *',current()]);
  for(const command of [
   current(900000),current(10000),current()+' select 1;',
   current().replace('scheduled-market-scanner','market-scanner'),
   current().replace('timeout_milliseconds := 90000','timeout_milliseconds := 90000, timeout_milliseconds := 90000'),
   current().replace(',timeout_milliseconds := 90000',''),
  ]){
   await db.query('update cron.job set command=$1 where jobname=$2',[command,scanner]);
   await assert.rejects(db.exec(migration),/SCANNER_CRON_(COMMAND|TIMEOUT)_UNEXPECTED/);
   await db.exec('rollback');
   assert.equal((await db.query('select command from cron.job where jobname=$1',[scanner])).rows[0].command,command);
   assert.equal((await db.query('select count(*)::int n from cron.alter_calls')).rows[0].n,0);
   assert.equal((await db.query('select timeout_ms from ai_opportunity_program')).rows[0].timeout_ms,30000);
  }
 }finally{await db.close();}
});
