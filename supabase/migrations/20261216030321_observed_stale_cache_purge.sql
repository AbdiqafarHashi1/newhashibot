-- One-time purge of the exact obsolete runtime cache observed on 2026-12-16.
-- Source/receipt tracking is required: apply this file as a forward migration.
-- A fresh empty database is a no-op. Any nonempty changed cohort fails closed.
-- No auth/payment/access/trade/signal/queue/research record or runtime flag changes.
set local lock_timeout='1s';
set local statement_timeout='20s';
do $$
declare
 candle_relation regclass:=to_regclass('public.candles');
 archive_relation regclass:=to_regclass('public.hashibot_retention_archive');
 candle_count bigint;archive_count bigint;bad_candles bigint;bad_archive bigint;
 first_candle timestamptz;last_candle timestamptz;first_archive timestamptz;last_archive timestamptz;
 frame_5m bigint;frame_15m bigint;frame_1h bigint;frame_4h bigint;
begin
 if candle_relation is null or archive_relation is null then raise exception 'OBSERVED_CACHE_TABLES_REQUIRED';end if;
 if exists(select 1 from pg_class where oid in(candle_relation,archive_relation) and relkind<>'r') then
  raise exception 'OBSERVED_CACHE_TABLE_TYPE_CHANGED';
 end if;
 -- Protect the predicate checks from concurrent inserts, updates and DDL.
 lock table only public.candles,only public.hashibot_retention_archive in access exclusive mode;
 select count(*),min(open_time),max(open_time),
  count(*) filter(where open_time is null or open_time>=now()-interval '30 days' or timeframe is null or timeframe not in('5m','15m','1h','4h')),
  count(*) filter(where timeframe='5m'),count(*) filter(where timeframe='15m'),
  count(*) filter(where timeframe='1h'),count(*) filter(where timeframe='4h')
 into candle_count,first_candle,last_candle,bad_candles,frame_5m,frame_15m,frame_1h,frame_4h
 from only public.candles;
 select count(*),min(archived_at),max(archived_at),
  count(*) filter(where source_table is distinct from 'candles' or archived_at is null or archived_at>=now()-interval '30 days')
 into archive_count,first_archive,last_archive,bad_archive from only public.hashibot_retention_archive;
 if candle_count=0 and archive_count=0 then return;end if;
 if exists(select 1 from pg_class where oid in(candle_relation,archive_relation) and pg_get_userbyid(relowner)<>'postgres') then
  raise exception 'OBSERVED_CACHE_OWNERSHIP_CHANGED';
 end if;
 if exists(select 1 from pg_constraint where contype='f' and confrelid in(candle_relation,archive_relation))
 or exists(select 1 from pg_trigger where not tgisinternal and tgrelid in(candle_relation,archive_relation))
 or exists(select 1 from pg_inherits where inhparent in(candle_relation,archive_relation) or inhrelid in(candle_relation,archive_relation)) then
  raise exception 'OBSERVED_CACHE_DEPENDENCY_CHANGED';
 end if;
 if candle_count<>441259 or bad_candles<>0
 or first_candle is distinct from timestamptz '2026-06-16 03:10:00+00'
 or last_candle is distinct from timestamptz '2026-07-08 17:30:00+00'
 or frame_5m<>271360 or frame_15m<>123516 or frame_1h<>45984 or frame_4h<>399 then
  raise exception 'OBSERVED_CANDLE_COHORT_CHANGED';
 end if;
 if archive_count<>105000 or bad_archive<>0
 or first_archive is distinct from timestamptz '2026-07-08 21:45:29.427344+00'
 or last_archive is distinct from timestamptz '2026-07-09 06:37:38.633983+00' then
  raise exception 'OBSERVED_ARCHIVE_COHORT_CHANGED';
 end if;
 -- ONLY + RESTRICT, never CASCADE or a generic table list.
 truncate table only public.candles,only public.hashibot_retention_archive restrict;
end$$;
