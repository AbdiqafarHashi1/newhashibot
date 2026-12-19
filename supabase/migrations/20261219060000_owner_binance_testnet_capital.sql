-- Owner-approved Binance personal testnet uses its own native capital, assignment and snapshot.
-- Preserve Bybit demo and the Bybit-only A+ entry filter.
begin;

CREATE OR REPLACE FUNCTION hashibot_private.ai_demo_compound_account_valid(a public.connected_execution_accounts)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare p jsonb:=a.policy_overrides#>'{ai_execution,personal_capital}';begin
 if a.account_mode is distinct from 'PERSONAL' or ((upper(a.provider)='BYBIT' and a.environment='demo') or (upper(a.provider)='BINANCE' and a.environment='testnet' and p->>'approvedBy'=a.customer_id::text and exists(select 1 from public.hashibot_profiles h where h.id=a.customer_id and h.role='admin'))) is distinct from true
  or a.policy_overrides#>>'{ai_execution,source}' is distinct from 'AI_ONLY' or a.policy_overrides#>>'{ai_execution,market}' is distinct from 'crypto'
  or a.policy_overrides#>>'{ai_execution,objective}' is distinct from 'PERSONAL_GROWTH'
  or a.policy_overrides#>>'{ai_execution,risk_profile}' is distinct from 'DEMO_AGGRESSIVE_COMPOUND_V1'
  or hashibot_private.ai_demo_compound_limits_valid(p) is distinct from true then return false;end if;
 if p#>>'{scope,accountId}' is distinct from a.id::text or p#>>'{scope,customerId}' is distinct from a.customer_id::text
  or p#>>'{scope,accountType}' is distinct from 'PERSONAL' or p#>>'{scope,provider}' is distinct from upper(a.provider) or p#>>'{scope,environment}' is distinct from upper(a.environment)
  or p#>>'{scope,accountCurrency}' is distinct from 'USDT' or p#>>'{scope,accountPolicyVersion}' is distinct from a.policy_version
  or jsonb_typeof(p#>'{scope,capitalPolicyVersion}') is distinct from 'number' or (p#>>'{scope,capitalPolicyVersion}')::integer<1
  or nullif(p->>'approvalId','') is null or nullif(p->>'approvedBy','') is null or nullif(p->>'baselineId','') is null
  or (p->>'approvedAt')::timestamptz is null or (p->>'baselineAt')::timestamptz is null or (p->>'baselineAt')::timestamptz>(p->>'approvedAt')::timestamptz
  or jsonb_typeof(p->'baselineCashBalanceAmount') is distinct from 'number' or (p->>'approvedPrincipalAmount')::numeric>(p->>'baselineCashBalanceAmount')::numeric then return false;end if;
 return true;
exception when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return false;
end$function$;

CREATE OR REPLACE FUNCTION public.admin_confirm_ai_execution_baseline(p_actor uuid, p_customer uuid, p_account uuid, p_expected_version integer, p_setup jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare a public.connected_execution_accounts;b public.account_brain_assignments;result jsonb;owner_policy jsonb;prior_profile text;requested_profile text;backup jsonb;base jsonb;configuration jsonb;assignment uuid;risk numeric;permissions text[];family text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not exists(select 1 from public.hashibot_profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from public.connected_execution_accounts where id=p_account and customer_id=p_customer for update;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 prior_profile:=coalesce(a.policy_overrides#>>'{ai_execution,risk_profile}','STANDARD');
 requested_profile:=coalesce(p_setup->>'risk_profile',prior_profile);
 if requested_profile not in('STANDARD','DEMO_AGGRESSIVE_COMPOUND_V1') or prior_profile not in('STANDARD','DEMO_AGGRESSIVE_COMPOUND_V1') then raise exception 'AI_ACCOUNT_RISK_PROFILE_INVALID';end if;
 if requested_profile='STANDARD' and prior_profile='STANDARD' then
  return public.admin_confirm_ai_execution_baseline_before_demo_compound(p_actor,p_customer,p_account,p_expected_version,p_setup);
 end if;
 if a.account_mode is distinct from 'PERSONAL' or ((upper(a.provider)='BYBIT' and a.environment='demo') or (upper(a.provider)='BINANCE' and a.environment='testnet' and a.customer_id=p_actor)) is distinct from true
  or a.policy_overrides#>>'{ai_execution,source}' is distinct from 'AI_ONLY' or a.policy_overrides#>>'{ai_execution,market}' is distinct from 'crypto'
  or a.policy_overrides#>>'{ai_execution,objective}' is distinct from 'PERSONAL_GROWTH' then raise exception 'AI_ACCOUNT_RISK_PROFILE_SCOPE_REQUIRED';end if;
 -- Use the account-specific approval even while the AI policy is paused.
 if upper(a.provider)='BINANCE' and requested_profile='DEMO_AGGRESSIVE_COMPOUND_V1' and not exists(
  select 1 from hashibot_private.ai_demo_signal_mirrors m where m.execution_account_id=a.id and m.customer_id=p_actor
   and m.approved_by=p_actor and m.approved_provider='binance' and m.approved_environment='testnet'
   and m.provider_account_identity=a.provider_account_identity and m.immutable_identity=a.immutable_identity
   and m.execution_instance_id=a.execution_instance_id and m.approved_at<=clock_timestamp() and m.enabled
 ) then raise exception 'AI_BINANCE_TESTNET_APPROVAL_REQUIRED';end if;
 if a.execution_enabled is distinct from false or a.runtime_control is distinct from 'PAUSE_NEW_ENTRIES' or a.enabled is distinct from true
  or a.monitor_enabled is distinct from true or a.credentials_verified_at is null or a.launch_archived_at is not null then raise exception 'OWNED_PAUSED_ACCOUNT_REQUIRED';end if;
 if (a.policy_overrides#>>'{ai_execution,version}')::integer is distinct from p_expected_version then raise exception 'AI_ACCOUNT_POLICY_VERSION_CONFLICT';end if;
 if requested_profile='DEMO_AGGRESSIVE_COMPOUND_V1' and hashibot_private.ai_demo_compound_limits_valid(p_setup->'personal_capital') is distinct from true then raise exception 'AI_ACCOUNT_RISK_PROFILE_LIMITS_REQUIRED';end if;
 select * into b from public.account_brain_assignments where execution_account_id=a.id and customer_id=a.customer_id and superseded_at is null for update;
 if not found or b.policy_version is distinct from a.policy_version or b.brain_family is distinct from (case when upper(a.provider)='BINANCE' then 'PERSONAL_BINANCE_CRYPTO' else 'PERSONAL_BYBIT_CRYPTO' end) then raise exception 'AI_DEMO_RISK_PROFILE_ASSIGNMENT_REQUIRED';end if;
 base:=a.policy_overrides->'base_policy';configuration:=a.policy_overrides->'policy_configuration';
 if base->>'policy_id' is distinct from a.policy_profile_id or base->>'policy_version' is distinct from a.policy_version or base->>'provider' is distinct from upper(a.provider) or base->>'account_type' is distinct from 'PERSONAL' then raise exception 'AI_ACCOUNT_RISK_PROFILE_CONFIGURATION_REQUIRED';end if;
 backup:=a.policy_overrides->'ai_demo_risk_previous';
 if prior_profile='STANDARD' then
  backup:=jsonb_build_object('policy_profile_id',a.policy_profile_id,'policy_version',a.policy_version,'preset',a.policy_preset,'base_policy',base,'configuration',configuration,'risk_preference',b.risk_preference,'strategy_permissions',to_jsonb(b.strategy_permissions),'brain_family',b.brain_family);
 elsif jsonb_typeof(backup) is distinct from 'object' or backup->>'policy_profile_id' is distinct from a.policy_profile_id or backup->>'policy_version' is distinct from a.policy_version or backup->>'brain_family' is distinct from (case when upper(a.provider)='BINANCE' then 'PERSONAL_BINANCE_CRYPTO' else 'PERSONAL_BYBIT_CRYPTO' end) then
  raise exception 'AI_ACCOUNT_RISK_PROFILE_RESTORE_REQUIRED';
 end if;
 result:=public.admin_confirm_ai_execution_baseline_before_demo_compound(p_actor,p_customer,p_account,p_expected_version,p_setup);
 select * into a from public.connected_execution_accounts where id=p_account;
 if result#>>'{snapshot,currency}' is distinct from 'USDT' then raise exception 'AI_ACCOUNT_RISK_PROFILE_SCOPE_REQUIRED';end if;
 owner_policy:=jsonb_set(a.policy_overrides->'ai_execution','{risk_profile}',to_jsonb(requested_profile));
 if requested_profile='DEMO_AGGRESSIVE_COMPOUND_V1' then
  base:=base||jsonb_build_object('max_risk_per_trade_pct',3,'max_portfolio_risk_pct',5,'max_daily_drawdown_pct',6,'max_total_drawdown_pct',15,'max_open_positions_total',2,'max_leverage_allowed',20);
  configuration:=(coalesce(configuration,'{}'::jsonb)-'houseMoney'-'historicalPropStudy'-'historicalStaticBasis')||jsonb_build_object('preset','GROWTH','personalRiskProfile','STANDARD','riskPerTradePct',3,'maxOpenRiskPct',5,'maxCorrelatedRiskPct',5,'maxLeverage',20,'maxConcurrentPositions',2,'maxDailyDrawdownPct',6,'maxTotalDrawdownPct',15,'allowedStrategies',jsonb_build_array('AI_ORIGIN'));
  risk:=3;permissions:=array['AI_ORIGIN'];family:=(case when upper(a.provider)='BINANCE' then 'PERSONAL_BINANCE_CRYPTO' else 'PERSONAL_BYBIT_CRYPTO' end);
  update public.connected_execution_accounts set policy_preset='GROWTH',policy_overrides=policy_overrides||jsonb_build_object('ai_execution',owner_policy,'ai_demo_risk_previous',backup,'base_policy',base,'policy_configuration',configuration),execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',phase_h_certification_status='REQUIRED',updated_at=clock_timestamp() where id=a.id;
  select * into a from public.connected_execution_accounts where id=p_account;
  if hashibot_private.ai_demo_compound_account_valid(a) is distinct from true then raise exception 'AI_ACCOUNT_RISK_PROFILE_SCOPE_REQUIRED';end if;
 else
  base:=backup->'base_policy';configuration:=backup->'configuration';risk:=(backup->>'risk_preference')::numeric;family:=backup->>'brain_family';
  select array_agg(v) into permissions from jsonb_array_elements_text(backup->'strategy_permissions')v;
  if risk is null or risk<=0 or cardinality(permissions)=0 or jsonb_typeof(configuration) is distinct from 'object' then raise exception 'AI_ACCOUNT_RISK_PROFILE_RESTORE_REQUIRED';end if;
  update public.connected_execution_accounts set policy_preset=backup->>'preset',policy_overrides=(policy_overrides-'ai_demo_risk_previous')||jsonb_build_object('ai_execution',owner_policy,'base_policy',base,'policy_configuration',configuration),execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',phase_h_certification_status='REQUIRED',updated_at=clock_timestamp() where id=a.id;
 end if;
 update public.account_brain_assignments set superseded_at=clock_timestamp() where id=b.id;
 insert into public.account_brain_assignments(customer_id,execution_account_id,brain_family,policy_version,risk_preference,strategy_permissions,assignment_reason,assigned_by)
 values(a.customer_id,a.id,family,a.policy_version,risk,permissions,'ADMIN_REVIEWED_AI_PERSONAL_DEMO_RISK_PROFILE',p_actor) returning id into assignment;
 update public.account_signal_authorization_jobs set state='RECORDED',dispatch_state='EXPIRED',last_error='AI_POLICY_CHANGED' where execution_account_id=a.id and (state='PENDING' or dispatch_state='PENDING');
 update public.cell47_account_intents set state='EXPIRED',reason='AI_POLICY_CHANGED',updated_at=clock_timestamp() where execution_account_id=a.id and state='PENDING';
 insert into public.phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor,'AI_PERSONAL_DEMO_RISK_PROFILE_CONFIRMED',jsonb_build_object('profile',requested_profile,'prior_profile',prior_profile,'assignment_id',assignment,'version',owner_policy->'version','capital_approval_id',owner_policy#>>'{personal_capital,approvalId}','risk_history_preserved',true,'execution_enabled',false));
 return result||jsonb_build_object('policy',owner_policy,'assignment_id',assignment,'state','SAVED_PAUSED');
end$function$;

CREATE OR REPLACE FUNCTION hashibot_private.assert_ai_demo_account_profiles_commit(p_evidence jsonb, p_decision jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare a public.connected_execution_accounts;p jsonb;receipt jsonb;metrics jsonb;budget jsonb;eligible numeric;reserved numeric;daily_used numeric;rank_value numeric;spread_limit numeric;begin
 select * into a from public.connected_execution_accounts where id=(p_evidence#>>'{account,id}')::uuid;
 if a.policy_overrides#>>'{ai_execution,risk_profile}'='DEMO_AGGRESSIVE_COMPOUND_V1' then
  p:=a.policy_overrides#>'{ai_execution,personal_capital}';receipt:=p_decision->'aiPersonalRisk';budget:=p_decision#>'{aiAdmission,personalCapital,budget}';
  if hashibot_private.ai_demo_compound_account_valid(a) is distinct from true
   or p_evidence#>>'{context,environment}' is distinct from upper(a.environment) or (upper(a.provider)='BINANCE' and p_evidence#>>'{context,provider}' is distinct from 'BINANCE') or p_evidence#>>'{context,account_id}' is distinct from a.id::text or p_evidence#>>'{context,user_id}' is distinct from a.customer_id::text
   or receipt->>'profile' is distinct from 'DEMO_AGGRESSIVE_COMPOUND_V1' or receipt->>'approvalId' is distinct from p->>'approvalId' or receipt->'capitalPolicyVersion' is distinct from p#>'{scope,capitalPolicyVersion}'
   or budget->>'approvalId' is distinct from p->>'approvalId' or budget->>'baselineId' is distinct from p->>'baselineId'
   or budget->>'snapshotId' is distinct from p_evidence#>>'{ai_evidence,personalCapital,snapshot,snapshotId}'
   or exists(select 1 from jsonb_each(jsonb_build_object('eligible',budget->'eligibleCapitalAmount','reserved',budget->'reservedRiskAmount','risk',budget->'newEntryRiskAmount','open',budget->'portfolioRiskRemainingAmount','daily',budget->'dailyRiskRemainingAmount','used',p_evidence#>'{ai_evidence,personalCapital,snapshot,dailyLossUsedAmount}'))e where jsonb_typeof(e.value) is distinct from 'number')
   then raise exception 'AI_DEMO_RISK_PROFILE_COMMIT_REQUIRED';end if;
  eligible:=(budget->>'eligibleCapitalAmount')::numeric;reserved:=(budget->>'reservedRiskAmount')::numeric;daily_used:=(p_evidence#>>'{ai_evidence,personalCapital,snapshot,dailyLossUsedAmount}')::numeric;
  if eligible<=0 or eligible>(p->>'maximumTradingCapitalAmount')::numeric or reserved<0 or daily_used<0
   or (budget->>'newEntryRiskAmount')::numeric>least(eligible*.03,(p->>'hardPerTradeRiskAmount')::numeric)+.00000001
   or (hashibot_private.ai_demo_signal_mirror_scope(a) is null and (budget->>'portfolioRiskRemainingAmount')::numeric>greatest(0,least(eligible*.05,(p->>'hardPortfolioRiskAmount')::numeric)-reserved)+.00000001)
   or (hashibot_private.ai_demo_signal_mirror_scope(a) is null and (budget->>'dailyRiskRemainingAmount')::numeric>greatest(0,least(eligible*.06,(p->>'hardDailyLossAmount')::numeric)-reserved-daily_used)+.00000001)
   or (p_decision->>'authorizedRiskPct')::numeric>3 or (p_decision#>>'{executionIntent,positionPlan,expected_risk_amount}')::numeric>(budget->>'newEntryRiskAmount')::numeric+.00000001
   then raise exception 'AI_DEMO_RISK_PROFILE_COMMIT_REQUIRED';end if;
 end if;
 if a.policy_overrides#>>'{ai_execution,quality_profile}'='A_PLUS_V1' and hashibot_private.ai_demo_signal_mirror_scope(a) is null then
  receipt:=p_decision#>'{aiAdmission,entryQuality}';metrics:=receipt->'metrics';
  if a.account_mode is distinct from 'PERSONAL' or upper(a.provider) is distinct from 'BYBIT' or a.environment is distinct from 'demo' or a.policy_overrides#>>'{ai_execution,source}' is distinct from 'AI_ONLY'
   or receipt->>'schema' is distinct from 'ai-entry-quality/v1' or receipt->>'profile' is distinct from 'A_PLUS_V1' or receipt->'eligible' is distinct from 'true'::jsonb or receipt->'reasonCodes' is distinct from '[]'::jsonb
   or exists(select 1 from jsonb_each(jsonb_build_object('rank',metrics->'rank','gross',metrics->'grossRewardR','net',metrics->'netRewardR','chase',metrics->'chaseR','spread',metrics->'spreadBps','originalRank',p_evidence#>'{ai_opportunity,plan,decision,rank}','originalSpread',p_evidence#>'{ai_opportunity,plan,decision,maxSpreadBps}'))e where jsonb_typeof(e.value) is distinct from 'number')
   or p_evidence#>>'{ai_opportunity,plan,source,source}' is distinct from 'BYBIT_LINEAR_KLINES' or p_evidence#>>'{ai_opportunity,plan,source,provider}' is distinct from 'BYBIT' or p_evidence#>>'{ai_opportunity,plan,source,instrumentType}' is distinct from 'USDT_PERPETUAL'
   then raise exception 'AI_A_PLUS_PROFILE_COMMIT_REQUIRED';end if;
  rank_value:=(metrics->>'rank')::numeric;spread_limit:=least(5,(p_evidence#>>'{ai_opportunity,plan,decision,maxSpreadBps}')::numeric);
  if rank_value not in(1,2) or rank_value is distinct from (p_evidence#>>'{ai_opportunity,plan,decision,rank}')::numeric
   or (metrics->>'grossRewardR')::numeric+.0000000001<2 or (metrics->>'netRewardR')::numeric+.0000000001<1.5
   or (metrics->>'chaseR')::numeric<0 or (metrics->>'chaseR')::numeric>.1+.0000000001
   or (metrics->>'spreadBps')::numeric<0 or spread_limit<=0 or (metrics->>'spreadBps')::numeric>spread_limit+.0000000001 then raise exception 'AI_A_PLUS_PROFILE_COMMIT_REQUIRED';end if;
 end if;
end$function$;

commit;
