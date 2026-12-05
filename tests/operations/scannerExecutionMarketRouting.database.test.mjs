import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('confirmed scanner signals enter only their matching Personal or Prop provider queues', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema auth;
      create function auth.role() returns text language sql as $$select current_setting('test.role')$$;
      set test.role = 'service_role';
      create table connected_execution_accounts(id text primary key, customer_id text, provider text,
        account_mode text, enabled boolean default true, execution_enabled boolean default true,
        runtime_control text default 'START', policy_profile_id text default 'profile', policy_version text default 'v1');
      create table signals(id text primary key, market_type text, source text default 'scanner',
        status text default 'active', mode_slug text default 'conditional_execution',
        signal_identity text default 'canonical', expires_at timestamptz default now()+interval '90 seconds');
      create table conditional_execution_links(signal_id text, state text);
      create table account_signal_authorization_jobs(customer_id text, execution_account_id text, signal_id text,
        policy_version text, state text default 'PENDING', last_error text, updated_at timestamptz,
        unique(execution_account_id,signal_id,policy_version));
      create function execution_environment_permitted(id text) returns boolean language sql as $$select id<>'unapproved'$$;
      insert into connected_execution_accounts (id,customer_id,provider,account_mode) values
        ('binance','owner','binance','PERSONAL'), ('bybit','owner','bybit','PERSONAL'),
        ('personal','owner','MT5_PERSONAL','PERSONAL'), ('challenge','owner','MT5_PROP','PROP_EVALUATION'),
        ('funded','owner','MT5_PROP','PROP_FUNDED'), ('instant','owner','MT5_PROP','PROP_INSTANT'),
        ('foreign-mode','owner','BYBIT','PROP_FUNDED'), ('unapproved','owner','BINANCE','PERSONAL');
      insert into signals (id,market_type) values ('btc','crypto'),('xau','forex'),('usd','forex'),
        ('publication-only','crypto'),('unconfirmed','crypto');
      update signals set status='waiting' where id='unconfirmed';
      insert into conditional_execution_links values
        ('btc','PROJECTED'),('xau','PROJECTED'),('usd','PROJECTED'),('unconfirmed','PROJECTED');
    `);
    await db.exec(await readFile('supabase/migrations/20261205090100_route_scanner_execution_by_market.sql', 'utf8'));
    const queue = async () => (await db.query('select enqueue_production_account_authorizations() as count')).rows[0].count;
    assert.equal(await queue(), 8);
    assert.equal(await queue(), 0);
    const jobs = await db.query('select execution_account_id as account, signal_id as signal from account_signal_authorization_jobs order by 1,2');
    assert.deepEqual(jobs.rows, [
      { account: 'binance', signal: 'btc' }, { account: 'bybit', signal: 'btc' },
      ...['challenge','funded','personal'].flatMap(account => ['usd','xau'].map(signal => ({ account, signal }))),
    ]);
    await db.exec("set test.role='authenticated'");
    await assert.rejects(queue(), /SERVICE_ROLE_REQUIRED/);
  } finally {
    await db.close();
  }
});
