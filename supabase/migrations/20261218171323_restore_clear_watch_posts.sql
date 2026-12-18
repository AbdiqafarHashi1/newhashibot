begin;

-- The owner expects clearly labelled WATCH / wait-for-confirmation posts.
-- The presentation release muted them while the scanner continued creating
-- plans. Restore this optional content switch for new, qualified publications.
-- Existing Free sampling, source proofs and Admin-only stop routing still apply.
update public.telegram_channel_content_policy
 set content=jsonb_set(content,'{conditional_setups}','true'::jsonb),
     version=version+1,updated_at=clock_timestamp()
 where audience in('FREE','VIP_CRYPTO','VIP_FOREX_GOLD')
 and content->'conditional_setups' is distinct from 'true'::jsonb;

-- Deliberately keep discard cutoffs and suppressed work unchanged: an expired
-- watch must never reappear as a fresh setup when a content switch is reopened.
commit;
