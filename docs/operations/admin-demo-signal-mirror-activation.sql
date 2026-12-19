-- REVIEWED TEMPLATE: bind every <...> value privately from the fresh,
-- explicitly approved account/configuration readback before execution.
-- Unbound UUID placeholders intentionally fail; never auto-select an account.
-- Keep the bound copy outside the public repository and preserve all guards.
-- Approved owner DEMO configuration only. Run after both calendar and mirror
-- migrations and the runtime release. This deliberately does not impersonate an
-- authenticated JWT or invoke any provider order. Normal scheduled workers see
-- only newly admitted subscriber plans created after approved_from.
begin;
do $activate$
declare a public.connected_execution_accounts;g public.ai_opportunity_program;
 approval hashibot_private.admin_demo_signal_mirrors;activation timestamptz:=clock_timestamp();
begin
 select * into a from public.connected_execution_accounts
 where id='<APPROVED_DEMO_ACCOUNT_UUID>'::uuid for update;
 if not found or a.customer_id is distinct from '<APPROVED_ADMIN_OWNER_UUID>'::uuid
 or a.execution_instance_id is distinct from '<APPROVED_EXECUTION_INSTANCE_UUID>'::uuid
 or lower(a.provider) is distinct from 'bybit' or lower(a.environment) is distinct from 'demo' or a.account_mode is distinct from 'PERSONAL'
 or a.provider_account_identity is distinct from '<VERIFIED_PROVIDER_ACCOUNT_IDENTITY>' or a.policy_version is distinct from '1.0.0'
 or a.enabled is distinct from true or a.execution_enabled is distinct from true or a.monitor_enabled is distinct from true
 or a.runtime_control is distinct from 'START' or a.launch_archived_at is not null or a.credential_ref is null or a.credentials_verified_at is null
 or a.policy_overrides#>>'{ai_execution,source}' is distinct from 'AI_ONLY'
 or a.policy_overrides#>>'{ai_execution,enabled}' is distinct from 'true'
 or a.policy_overrides#>>'{ai_execution,version}' is distinct from '3'
 or a.policy_overrides#>>'{ai_execution,personal_capital,approvalId}' is distinct from '<EXISTING_CAPITAL_APPROVAL_ID>'
 or a.policy_overrides#>>'{ai_execution,personal_capital,approvedBy}' is distinct from a.customer_id::text
 or a.policy_overrides#>>'{ai_execution,personal_capital,approvedAt}' is null
 or (a.policy_overrides#>>'{ai_execution,personal_capital,approvedAt}')::timestamptz>activation
 or (a.policy_overrides#>>'{ai_execution,personal_capital,riskPerTradePct}')::numeric is distinct from 3::numeric
 or not exists(select 1 from public.hashibot_profiles p where p.id=a.customer_id and p.role='admin')
 then raise exception 'EXACT_APPROVED_OWNER_BYBIT_DEMO_STATE_CHANGED';end if;
 if exists(select 1 from hashibot_private.admin_demo_signal_mirrors where account_id=a.id) then
  raise exception 'MIRROR_ALREADY_CONFIGURED_REVIEW_CURRENT_APPROVAL';end if;
 select * into g from public.ai_opportunity_program where id=1 for share;
 if not found or g.mode<>'PUBLISH' or g.approved_by is null or g.approved_at is null or g.approved_at>activation or g.valid_until<=activation
 or g.scalp_enabled is distinct from true or g.intraday_enabled is distinct from true or g.swing_enabled is distinct from true
 then raise exception 'CURRENT_APPROVED_ALL_STYLE_SOURCE_REQUIRED';end if;
 insert into hashibot_private.admin_demo_signal_mirrors(account_id,customer_id,execution_instance_id,credential_ref,provider_account_identity,account_policy_version,
 approved_by,approved_from,valid_until,enabled,reason)
 values(a.id,a.customer_id,a.execution_instance_id,a.credential_ref::text,a.provider_account_identity,a.policy_version,a.customer_id,activation,
 least(activation+interval '31 days',g.valid_until),true,'Owner approved subscriber signal quality sampling on this Bybit demo on 19 Dec 2026; all styles; no discretionary cooldown or aggregate/count cap; per-order allocation, margin, protection and provider backoff retained.')
 returning * into approval;
 insert into public.phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata)
 values(a.customer_id,a.id,a.customer_id,'ADMIN_DEMO_SUBSCRIBER_MIRROR_SAVED',jsonb_build_object('approvalId',approval.approval_id,'version',approval.version,
 'enabled',true,'approvedFrom',approval.approved_from,'validUntil',approval.valid_until,'futureSignalsOnly',true,'source','SUBSCRIBER_SIGNALS',
 'discretionaryLimits','BYPASS_FOR_DEMO_SAMPLING','providerBackoffPreserved',true,'nativeProtectionPreserved',true,'perOrderCapitalGrantPreserved',true,
 'sourcePolicyVersion',g.version,'reference','Explicit owner approval in 19 Dec 2026 implementation request; guarded database-admin configuration, no synthetic JWT.'));
end $activate$;
select account_id,approval_id,version,enabled,approved_from,valid_until
from hashibot_private.admin_demo_signal_mirrors where account_id='<APPROVED_DEMO_ACCOUNT_UUID>';
commit;
