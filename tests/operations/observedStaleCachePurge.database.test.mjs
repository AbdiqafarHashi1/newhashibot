import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const migration=await readFile('supabase/migrations/20261216030321_observed_stale_cache_purge.sql','utf8');
async function fixture(){
 const db=new PGlite();
 await db.exec(`
 create table candles(id integer primary key,timeframe text,open_time timestamptz);
 create table hashibot_retention_archive(id integer primary key,source_table text,archived_at timestamptz);
 create table execution_orders(id integer primary key,status text);insert into execution_orders values(1,'protected');
 create table commerce_payment_attempts(id integer primary key,state text);insert into commerce_payment_attempts values(1,'SUCCEEDED');
 create table runtime_controls(id boolean primary key,enabled boolean);insert into runtime_controls values(true,false);
 create table restaurant_orders(id integer primary key,status text);insert into restaurant_orders values(1,'paid');
 `);
 return db;
}
async function snapshot(db){
 const names=['candles','hashibot_retention_archive','execution_orders','commerce_payment_attempts','runtime_controls','restaurant_orders'];
 return Object.fromEntries(await Promise.all(names.map(async table=>[table,(await db.query(`select * from ${table} order by id`)).rows])));
}
async function rejectWithoutChange(db,pattern){
 const before=await snapshot(db);
 await db.exec('begin');
 await assert.rejects(db.exec(migration),pattern);
 await db.exec('rollback');
 assert.deepEqual(await snapshot(db),before);
}
async function seedWrongCohort(db){
 await db.exec("insert into candles values(1,'5m','2026-06-16T03:10:00Z');insert into hashibot_retention_archive values(1,'candles','2026-07-08T21:45:29.427344Z')");
}

test('a fresh database with both cache tables empty skips purge and leaves all records and runtime flags unchanged',async()=>{
 const db=await fixture();try{
  const before=await snapshot(db);await db.exec('begin');await db.exec(migration);await db.exec('commit');
  assert.deepEqual(await snapshot(db),before);
 }finally{await db.close();}
});

test('a nonempty wrong cohort and a partially empty cohort fail closed without a generated bulk fixture',async()=>{
 const db=await fixture();try{
  await seedWrongCohort(db);await rejectWithoutChange(db,/OBSERVED_CANDLE_COHORT_CHANGED/);
  await db.exec('delete from candles');await rejectWithoutChange(db,/OBSERVED_CANDLE_COHORT_CHANGED/);
 }finally{await db.close();}
});

test('new incoming foreign keys, mutation triggers or ownership changes block the nonempty purge',async()=>{
 const db=await fixture();try{
  await seedWrongCohort(db);
  await db.exec('create table cache_evidence(id integer primary key,candle_id integer references candles(id));insert into cache_evidence values(1,1)');
  await rejectWithoutChange(db,/OBSERVED_CACHE_DEPENDENCY_CHANGED/);
  assert.equal((await db.query('select count(*) n from cache_evidence')).rows[0].n,1);
  await db.exec('drop table cache_evidence');
  await db.exec(`
   create function forbid_truncate() returns trigger language plpgsql as $$begin raise exception 'TRIGGER_MUST_NOT_RUN';end$$;
   create trigger unexpected_cache_trigger before truncate on candles for each statement execute function forbid_truncate();
  `);
  await rejectWithoutChange(db,/OBSERVED_CACHE_DEPENDENCY_CHANGED/);
  await db.exec('drop trigger unexpected_cache_trigger on candles;create role different_owner;alter table candles owner to different_owner');
  await rejectWithoutChange(db,/OBSERVED_CACHE_OWNERSHIP_CHANGED/);
 }finally{await db.close();}
});
