-- AI is the sole authority for NEW execution entries. Existing positions retain their recorded management.
-- No schedules, provider connections, credentials or live accounts are activated by this migration.
alter table public.account_policy_evidence add column if not exists ai_evidence jsonb;
alter table public.mt5_symbol_specs add column if not exists margin_evidence jsonb;
create table public.ai_execution_signals(
 id uuid primary key references public.ai_opportunity_plans(id),opportunity_id uuid not null unique references public.ai_opportunity_plans(id),
 plan_hash text not null check(plan_hash ~ '^[a-f0-9]{64}$'),signal jsonb not null,strategy_plan jsonb not null,
 created_at timestamptz not null,expires_at timestamptz not null,check(expires_at>created_at)
);
alter table public.ai_execution_signals enable row level security;
revoke all on public.ai_execution_signals from public,anon,authenticated;
grant select,insert on public.ai_execution_signals to service_role;

create function public.default_ai_execution_policy(a public.connected_execution_accounts) returns jsonb
language sql immutable set search_path=public,pg_temp as $$
 select jsonb_build_object('schema','ai-execution-account/v1','source','AI_ONLY','version',1,'enabled',false,
 'market',case when upper(a.provider) in('BINANCE','BYBIT') or a.policy_overrides#>>'{approved_prop_rules,firm_profile}' in('CFT_2STEP','BRIGHT_2STEP','HYRO_BYBIT_2STEP') then 'crypto' else 'forex' end,
 'objective',case a.account_mode when 'PERSONAL' then 'PERSONAL_GROWTH' when 'PROP_INSTANT' then 'PROP_INSTANT' else 'PROP_TWO_STEP' end,
 'harvest_mode','PERCENT_TARGET','harvest_target_pct',5,'asset_selection',jsonb_build_object('mode','INHERIT_SHARED'),'source_mappings','[]'::jsonb,'personal_capital',null)
$$;
create function public.enforce_ai_execution_source() returns trigger language plpgsql set search_path=public,pg_temp as $$begin
 if tg_op='INSERT' and not(coalesce(new.policy_overrides,'{}'::jsonb)?'ai_execution') then
  new.policy_overrides:=coalesce(new.policy_overrides,'{}'::jsonb)||jsonb_build_object('ai_execution',public.default_ai_execution_policy(new));
  new.execution_enabled:=false;new.runtime_control:='PAUSE_NEW_ENTRIES';
 end if;
 if tg_op='UPDATE' and coalesce(old.policy_overrides,'{}'::jsonb)?'ai_execution' and not(coalesce(new.policy_overrides,'{}'::jsonb)?'ai_execution') then raise exception 'AI_EXECUTION_SOURCE_CANNOT_BE_REMOVED';end if;
 if coalesce(new.policy_overrides,'{}'::jsonb)?'ai_execution' and new.policy_overrides#>>'{ai_execution,source}' is distinct from 'AI_ONLY' then raise exception 'AI_ONLY_EXECUTION_SOURCE_REQUIRED';end if;
 return new;
end$$;
update public.connected_execution_accounts a set policy_overrides=coalesce(a.policy_overrides,'{}'::jsonb)||jsonb_build_object('ai_execution',public.default_ai_execution_policy(a)),execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES'
 where not(coalesce(a.policy_overrides,'{}'::jsonb)?'ai_execution');
create trigger account_ai_source_required before insert or update on public.connected_execution_accounts for each row execute function public.enforce_ai_execution_source();

create function public.ai_account_entry_current(p_account uuid,p_signal uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from connected_execution_accounts a join ai_execution_signals s on s.id=p_signal
 join ai_opportunity_plans o on o.id=s.opportunity_id and o.plan_hash=s.plan_hash
 join ai_opportunity_program g on g.id=1
 join ai_opportunity_roster r on r.market=o.plan->>'market' and r.symbol=o.plan->>'symbol' and r.source_symbol=o.plan->>'sourceSymbol'
 where a.id=p_account and a.policy_overrides#>>'{ai_execution,schema}'='ai-execution-account/v1'
 and a.policy_overrides#>>'{ai_execution,source}'='AI_ONLY' and a.policy_overrides#>>'{ai_execution,enabled}'='true'
 and a.policy_overrides#>>'{ai_execution,market}'=o.plan->>'market'
 and (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='INHERIT_SHARED'
 or (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='ALLOWLIST' and a.policy_overrides#>'{ai_execution,asset_selection,symbols}' @> jsonb_build_array(jsonb_build_object('market',o.plan->>'market','symbol',o.plan->>'symbol'))))
 and r.enabled and g.mode='PUBLISH' and g.valid_until>clock_timestamp()
 and o.plan->>'market'=any(g.enabled_markets) and o.plan->>'timeframe'=any(g.frames)
 and o.mode='PUBLISH' and o.status='ACTIVE' and o.state->>'status'='ACTIVE'
 and o.state->>'planHash'=s.plan_hash and o.plan#>>'{provenance,planHash}'=s.plan_hash
 and o.state->>'entryObservedAt' is not null and (o.state->>'entryObservedAt')::timestamptz between clock_timestamp()-interval '90 seconds' and clock_timestamp()
 and (o.state->>'confirmedAt')::timestamptz <= (o.state->>'entryObservedAt')::timestamptz
 and (o.state->>'entryObservedAt')::timestamptz <= (o.state->>'confirmedAt')::timestamptz+interval '90 seconds'
 and s.expires_at>clock_timestamp() and s.signal->>'status'='active'
 and s.signal->>'source'='ai_origin' and s.strategy_plan#>>'{provenance,ai_origin,planHash}'=s.plan_hash)
$$;
revoke all on function public.ai_account_entry_current(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ai_account_entry_current(uuid,uuid) to service_role;

create function public.project_ai_opportunity_for_execution(p_opportunity_id uuid,p_plan_hash text) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare o ai_opportunity_plans;p jsonb;s jsonb;sp jsonb;entry numeric;created timestamptz;expiry timestamptz;count_added integer;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into o from ai_opportunity_plans where id=p_opportunity_id and plan_hash=p_plan_hash for update;
 if not found or o.mode<>'PUBLISH' or o.status<>'ACTIVE' or o.state->>'status'<>'ACTIVE' or o.plan#>>'{provenance,planHash}' is distinct from p_plan_hash then return 0;end if;
 p:=o.plan;entry:=(o.state->>'entryPrice')::numeric;created:=(o.state->>'entryObservedAt')::timestamptz;
 expiry:=least(created+interval '90 seconds',(p->>'expiresAt')::timestamptz);
 if created is null or created>clock_timestamp() or expiry<=clock_timestamp() or entry is null or entry<=0 or entry::text in('NaN','Infinity','-Infinity') then return 0;end if;
 s:=jsonb_build_object('id',o.id,'source','ai_origin','signal_identity','ai:'||o.id||':'||o.plan_hash,'candidate_id',o.id,
 'strategy_id','ai.origin.'||(p->>'market'),'strategy_version','ai-opportunity-plan/v1','symbol',p->>'symbol','timeframe',p->>'timeframe','market_type',p->>'market',
 'direction',p->>'side','entry_low',entry,'entry_high',entry,'stop_loss',(p->>'stop')::numeric,'tp1',(p->>'tp1')::numeric,'tp2',(p->>'tp2')::numeric,
 'confidence_score',0,'grade','AI','status','active','created_at',created,'expires_at',expiry,'mode_slug','ai_execution',
 'arbitrator_decision',jsonb_build_object('version','ai-origin-admission/v1','decisionKey',o.plan_hash));
 sp:=jsonb_build_object('schema_version','strategy-plan/v1',
 'identity',jsonb_build_object('strategy_id',s->>'strategy_id','strategy_name',p->>'setupFamily','strategy_version',s->>'strategy_version','asset_class',case when p->>'market'='crypto' then 'CRYPTO' when p->>'symbol' like 'XAU%' then 'GOLD' else 'FOREX' end,'lifecycle','ACTIVE','certification_status','RESEARCH','publication_mode','LIVE'),
 'provenance',jsonb_build_object('evaluation_id','ai:'||o.id||':'||o.plan_hash,'evaluated_at',created,'config_version','strategy-config/v1','config_hash',p#>>'{provenance,policyHash}','ai_origin',jsonb_build_object('opportunityId',o.id,'planHash',o.plan_hash,'sourcePolicyVersion',o.policy_version),'indicator_engine_version','indicator-engine/v1','market_data_source',p#>>'{source,identity}','candle_boundary',jsonb_build_object('first_open_time',p#>>'{source,closedAt}','last_open_time',o.state->>'confirmedAt','candle_count',2,'closed_only',true)),
 'market_context',jsonb_build_object('symbol',p->>'symbol','timeframe',p->>'timeframe','market_regime','AI_SOURCE_EVIDENCE','volatility_state','SOURCE_EVIDENCE','trend_state','UNKNOWN','session','AI_CONDITIONAL','liquidity',jsonb_build_object('status','UNKNOWN','value',null),'news',jsonb_build_object('status','UNKNOWN','value',null)),
 'decision',jsonb_build_object('action',upper(p->>'side'),'qualified',true,'reasons',jsonb_build_array('ORIGINAL_AI_OPPORTUNITY_CONFIRMED')),'qualification_ledger','[]'::jsonb,
 'entry_plan',jsonb_build_object('type','ZONE','zone',jsonb_build_object('low',entry,'high',entry),'expires_at',expiry,'maximum_slippage',jsonb_build_object('status','KNOWN','value',abs(entry-(p->>'stop')::numeric)*(p#>>'{entry,maxChaseR}')::numeric/entry*100,'unit','PERCENT'),'order_validity','UNTIL_ENTRY_EXPIRY'),
 'risk_proposal',jsonb_build_object('initial_stop',(p->>'stop')::numeric,'invalidation_thesis',p->>'invalidationReason','tp1',(p->>'tp1')::numeric,'tp2',(p->>'tp2')::numeric,'additional_targets','[]'::jsonb,'proposed_risk_reward',abs((p->>'tp2')::numeric-entry)/nullif(abs(entry-(p->>'stop')::numeric),0),'maximum_holding',jsonb_build_object('bars',(p->>'maxHoldBars')::integer,'timeframe',p->>'timeframe')),
 'management_intent',jsonb_build_object('break_even',case when p#>>'{management,breakEvenAfterTp1}'='true' then 'AFTER_CONFIRMED_TP1_FILL' else 'NONE' end,'trailing','NONE','partial_exits',jsonb_build_array(p->'management'),'cancel_conditions',jsonb_build_array('ENTRY_EXPIRY','SOURCE_INVALIDATION'),'time_exit','SOURCE_MAXIMUM_HOLDING'),
 'evidence',jsonb_build_object('indicators','{}'::jsonb,'strategy_specific',jsonb_build_object('ai_origin',jsonb_build_object('plan',p,'management',p->'management')),'explanation',p->>'thesis'),
 'diagnostics',jsonb_build_object('warnings',jsonb_build_array('AI_CONFIDENCE_IS_NOT_A_WIN_PROBABILITY'),'runtime_ms',null,'confidence',0,'grade','AI','evaluator_status','CANDIDATE','rejection_category',null));
 insert into ai_execution_signals(id,opportunity_id,plan_hash,signal,strategy_plan,created_at,expires_at) values(o.id,o.id,o.plan_hash,s,sp,created,expiry) on conflict(id) do nothing;
 if not exists(select 1 from ai_execution_signals where id=o.id and plan_hash=o.plan_hash and signal=s and strategy_plan=sp) then raise exception 'AI_PROJECTION_CONTENT_CONFLICT';end if;
 insert into account_signal_authorization_jobs(customer_id,execution_account_id,signal_id,policy_version)
 select a.customer_id,a.id,o.id,a.policy_version from connected_execution_accounts a where a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME') and public.ai_account_entry_current(a.id,o.id) and public.execution_environment_permitted(a.id)
 on conflict(execution_account_id,signal_id,policy_version) do nothing;
 get diagnostics count_added=row_count;return count_added;
end$$;
revoke all on function public.project_ai_opportunity_for_execution(uuid,text) from public,anon,authenticated;
grant execute on function public.project_ai_opportunity_for_execution(uuid,text) to service_role;

create function public.ai_account_price_projection(x jsonb) returns jsonb language plpgsql immutable set search_path=public,pg_temp as $$
declare p jsonb:=x#>'{ai_opportunity,plan}';q jsonb:=x#>'{ai_evidence,quote}';conv jsonb:=x#>'{ai_evidence,quoteConversion}';spec jsonb:=x->'contract';
 source_currency text;execution_currency text;rate numeric:=1;tick numeric;mapping jsonb;s jsonb:=x->'signal';sp jsonb:=x->'strategy_plan';stop_value numeric;tp1_value numeric;tp2_value numeric;round_stop boolean;begin
 source_currency:=case when p->>'market'='crypto' then 'USDT' else right(p->>'symbol',3) end;execution_currency:=q->>'quoteCurrency';
 tick:=case when spec->>'kind'='MT5' then (spec->>'tick_size')::numeric else (spec->>'tick_size')::numeric end;
 if execution_currency is null or tick is null or tick<=0 or tick::text in('NaN','Infinity','-Infinity') then return x;end if;
 if source_currency<>execution_currency then
  if conv->>'verified' is distinct from 'true' or conv->>'fromCurrency' is distinct from source_currency or conv->>'toCurrency' is distinct from execution_currency or conv->>'sourceReference' is null or conv->>'observedAt' is null then return x;end if;
  rate:=(conv->>'rate')::numeric;
  if rate is null or rate<=0 or rate::text in('NaN','Infinity','-Infinity') then return x;end if;
 end if;
 mapping:=jsonb_build_object('schema','ai-price-mapping/v1','sourceCurrency',source_currency,'executionCurrency',execution_currency,'rate',rate,'tickSize',tick,'evidenceId',case when source_currency=execution_currency then x->>'provider_evidence_id' else conv->>'sourceReference' end,'observedAt',case when source_currency=execution_currency then q->>'observedAt' else conv->>'observedAt' end);
 round_stop:=p->>'side'='buy';
 stop_value:=(case when round_stop then ceiling((p->>'stop')::numeric*rate/tick) else floor((p->>'stop')::numeric*rate/tick) end)*tick;
 tp1_value:=(case when round_stop then floor((p->>'tp1')::numeric*rate/tick) else ceiling((p->>'tp1')::numeric*rate/tick) end)*tick;
 tp2_value:=(case when round_stop then floor((p->>'tp2')::numeric*rate/tick) else ceiling((p->>'tp2')::numeric*rate/tick) end)*tick;
 s:=s||jsonb_build_object('entry_low',(s->>'entry_low')::numeric*rate,'entry_high',(s->>'entry_high')::numeric*rate,'stop_loss',stop_value,'tp1',tp1_value,'tp2',tp2_value);
 sp:=jsonb_set(sp,'{provenance,ai_origin,priceMapping}',mapping);
 sp:=jsonb_set(sp,'{risk_proposal}',(sp->'risk_proposal')||jsonb_build_object('initial_stop',stop_value,'tp1',tp1_value,'tp2',tp2_value));
 sp:=jsonb_set(sp,'{entry_plan,zone}',jsonb_build_object('low',s->'entry_low','high',s->'entry_high'));
 return x||jsonb_build_object('ai_source_signal',x->'signal','signal',s,'strategy_plan',sp);
end$$;
revoke all on function public.ai_account_price_projection(jsonb) from public,anon,authenticated;
grant execute on function public.ai_account_price_projection(jsonb) to service_role;

create function public.load_ai_execution_authorization_input(p_customer_id uuid,p_account_id uuid,p_signal_id uuid) returns jsonb
language plpgsql security definer set search_path=public as $$
declare a connected_execution_accounts;private_row ai_execution_signals;s signals;c provider_connections;b account_brain_assignments;proof jsonb;strategy jsonb;qualified jsonb;binding jsonb;e jsonb;history jsonb;result jsonb;execution_product text;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account_id and customer_id=p_customer_id;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if not(coalesce(a.policy_overrides,'{}'::jsonb)?'ai_execution') then raise exception 'AI_ACCOUNT_SOURCE_REQUIRED';end if;
 select * into private_row from ai_execution_signals where id=p_signal_id;
 if not found then raise exception 'AI_PRIVATE_SIGNAL_REQUIRED';end if;
 select * into s from jsonb_populate_record(null::signals,private_row.signal);
 select * into c from provider_connections where execution_account_id=a.id and customer_id=a.customer_id;
 select * into b from account_brain_assignments where execution_account_id=a.id and customer_id=a.customer_id and superseded_at is null;
 execution_product:=case when a.policy_overrides#>>'{ai_execution,market}'='forex' then 'FOREX_' else 'CRYPTO_' end||case when a.account_mode='PERSONAL' then 'PERSONAL' else 'PROP' end;
 strategy:=private_row.strategy_plan;
 select to_jsonb(x) into proof from account_policy_evidence x where execution_account_id=a.id and customer_id=a.customer_id and execution_instance_id=a.execution_instance_id and credential_ref=a.credential_ref and provider=upper(a.provider) and symbol=s.symbol order by observed_at desc limit 1;
 select jsonb_build_object('closed',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from crypto_account_execution_truth t where t.customer_id=a.customer_id and t.execution_account_id=a.id and t.lifecycle_state='CLOSED'),'[]'::jsonb),'mt5_closed',coalesce((select jsonb_agg(to_jsonb(t) order by t.id) from mt5_account_execution_truth t where t.customer_id=a.customer_id and t.execution_account_id=a.id and t.lifecycle_state in('TP2_CLOSED','CLOSED')),'[]'::jsonb),'outcomes',coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from account_closed_provider_outcomes o where o.customer_id=a.customer_id and o.execution_account_id=a.id),'[]'::jsonb)) into history;
 select to_jsonb(h) into e from execution_entitlement_bindings x join phase_h_entitlements h on h.id=x.entitlement_id and h.customer_id=x.customer_id where x.customer_id=a.customer_id and x.execution_account_id=a.id and x.state='ACTIVE' and h.state in('ACTIVE','TRIAL','GRACE') and h.source<>'NOT_CONFIGURED' and (h.valid_until is null or h.valid_until>now()) limit 1;
 result:=jsonb_build_object('measured_release',null::jsonb,'account',to_jsonb(a)-array['credential_ref'],'signal',private_row.signal,'assignment',to_jsonb(b),'connection',to_jsonb(c)-array['secret_reference'],'policy',a.policy_overrides->'base_policy','context',proof->'account_context','observed_at',coalesce(proof->>'observed_at',proof->>'captured_at'),'contract',proof->'contract_specification','routing_policy',proof->'routing_policy','capabilities',proof->'capabilities','strategy_plan',strategy,'qualified_set',qualified,'provisioning',binding,'product',execution_product,'entitlement',jsonb_build_object('state',case when e is null then 'INACTIVE' else 'ACTIVE' end,'expiresAt',e->>'valid_until'),'history_fingerprint',encode(sha256(convert_to(history::text,'UTF8')),'hex'),'pending_orders',(proof->>'pending_orders')::integer,'active_symbol_conflict',exists(select 1 from execution_orders x where x.customer_id=a.customer_id and x.account_id=a.account_id::text and x.symbol=s.symbol and x.status in('entry_submitted','entry_filled','protected','protected_native','partially_closed','protection_pending','protection_failed')));
 result:=result||jsonb_build_object('admission','AI_ORIGIN','ai_opportunity',(select to_jsonb(o) from ai_opportunity_plans o where o.id=private_row.opportunity_id),'ai_program',(select to_jsonb(g) from ai_opportunity_program g where id=1),'ai_roster',(select coalesce(jsonb_agg(to_jsonb(r) order by market,symbol),'[]'::jsonb) from ai_opportunity_roster r),'ai_entry_current',public.ai_account_entry_current(a.id,p_signal_id),'ai_evidence',proof->'ai_evidence','provider_evidence_id',proof->>'id','provider_evidence_source',proof->>'source_reference','live_authorization',(select to_jsonb(p) from account_live_permissions p where p.execution_account_id=a.id and p.customer_id=a.customer_id and p.revoked_at is null and p.expires_at>now()));
 result:=public.ai_account_price_projection(result);
 return result||jsonb_build_object('evidence_hash',encode(sha256(convert_to(result::text,'UTF8')),'hex'));
end$$;
revoke all on function public.load_ai_execution_authorization_input(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.load_ai_execution_authorization_input(uuid,uuid,uuid) to service_role;

create table public.ai_execution_reservations(
 decision_id text primary key references execution_account_policy_decisions(id),customer_id uuid not null,execution_account_id uuid not null references connected_execution_accounts(id),signal_id uuid not null references ai_execution_signals(id),execution_plan_id text not null,
 ai_source_version integer not null,risk_amount numeric not null check(risk_amount>0),margin_amount numeric not null check(margin_amount>=0),notional_amount numeric not null check(notional_amount>0),
 state text not null default 'RESERVED' check(state in('RESERVED','SUBMITTED','UNCERTAIN','RELEASED')),created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
alter table public.ai_execution_reservations enable row level security;
revoke all on public.ai_execution_reservations from public,anon,authenticated;
grant select,insert,update on public.ai_execution_reservations to service_role;

create function public.reconcile_ai_execution_reservations(p_customer uuid,p_account uuid) returns void language plpgsql security invoker set search_path=public,pg_temp as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 update ai_execution_reservations r set state='RELEASED',updated_at=clock_timestamp()
 where r.customer_id=p_customer and r.execution_account_id=p_account and r.state<>'RELEASED' and (
 exists(select 1 from crypto_account_execution_truth t where t.execution_account_id=r.execution_account_id and t.customer_id=r.customer_id and t.execution_plan_id=r.execution_plan_id and t.lifecycle_state='CLOSED')
 or exists(select 1 from mt5_account_execution_truth t where t.execution_account_id=r.execution_account_id and t.customer_id=r.customer_id and t.execution_plan_id=r.execution_plan_id and t.lifecycle_state in('CLOSED','TP2_CLOSED'))
 or (r.state='RESERVED' and exists(select 1 from account_signal_authorization_jobs j where j.decision_id=r.decision_id and j.dispatch_state='EXPIRED' and j.dispatch_claimed_at is null)));
 update ai_execution_reservations r set state=case when j.dispatch_state='SENT' then 'SUBMITTED' else 'UNCERTAIN' end,updated_at=clock_timestamp()
 from account_signal_authorization_jobs j where r.customer_id=p_customer and r.execution_account_id=p_account and j.decision_id=r.decision_id and r.state<>'RELEASED' and j.dispatch_state in('SENT','CLAIMED','UNKNOWN');
end$$;

create function public.assert_ai_execution_lineage(p_evidence jsonb) returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;s ai_execution_signals;o ai_opportunity_plans;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=(p_evidence#>>'{account,id}')::uuid and customer_id=(p_evidence#>>'{account,customer_id}')::uuid;
 if not found or public.ai_account_entry_current(a.id,(p_evidence#>>'{signal,id}')::uuid) is distinct from true then raise exception 'CURRENT_AI_ENTRY_REQUIRED';end if;
 select * into s from ai_execution_signals where id=(p_evidence#>>'{signal,id}')::uuid;select * into o from ai_opportunity_plans where id=s.opportunity_id;
 if p_evidence->>'admission' is distinct from 'AI_ORIGIN' or coalesce(p_evidence->'ai_source_signal',p_evidence->'signal') is distinct from s.signal or p_evidence#>'{strategy_plan,evidence,strategy_specific,ai_origin,plan}' is distinct from o.plan
 or p_evidence#>'{account,policy_overrides,ai_execution}' is distinct from a.policy_overrides->'ai_execution'
 or p_evidence->'ai_opportunity' is distinct from to_jsonb(o) then raise exception 'AI_SOURCE_LINEAGE_MISMATCH';end if;
end$$;
create function public.assert_ai_execution_commit(p_evidence jsonb,p_decision jsonb,p_plan jsonb) returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare admission jsonb:=p_decision->'aiAdmission';objective jsonb:=admission->'objective';capital jsonb:=admission->'capital';position_plan jsonb:=p_decision#>'{executionIntent,positionPlan}';
 a connected_execution_accounts;pending_risk numeric;pending_margin numeric;pending_notional numeric;begin
 perform public.assert_ai_execution_lineage(p_evidence);
 select * into a from connected_execution_accounts where id=(p_evidence#>>'{account,id}')::uuid for update;
 if admission->>'schema' is distinct from 'ai-execution-admission/v1' or admission->>'opportunityId' is distinct from p_evidence#>>'{ai_opportunity,id}'
 or admission->>'planHash' is distinct from p_evidence#>>'{ai_opportunity,plan_hash}' or (admission->>'sourceVersion')::integer is distinct from (a.policy_overrides#>>'{ai_execution,version}')::integer
 or admission#>>'{assetEligibility,eligible}' is distinct from 'true' or objective->>'decision' not in('TAKE','REDUCE')
 or objective->>'accountId' is distinct from a.id::text or objective->>'customerId' is distinct from a.customer_id::text
 or objective->>'accountPolicyVersion' is distinct from a.policy_version or objective->>'planHash' is distinct from admission->>'planHash'
 or (objective->>'expiresAt')::timestamptz<=clock_timestamp() or (objective->>'observedAt')::timestamptz<clock_timestamp()-interval '30 seconds'
 or p_plan->'strategy_plan' is distinct from p_evidence->'strategy_plan' or p_plan#>>'{ai_management,planHash}' is distinct from admission->>'planHash'
 or p_plan#>>'{ai_management,opportunityId}' is distinct from admission->>'opportunityId'
 or (position_plan->>'expected_risk_amount')::numeric<=0 or (position_plan->>'expected_risk_amount')::numeric>(objective->>'authorizedRiskAmount')::numeric+0.00000001
 or (position_plan->>'expected_risk_amount')::numeric>(capital->>'maximumRiskAmount')::numeric+0.00000001
 or (position_plan->>'required_margin')::numeric+coalesce((position_plan->>'cost_reserve_amount')::numeric,0)>(capital->>'maximumMarginAmount')::numeric+0.00000001
 or (position_plan->>'expected_notional')::numeric>(capital->>'maximumNotionalAmount')::numeric+0.00000001 then raise exception 'AI_ACCOUNT_OBJECTIVE_OR_CAPITAL_CHANGED';end if;
 -- The account row is locked by the common authority. Its evidence hash includes all outstanding reservations.
 if exists(select 1 from ai_execution_reservations r where r.execution_account_id=a.id and r.state='UNCERTAIN') then raise exception 'AI_ACCOUNT_SUBMISSION_RECONCILIATION_REQUIRED';end if;
 if exists(select 1 from ai_execution_reservations r where r.execution_account_id=a.id and r.signal_id=(p_decision->>'signalId')::uuid and r.state<>'RELEASED') then raise exception 'AI_ACCOUNT_DUPLICATE_OPPORTUNITY';end if;
end$$;
revoke all on function public.assert_ai_execution_lineage(jsonb),public.assert_ai_execution_commit(jsonb,jsonb,jsonb),public.reconcile_ai_execution_reservations(uuid,uuid) from public,anon,authenticated;
grant execute on function public.assert_ai_execution_lineage(jsonb),public.assert_ai_execution_commit(jsonb,jsonb,jsonb),public.reconcile_ai_execution_reservations(uuid,uuid) to service_role;

-- Extend the current authority, including its idempotency, payment, live consent and exact-account checks.
do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.load_ai_execution_authorization_input(uuid,uuid,uuid)'::regprocedure);
 target:='return result||jsonb_build_object(''evidence_hash''';
 if position(target in definition)=0 then raise exception 'AI_LOADER_HASH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$body$
 result:=result||jsonb_build_object('ai_reservations',(select coalesce(jsonb_agg(to_jsonb(r) order by decision_id),'[]'::jsonb) from ai_execution_reservations r where execution_account_id=a.id and customer_id=a.customer_id and state<>'RELEASED'));
 $body$||target);execute definition;
 definition:=pg_get_functiondef('public.load_production_account_authorization_input(uuid,uuid,uuid)'::regprocedure);
 target:='select * into a from connected_execution_accounts where id=p_account_id and customer_id=p_customer_id;';
 if position(target in definition)=0 then raise exception 'AI_LOADER_ENTRY_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'if exists(select 1 from public.ai_execution_signals where id=p_signal_id) then return public.load_ai_execution_authorization_input(p_customer_id,p_account_id,p_signal_id);end if; '||target||' if coalesce(a.policy_overrides,''{}''::jsonb)?''ai_execution'' then raise exception ''AI_ONLY_EXECUTION_SOURCE_REQUIRED'';end if;');execute definition;
 definition:=pg_get_functiondef('public.commit_production_account_authorization(uuid,uuid,uuid,text,text,jsonb,jsonb)'::regprocedure);
 target:='perform assert_measured_execution_lineage(fresh);';
 if position(target in definition)=0 then raise exception 'AI_COMMIT_LINEAGE_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'if fresh->>''admission''=''AI_ORIGIN'' then perform public.assert_ai_execution_commit(fresh,p_decision,p_execution_plan);else '||target||' end if;');
 target:='insert into account_authorization_requests(customer_id,execution_account_id,signal_id,idempotency_key,decision_id)';
 if position(target in definition)=0 then raise exception 'AI_COMMIT_RESERVATION_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$body$
 if fresh->>'admission'='AI_ORIGIN' and p_decision->>'decision' in('ALLOW','REDUCE') then
 insert into ai_execution_reservations(decision_id,customer_id,execution_account_id,signal_id,execution_plan_id,ai_source_version,risk_amount,margin_amount,notional_amount)
 values(d.id,a.customer_id,a.id,p_signal_id,p_execution_plan->>'execution_plan_id',(a.policy_overrides#>>'{ai_execution,version}')::integer,
 (p_decision#>>'{executionIntent,positionPlan,expected_risk_amount}')::numeric,(p_decision#>>'{executionIntent,positionPlan,required_margin}')::numeric+coalesce((p_decision#>>'{executionIntent,positionPlan,cost_reserve_amount}')::numeric,0),(p_decision#>>'{executionIntent,positionPlan,expected_notional}')::numeric);
 end if;
 $body$||target);execute definition;
end $patch$;

-- No old generator can enqueue or claim an entry after an account selects AI. Its open-position rows remain untouched.
create function public.ai_source_job_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$begin
 if exists(select 1 from connected_execution_accounts a where a.id=new.execution_account_id and coalesce(a.policy_overrides,'{}'::jsonb)?'ai_execution') then
  if tg_table_name='cell47_account_intents' then
   if tg_op='INSERT' then return null;end if;
   if old.state='PENDING' and new.state in('CLAIMED','UNCERTAIN','DISPATCHED','PLACED') then return null;end if;
  elsif not exists(select 1 from ai_execution_signals s where s.id=new.signal_id) then
   if tg_op='INSERT' then return null;end if;
   if new.dispatch_state='CLAIMED' and old.dispatch_state is distinct from 'CLAIMED' then return null;end if;
  end if;
 end if;return new;
end$$;
create trigger ai_source_account_job_guard before insert or update on account_signal_authorization_jobs for each row execute function ai_source_job_guard();
create trigger ai_source_native_job_guard before insert or update on cell47_account_intents for each row execute function ai_source_job_guard();
update cell47_account_intents i set state='EXPIRED',reason='AI_ONLY_SOURCE_SELECTED',updated_at=clock_timestamp() where state='PENDING' and exists(select 1 from connected_execution_accounts a where a.id=i.execution_account_id and coalesce(a.policy_overrides,'{}'::jsonb)?'ai_execution');
update account_signal_authorization_jobs j set state='RECORDED',dispatch_state='EXPIRED',last_error='AI_ONLY_SOURCE_SELECTED',updated_at=clock_timestamp() where (state='PENDING' or dispatch_state='PENDING') and not exists(select 1 from ai_execution_signals s where s.id=j.signal_id) and exists(select 1 from connected_execution_accounts a where a.id=j.execution_account_id and coalesce(a.policy_overrides,'{}'::jsonb)?'ai_execution');

create function public.admin_set_ai_execution_controls(p_actor uuid,p_customer uuid,p_account uuid,p_expected_version integer,p_policy jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$declare a connected_execution_accounts;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_customer for update;if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if (a.policy_overrides#>>'{ai_execution,version}')::integer is distinct from p_expected_version or (p_policy->>'version')::integer is distinct from p_expected_version+1 then raise exception 'AI_ACCOUNT_POLICY_VERSION_CONFLICT';end if;
 if p_policy->>'schema' is distinct from 'ai-execution-account/v1' or p_policy->>'source' is distinct from 'AI_ONLY' or jsonb_typeof(p_policy->'enabled') is distinct from 'boolean'
 or coalesce(p_policy->>'market','') not in('crypto','forex') or p_policy->>'objective' is distinct from case when a.account_mode='PERSONAL' then 'PERSONAL_GROWTH' when a.account_mode='PROP_INSTANT' then 'PROP_INSTANT' else 'PROP_TWO_STEP' end
 or coalesce(p_policy->>'harvest_mode','') not in('PERCENT_TARGET','PROVIDER_MINIMUM') or coalesce((p_policy->>'harvest_target_pct')::integer,0) not in(2,3,4,5)
 or coalesce(p_policy#>>'{asset_selection,mode}','') not in('INHERIT_SHARED','ALLOWLIST') or jsonb_typeof(p_policy->'source_mappings') is distinct from 'array'
 or upper(a.provider) in('BINANCE','BYBIT') and p_policy->>'market'<>'crypto' then raise exception 'AI_ACCOUNT_POLICY_INVALID';end if;
 update connected_execution_accounts set policy_overrides=policy_overrides||jsonb_build_object('ai_execution',p_policy),runtime_control=case when p_policy->>'enabled'='false' then 'PAUSE_NEW_ENTRIES' else runtime_control end,updated_at=clock_timestamp() where id=a.id;
 update account_signal_authorization_jobs set state='RECORDED',dispatch_state='EXPIRED',last_error='AI_POLICY_CHANGED',updated_at=clock_timestamp() where execution_account_id=a.id and (state='PENDING' or dispatch_state='PENDING');
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor,'AI_ACCOUNT_CONTROLS_SAVED',jsonb_build_object('source','AI_ONLY','version',p_policy->'version','objective',p_policy->>'objective','harvest_mode',p_policy->>'harvest_mode','harvest_target_pct',p_policy->'harvest_target_pct','management_unchanged',true));
 return jsonb_build_object('account_id',a.id,'policy',p_policy,'existing_management_unchanged',true);
end$$;
revoke all on function public.admin_set_ai_execution_controls(uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.admin_set_ai_execution_controls(uuid,uuid,uuid,integer,jsonb) to service_role;
