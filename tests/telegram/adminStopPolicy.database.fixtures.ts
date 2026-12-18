import {readFileSync} from 'node:fs';
import type {PGlite} from '@electric-sql/pglite';

/** Apply the final delivery migrations over the actual AI/content-control fixture. */
export async function installAdminStopPresentation(db:PGlite,{frozenClock=false}={}){
 await db.exec(`alter table canonical_telegram_delivery_parts add column if not exists first_delivered_message_id text;
  alter table canonical_telegram_delivery_parts add column if not exists first_delivered_chat_id text;
  alter table canonical_telegram_delivery_parts add column if not exists first_delivered_at timestamptz;
  insert into telegram_audience_configuration values('ADMIN','-1009876543210',true,now()) on conflict(audience) do nothing;`);
 const receipts=readFileSync('supabase/migrations/20261214082450_owner_weekly_exports_and_guidance.sql','utf8');
 let capture=receipts.slice(receipts.indexOf('create function hashibot_private.owner_review_capture_delivery'),receipts.indexOf('create table hashibot_private.owner_guidance_versions'));
 if(frozenClock)capture=capture.replace(/\b(?:clock_timestamp|now)\(\)/g,'public.fixture_ai_now()');
 await db.exec(capture);
 for(const name of ['20261218132000_telegram_presentation_policy.sql','20261218133000_admin_only_stop_outcomes.sql']){
  let sql=readFileSync('supabase/migrations/'+name,'utf8');
  if(frozenClock)sql=sql.replace(/\b(?:clock_timestamp|now)\(\)/g,'public.fixture_ai_now()');
  await db.exec(sql);
 }
}
