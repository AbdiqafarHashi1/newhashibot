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
 and a.policy_overrides#>>'{ai_execution,source}'='AI_ONLY' and a.policy_overrides#>>'{ai_execution,enabled}'='true' and not(a.policy_overrides?'ai_objective_stop')
 and a.policy_overrides#>>'{ai_execution,market}'=o.plan->>'market'
 and (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='INHERIT_SHARED'
 or (a.policy_overrides#>>'{ai_execution,asset_selection,mode}'='ALLOWLIST' and a.policy_overrides#>'{ai_execution,asset_selection,symbols}' @> jsonb_build_array(jsonb_build_object('market',o.plan->>'market','symbol',o.plan->>'symbol'))))
 and r.enabled and g.mode='PUBLISH' and g.version=o.policy_version
 and g.approved_by is not null and g.approved_at is not null and g.approved_at<=clock_timestamp() and g.valid_until>clock_timestamp()
 and o.plan->>'market'=any(g.enabled_markets) and o.plan->>'timeframe'=any(g.frames)
 and ((o.plan->>'track'='SCALP' and g.scalp_enabled) or (o.plan->>'track'='INTRADAY' and g.intraday_enabled))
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
 'identity',jsonb_build_object('strategy_id',s->>'strategy_id','strategy_name',p->>'setupFamily','strategy_version',s->>'strategy_version','asset_class',case when p->>'market'='crypto' then 'CRYPTO' when p->>'symbol' like 'XAU%' then 'GOLD' else 'FOREX' end,'lifecycle','ENABLED','certification_status','RESEARCH','publication_mode','LIVE'),
 'provenance',jsonb_build_object('evaluation_id','ai:'||o.id||':'||o.plan_hash,'evaluated_at',created,'config_version','strategy-config/v1','config_hash',p#>>'{provenance,policyHash}','ai_origin',jsonb_build_object('opportunityId',o.id,'planHash',o.plan_hash,'sourcePolicyVersion',o.policy_version),'indicator_engine_version','ai-source-observation/v1','market_data_source',p#>>'{source,identity}','candle_boundary',jsonb_build_object('first_open_time',p#>>'{source,closedAt}','last_open_time',o.state->>'confirmedAt','candle_count',2,'closed_only',true)),
 'market_context',jsonb_build_object('symbol',p->>'symbol','timeframe',p->>'timeframe','market_regime','AI_SOURCE_EVIDENCE','volatility_state','SOURCE_EVIDENCE','trend_state','UNKNOWN','session','AI_CONDITIONAL','liquidity',jsonb_build_object('status','UNKNOWN','value',null),'news',jsonb_build_object('status','UNKNOWN','value',null)),
 'decision',jsonb_build_object('action',upper(p->>'side'),'qualified',true,'reasons',jsonb_build_array('ORIGINAL_AI_OPPORTUNITY_CONFIRMED')),'qualification_ledger','[]'::jsonb,
 'entry_plan',jsonb_build_object('type','ZONE','zone',jsonb_build_object('low',entry,'high',entry),'expires_at',expiry,'maximum_slippage',jsonb_build_object('status','KNOWN','value',round(abs(entry-(p->>'stop')::numeric)*(p#>>'{entry,maxChaseR}')::numeric/entry*100,8)::double precision,'unit','PERCENT'),'order_validity','UNTIL_ENTRY_EXPIRY'),
 'risk_proposal',jsonb_build_object('initial_stop',(p->>'stop')::numeric,'invalidation_thesis',p->>'invalidationReason','tp1',(p->>'tp1')::numeric,'tp2',(p->>'tp2')::numeric,'additional_targets','[]'::jsonb,'proposed_risk_reward',round(abs((p->>'tp2')::numeric-entry)/nullif(abs(entry-(p->>'stop')::numeric),0),8)::double precision,'maximum_holding',jsonb_build_object('bars',(p->>'maxHoldBars')::integer,'timeframe',p->>'timeframe')),
 'management_intent',jsonb_build_object('break_even',case when p#>>'{management,breakEvenAfterTp1}'='true' then 'AFTER_CONFIRMED_TP1_FILL' else 'NONE' end,'trailing','NONE','partial_exits',jsonb_build_array(p#>>'{management,kind}'),'cancel_conditions',jsonb_build_array('ENTRY_EXPIRY','SOURCE_INVALIDATION'),'time_exit','SOURCE_MAXIMUM_HOLDING'),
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
 -- Native tick arithmetic stays decimal; the final JSON uses the same finite
 -- double representation as the application. Exact equality is retained.
 s:=s||jsonb_build_object('entry_low',((s->>'entry_low')::numeric*rate)::double precision,'entry_high',((s->>'entry_high')::numeric*rate)::double precision,'stop_loss',stop_value::double precision,'tp1',tp1_value::double precision,'tp2',tp2_value::double precision);
 sp:=jsonb_set(sp,'{provenance,ai_origin,priceMapping}',mapping);
 sp:=jsonb_set(sp,'{risk_proposal}',(sp->'risk_proposal')||jsonb_build_object('initial_stop',stop_value::double precision,'tp1',tp1_value::double precision,'tp2',tp2_value::double precision));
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
 state text not null default 'RESERVED' check(state in('RESERVED','SUBMITTED','UNCERTAIN','OBSERVED','RELEASED')),observed_evidence_id uuid,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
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
 if admission is null or objective is null or capital is null or position_plan is null
 or objective->>'decision' is null or objective->>'expiresAt' is null or objective->>'observedAt' is null
 or exists(select 1 from jsonb_each(jsonb_build_object('risk',position_plan->'expected_risk_amount','margin',position_plan->'required_margin','notional',position_plan->'expected_notional','authorizedRisk',objective->'authorizedRiskAmount','maximumRisk',capital->'maximumRiskAmount','maximumMargin',capital->'maximumMarginAmount','maximumNotional',capital->'maximumNotionalAmount')) v where jsonb_typeof(v.value) is distinct from 'number' or v.value::text in('NaN','Infinity','-Infinity'))
 then raise exception 'AI_ACCOUNT_OBJECTIVE_RECEIPT_REQUIRED';end if;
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
 if objective ? 'dayCompletion' then
  if a.policy_overrides#>>'{ai_execution,day_completion_enabled}' is distinct from 'true'
   or a.account_mode<>'PROP_EVALUATION'
   or objective#>>'{dayCompletion,phase}' is null
   or objective#>>'{dayCompletion,phase}' not in('PHASE_1','PHASE_2')
   or objective#>>'{dayCompletion,phase}' is distinct from objective->>'phase'
   or objective#>>'{dayCompletion,phase}' is distinct from p_evidence#>>'{ai_evidence,objective,phase,phase}'
   or objective#>>'{dayCompletion,providerDay}' is null
   or (objective#>>'{dayCompletion,providerDay}') !~ '^\d{4}-\d{2}-\d{2}$'
   or objective#>>'{dayCompletion,providerDay}' is distinct from p_evidence#>>'{ai_evidence,objective,ledger,providerDayAtObservation}'
   or jsonb_typeof(objective#>'{dayCompletion,maximumRiskAmount}') is distinct from 'number'
   or (objective#>>'{dayCompletion,maximumRiskAmount}')::numeric<=0
   or (position_plan->>'expected_risk_amount')::numeric>(objective#>>'{dayCompletion,maximumRiskAmount}')::numeric+0.00000001
   or coalesce(p_evidence#>'{ai_evidence,objective,ledger,entryDayIds}','[]'::jsonb) ? (objective#>>'{dayCompletion,providerDay}')
   or coalesce(p_evidence#>'{ai_evidence,objective,ledger,qualifyingDayIds}','[]'::jsonb) ? (objective#>>'{dayCompletion,providerDay}')
  then raise exception 'AI_BOUNDED_DAY_COMPLETION_EVIDENCE_REQUIRED';end if;
  -- Runs under the same account lock as the decision insert. Include queued,
  -- submitted and completed decisions: two workers cannot spend the same day.
  if exists(select 1 from execution_account_policy_decisions d
   where d.execution_account_id=a.id and d.customer_id=a.customer_id and d.decision in('ALLOW','REDUCE')
   and d.decision_evidence#>>'{aiAdmission,objective,dayCompletion,phase}'=objective#>>'{dayCompletion,phase}'
   and d.decision_evidence#>>'{aiAdmission,objective,dayCompletion,providerDay}'=objective#>>'{dayCompletion,providerDay}')
  then raise exception 'AI_PROVIDER_DAY_ENTRY_ALREADY_RESERVED';end if;
 end if;
end$$;
revoke all on function public.assert_ai_execution_lineage(jsonb),public.assert_ai_execution_commit(jsonb,jsonb,jsonb),public.reconcile_ai_execution_reservations(uuid,uuid) from public,anon,authenticated;
grant execute on function public.assert_ai_execution_lineage(jsonb),public.assert_ai_execution_commit(jsonb,jsonb,jsonb),public.reconcile_ai_execution_reservations(uuid,uuid) to service_role;

-- Extend the current authority, including its idempotency, payment, live consent and exact-account checks.
do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.load_ai_execution_authorization_input(uuid,uuid,uuid)'::regprocedure);
 target:='return result||jsonb_build_object(''evidence_hash''';
 if position(target in definition)=0 then raise exception 'AI_LOADER_HASH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,$body$
 result:=result||jsonb_build_object('ai_reservations',(select coalesce(jsonb_agg(to_jsonb(r)||case when r.state='OBSERVED' and r.observed_evidence_id::text is distinct from proof->>'id' then jsonb_build_object('state','SUBMITTED') else '{}'::jsonb end order by decision_id),'[]'::jsonb) from ai_execution_reservations r where execution_account_id=a.id and customer_id=a.customer_id and state<>'RELEASED'));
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
 or coalesce(p_policy->>'market','') not in('crypto','forex') or p_policy->>'objective' is distinct from (case when a.account_mode='PERSONAL' then 'PERSONAL_GROWTH' when a.account_mode='PROP_INSTANT' then 'PROP_INSTANT' else 'PROP_TWO_STEP' end)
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

create table public.ai_account_objective_reviews(
 id uuid primary key default gen_random_uuid(),customer_id uuid not null,execution_account_id uuid not null references connected_execution_accounts(id),signal_id uuid not null references ai_execution_signals(id),source_version integer not null,
 review jsonb not null,observed_at timestamptz not null,created_at timestamptz not null default now(),
 check(review->>'accountId'=execution_account_id::text and review->>'customerId'=customer_id::text and review->>'signalId'=signal_id::text and (review->>'aiSourceVersion')::integer=source_version)
);
alter table ai_account_objective_reviews enable row level security;
revoke all on ai_account_objective_reviews from public,anon,authenticated;
grant select,insert on ai_account_objective_reviews to service_role;
grant select on ai_account_objective_reviews to authenticated;
create policy ai_objective_owner_read on ai_account_objective_reviews for select to authenticated using(customer_id=(select auth.uid()) or public.is_admin());
create index ai_objective_account_recent on ai_account_objective_reviews(execution_account_id,observed_at desc);

-- Common post-confirmation access checks remain in force; only the source of confirmation changes.
do $patch$ declare definition text;start_at integer;end_at integer;target text;begin
 definition:=pg_get_functiondef('public.assert_confirmed_account_entry(uuid,uuid,uuid)'::regprocedure);
 start_at:=position('if exists(select 1 from public.owner_forex_trial_signals where id=p_signal)' in definition);
 end_at:=position('if not exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements e' in definition);
 if start_at=0 or end_at<=start_at then raise exception 'AI_CONFIRMATION_PATCH_TARGET_REQUIRED';end if;
 target:=substring(definition from start_at for end_at-start_at);
 definition:=replace(definition,target,'if exists(select 1 from public.ai_execution_signals where id=p_signal) then if not exists(select 1 from public.connected_execution_accounts where id=p_account and customer_id=p_customer) or public.ai_account_entry_current(p_account,p_signal) is distinct from true then raise exception ''CURRENT_AI_ENTRY_REQUIRED'';end if;else if exists(select 1 from public.connected_execution_accounts where id=p_account and policy_overrides?''ai_execution'') then raise exception ''AI_ONLY_EXECUTION_SOURCE_REQUIRED'';end if; '||target||' end if; ');execute definition;
end $patch$;

create or replace function public.claim_account_dispatch(p_limit integer default 10) returns setof public.account_signal_authorization_jobs
language plpgsql security invoker set search_path=public,pg_temp as $$begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 update account_signal_authorization_jobs set dispatch_state='UNKNOWN',last_error='DISPATCH_RESULT_REQUIRES_RECONCILIATION' where dispatch_state='CLAIMED' and dispatch_claimed_at<clock_timestamp()-interval '2 minutes';
 update account_signal_authorization_jobs j set state='RECORDED',dispatch_state='EXPIRED',last_error='AI_ENTRY_NO_LONGER_ADMISSIBLE',updated_at=clock_timestamp()
 where (j.state='PENDING' or j.dispatch_state='PENDING') and exists(select 1 from ai_execution_signals s where s.id=j.signal_id) and public.ai_account_entry_current(j.execution_account_id,j.signal_id) is distinct from true;
 update account_signal_authorization_jobs j set dispatch_state='EXPIRED' from signals s where j.signal_id=s.id and j.dispatch_state='PENDING' and (s.expires_at<=clock_timestamp() or s.status<>'active');
 return query update account_signal_authorization_jobs j set dispatch_state='CLAIMED',dispatch_claimed_at=clock_timestamp() where j.id in(
 select x.id from account_signal_authorization_jobs x join execution_account_policy_decisions d on d.id=x.decision_id and d.execution_account_id=x.execution_account_id and d.customer_id=x.customer_id
 left join signals s on s.id=x.signal_id join connected_execution_accounts a on a.id=x.execution_account_id and a.customer_id=x.customer_id
 where x.state='RECORDED' and x.dispatch_state='PENDING' and d.decision in('ALLOW','REDUCE')
 and ((a.policy_overrides?'ai_execution' and public.ai_account_entry_current(a.id,x.signal_id)) or
 (not(a.policy_overrides?'ai_execution') and not(a.policy_overrides?'owner_crypto_personal_trial') and ((s.status='active' and s.expires_at>clock_timestamp()) or (s.id is null and public.owner_forex_trial_entry_current(a.id,x.signal_id)))))
 and a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME') and public.execution_environment_permitted(a.id)
 and not exists(select 1 from account_signal_authorization_jobs busy where busy.execution_account_id=x.execution_account_id and busy.dispatch_state in('CLAIMED','UNKNOWN'))
 and not exists(select 1 from account_signal_authorization_jobs earlier where earlier.execution_account_id=x.execution_account_id and earlier.dispatch_state='PENDING' and earlier.state='RECORDED' and (earlier.updated_at,earlier.id)<(x.updated_at,x.id))
 order by x.updated_at,x.id for update of x skip locked limit least(greatest(p_limit,1),25)) returning j.*;
end$$;

-- Place the AI START branch after the shared payment/health/brain/consent/reconciliation checks,
-- ahead of every old bundle-specific early return.
do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.set_customer_account_runtime(uuid,uuid,uuid,text)'::regprocedure);
 definition:=replace(definition,'if a.policy_overrides ? ''owner_crypto_personal_trial'' then','if not(a.policy_overrides ? ''ai_execution'') and a.policy_overrides ? ''owner_crypto_personal_trial'' then');
 target:='if exists(select 1 from phase_n_account_operations_safe x where x.account_id=a.id and (x.submission_uncertain or x.open_protection_incident)) then raise exception ''ACCOUNT_RECONCILIATION_REQUIRED'';end if;';
 if position(target in definition)=0 then raise exception 'AI_START_COMMON_GATE_REQUIRED';end if;
 definition:=replace(definition,target,target||$body$
 if a.policy_overrides ? 'ai_execution' then
  if a.policy_overrides?'ai_objective_stop' then raise exception 'AI_OBJECTIVE_STOP_REVIEW_REQUIRED';end if;
  if a.policy_overrides#>>'{ai_execution,schema}' is distinct from 'ai-execution-account/v1' or a.policy_overrides#>>'{ai_execution,source}' is distinct from 'AI_ONLY' or a.policy_overrides#>>'{ai_execution,enabled}' is distinct from 'true' then raise exception 'AI_ACCOUNT_SETUP_OR_ENABLE_REQUIRED';end if;
  if exists(select 1 from ai_execution_reservations where execution_account_id=a.id and state='UNCERTAIN') then raise exception 'AI_ACCOUNT_SUBMISSION_RECONCILIATION_REQUIRED';end if;
  if upper(a.provider) like 'MT5%' then
   update mt5_accounts m set execution_enabled=true,operational=true where m.id::text=a.provider_account_identity and m.user_id=a.customer_id and m.credential_ref=a.credential_ref
    and m.provider_health='healthy' and m.last_heartbeat_at>clock_timestamp()-interval '45 seconds'
    and exists(select 1 from mt5_bridge_registry b where b.bridge_id=m.bridge_id and b.revoked_at is null and b.lease_expires_at>clock_timestamp() and b.status in('online','healthy'));
   if not found then raise exception 'CURRENT_PAIRED_TERMINAL_REQUIRED';end if;
  end if;
  perform public.provision_forward_adoption_policy(a.id,p_actor_id);
  update connected_execution_accounts set runtime_control=p_control,execution_enabled=true,updated_at=clock_timestamp() where id=a.id;
  insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor_id,'ACCOUNT_RUNTIME_CONTROL',jsonb_build_object('control',p_control,'source','AI_ONLY','version',a.policy_overrides#>'{ai_execution,version}','protection_unchanged',true));
  return jsonb_build_object('execution_account_id',a.id,'runtime_control',p_control,'source','AI_ONLY','protection_enabled',true);
 end if;
$body$);execute definition;
end $patch$;

alter table public.prop_profit_cycles add column if not exists ai_source_version integer;
-- A target alone does not close an AI position. Market protection, breach controls and
-- recorded pre-migration management retain their own authority.
do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.observe_prop_profit_cutoff()'::regprocedure);
 target:='rules:=a.policy_overrides->''approved_prop_rules'';v2:=';
 if position(target in definition)=0 then raise exception 'AI_LEGACY_HARVEST_OBSERVER_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'if a.policy_overrides ? ''ai_execution'' and not exists(select 1 from prop_profit_cycles old_cycle where old_cycle.execution_account_id=a.id and old_cycle.ai_source_version is null and old_cycle.state in(''CLOSING'',''PAYOUT_WAIT'',''PAYOUT_READY'',''CLOSED_BELOW_TARGET'')) then continue;end if; '||target);execute definition;
end $patch$;

-- A reservation is represented in exposure only for the exact native evidence
-- that the service verified. New evidence makes an old observation pending again.
create function public.mark_ai_execution_reservations_observed(p_customer uuid,p_account uuid,p_decision_ids text[],p_provider_evidence_id uuid) returns void
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;e account_policy_evidence;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_customer for update;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 select * into e from account_policy_evidence where id=p_provider_evidence_id and customer_id=a.customer_id and execution_account_id=a.id
  and execution_instance_id=a.execution_instance_id and credential_ref=a.credential_ref and provider=upper(a.provider);
 if not found or e.observed_at<clock_timestamp()-interval '30 seconds' or e.observed_at>clock_timestamp() then raise exception 'AI_RESERVATION_CURRENT_PROVIDER_EVIDENCE_REQUIRED';end if;
 if p_decision_ids is null or cardinality(p_decision_ids)>100 or exists(select 1 from unnest(p_decision_ids) id where not exists(select 1 from ai_execution_reservations r where r.decision_id=id and r.customer_id=a.customer_id and r.execution_account_id=a.id and r.state in('SUBMITTED','UNCERTAIN','OBSERVED'))) then raise exception 'AI_RESERVATION_SCOPE_MISMATCH';end if;
 update ai_execution_reservations set state='SUBMITTED',observed_evidence_id=null,updated_at=clock_timestamp() where execution_account_id=a.id and state='OBSERVED';
 update ai_execution_reservations set state='OBSERVED',observed_evidence_id=e.id,updated_at=clock_timestamp() where execution_account_id=a.id and customer_id=a.customer_id and decision_id=any(p_decision_ids) and state in('SUBMITTED','UNCERTAIN');
end$$;
revoke all on function public.mark_ai_execution_reservations_observed(uuid,uuid,text[],uuid) from public,anon,authenticated;
grant execute on function public.mark_ai_execution_reservations_observed(uuid,uuid,text[],uuid) to service_role;

create function public.ai_certified_entry_current(p_plan text,p_account text) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from certified_runtime_artifacts r
 join connected_execution_accounts a on a.id::text=r.account_id
 join execution_account_policy_decisions d on d.id=r.execution_plan#>>'{risk_decision,decision_id}' and d.execution_account_id=a.id and d.customer_id=a.customer_id
 join ai_execution_reservations reservation on reservation.decision_id=d.id and reservation.execution_plan_id=p_plan
 where r.execution_plan->>'execution_plan_id'=p_plan and r.account_id=p_account
 and a.enabled and a.execution_enabled and a.runtime_control in('START','RESUME') and upper(a.provider_health)='HEALTHY'
 and d.decision in('ALLOW','REDUCE') and d.policy_version=a.policy_version
 and (d.decision_evidence#>>'{aiAdmission,sourceVersion}')::integer=(a.policy_overrides#>>'{ai_execution,version}')::integer
 and d.decision_evidence#>>'{aiAdmission,planHash}'=r.execution_plan#>>'{ai_management,planHash}'
 and d.decision_evidence#>>'{aiAdmission,opportunityId}'=d.signal_id::text
 and (d.decision_evidence#>>'{aiAdmission,objective,expiresAt}')::timestamptz>clock_timestamp()
 and reservation.state in('RESERVED','SUBMITTED') and public.ai_account_entry_current(a.id,d.signal_id)
 and public.execution_environment_permitted(a.id)
 and exists(select 1 from execution_entitlement_bindings b join phase_h_entitlements e on e.id=b.entitlement_id and e.customer_id=b.customer_id
  where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.state='ACTIVE' and e.state='ACTIVE' and e.source<>'NOT_CONFIGURED' and e.valid_until>clock_timestamp()))
$$;
revoke all on function public.ai_certified_entry_current(text,text) from public,anon,authenticated;
grant execute on function public.ai_certified_entry_current(text,text) to service_role;

do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.claim_certified_execution(text,text,jsonb)'::regprocedure);
 target:='for item in select * from jsonb_array_elements(p_requests) loop';
 if position(target in definition)=0 then raise exception 'AI_CERTIFIED_CLAIM_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,$body$
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 perform 1 from connected_execution_accounts where id::text=p_account_id for update;
 if exists(select 1 from connected_execution_accounts where id::text=p_account_id and policy_overrides?'ai_execution')
 and exists(select 1 from jsonb_array_elements(p_requests) request where not exists(select 1 from certified_runtime_claims where idempotency_key=request->>'key' and execution_plan_id=p_execution_plan_id and account_id=p_account_id and state='completed'))
 and public.ai_certified_entry_current(p_execution_plan_id,p_account_id) is distinct from true then raise exception 'AI_CERTIFIED_ENTRY_NO_LONGER_ADMISSIBLE';end if;
 $body$||target);execute definition;
end $patch$;

-- Bridge payloads must preserve the certified AI market and complete exit plan.
-- Management commands are deliberately not subject to current AI entry switches.
create function public.ai_mt5_command_current(p_command jsonb,p_owner uuid,p_native_account uuid) returns boolean
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare payload jsonb:=p_command->'payload';artifact jsonb;d execution_account_policy_decisions;orders jsonb;begin
 select * into d from execution_account_policy_decisions where id=payload->>'phase_d_decision_id' and customer_id=p_owner;
 if not found or public.ai_certified_entry_current(payload->>'execution_plan_id',d.execution_account_id::text) is distinct from true then return false;end if;
 select execution_plan into artifact from certified_runtime_artifacts where account_id=d.execution_account_id::text and execution_plan->>'execution_plan_id'=payload->>'execution_plan_id';
 select jsonb_agg(o order by ord) into orders from jsonb_array_elements(artifact->'orders') with ordinality a(o,ord) where o->>'role' in('ENTRY_TP1','ENTRY_TP2');
 return exists(select 1 from connected_execution_accounts where id=d.execution_account_id and customer_id=p_owner and provider_account_identity=p_native_account::text)
 and payload->'ai_management' is not distinct from artifact->'ai_management'
 and payload->>'ai_market' is not distinct from artifact#>>'{strategy_plan,evidence,strategy_specific,ai_origin,plan,market}'
 and payload->>'signal_id'=d.signal_id::text and payload->>'execution_account_id'=d.execution_account_id::text
 and payload->>'policy_version'=d.policy_version and payload->>'symbol'=artifact#>>'{routing,provider_symbol}'
 and payload->>'side'=artifact#>>'{strategy_plan,decision,action}'
 and (payload->>'quantity')::numeric=d.approved_quantity
 and (payload->>'stop_loss')::numeric=(artifact#>>'{strategy_plan,risk_proposal,initial_stop}')::numeric
 and (payload->>'take_profit_1')::numeric=(artifact#>>'{strategy_plan,risk_proposal,tp1}')::numeric
 and (payload->>'take_profit_2')::numeric=(artifact#>>'{strategy_plan,risk_proposal,tp2}')::numeric
 and (payload->>'maximum_holding_seconds')::integer=(artifact#>>'{ai_management,maxHoldingSeconds}')::integer
 and jsonb_typeof(payload->'native_child_orders')='array'
 and jsonb_array_length(payload->'native_child_orders')=jsonb_array_length(orders)
 and (select count(distinct child->>'client_order_id') from jsonb_array_elements(payload->'native_child_orders') child)=jsonb_array_length(orders)
 and not exists(select 1 from jsonb_array_elements(payload->'native_child_orders') child where not exists(select 1 from jsonb_array_elements(orders) planned where planned->>'client_order_id'=child->>'client_order_id' and planned->>'role'=child->>'role' and (planned->>'quantity')::numeric=(child->>'quantity')::numeric and planned#>>'{provider_payload,symbol}'=child->>'symbol' and planned#>>'{provider_payload,side}'=child->>'side' and planned#>>'{provider_payload,action}'=child->>'action' and (planned->>'stop_loss')::numeric=(child->>'sl')::numeric and (planned->>'take_profit')::numeric=(child->>'tp')::numeric and planned#>'{provider_payload,type_filling}' is not distinct from child->'fill_policy'));
end$$;
revoke all on function public.ai_mt5_command_current(jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function public.ai_mt5_command_current(jsonb,uuid,uuid) to service_role;

do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.claim_mt5_command(uuid,uuid,text,text)'::regprocedure);
 target:='AND (c.operation <> ''OPEN_POSITION'' OR (';
 if position(target in definition)=0 then raise exception 'AI_MT5_CLAIM_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,$body$
 AND (c.operation <> 'OPEN_POSITION' OR (
 ((exists(select 1 from execution_account_policy_decisions d join connected_execution_accounts a on a.id=d.execution_account_id where d.id=c.payload->>'phase_d_decision_id' and a.policy_overrides?'ai_execution') and public.ai_mt5_command_current(to_jsonb(c),p_owner_id,p_account_id))
 OR (not exists(select 1 from execution_account_policy_decisions d join connected_execution_accounts a on a.id=d.execution_account_id where d.id=c.payload->>'phase_d_decision_id' and a.policy_overrides?'ai_execution') AND (
 $body$);
 target:='AND c.payload->>''certified'' = ''true''';
 if position(target in definition)=0 then raise exception 'AI_MT5_CLAIM_CERTIFICATION_REQUIRED';end if;
 definition:=replace(definition,target,'))) '||target);execute definition;
end $patch$;

-- Bybit reports aggregate wallet totals in USD. AI sizing uses actual USDT
-- collateral and an independently observed conversion where one is needed.
create function public.ai_bybit_usdt_finance(p_raw jsonb) returns jsonb
language plpgsql immutable set search_path=public,pg_temp as $$
declare wallets jsonb:=coalesce(p_raw#>'{wallet,list}',p_raw#>'{bybit_snapshot,wallet,list}');w jsonb;coin jsonb;other jsonb;begin
 if jsonb_typeof(wallets) is distinct from 'array' or jsonb_array_length(wallets)<>1 then return null;end if;
 w:=wallets->0;
 if w->>'accountType' is distinct from 'UNIFIED' or jsonb_typeof(w->'coin') is distinct from 'array' or (select count(*) from jsonb_array_elements(w->'coin') c where c->>'coin'='USDT')<>1 then return null;end if;
 for other in select c from jsonb_array_elements(w->'coin') c where c->>'coin'<>'USDT' loop
  if nullif(other->>'equity','')::numeric is distinct from 0 or nullif(other->>'walletBalance','')::numeric is distinct from 0 or nullif(other->>'usdValue','')::numeric is distinct from 0 or nullif(other->>'borrowAmount','')::numeric is distinct from 0 then return null;end if;
 end loop;
 select c into coin from jsonb_array_elements(w->'coin') c where c->>'coin'='USDT';
 if nullif(coin->>'borrowAmount','')::numeric is distinct from 0 or nullif(coin->>'spotBorrow','')::numeric is distinct from 0 then return null;end if;
 if nullif(coin->>'walletBalance','')::numeric<=0 or nullif(coin->>'equity','')::numeric<=0 or coin->>'walletBalance' is null or coin->>'equity' is null then return null;end if;
 return jsonb_build_object('balance',nullif(coin->>'walletBalance','')::numeric,'equity',nullif(coin->>'equity','')::numeric,'currency','USDT','credit',nullif(coin->>'bonus','')::numeric);
exception when invalid_text_representation or numeric_value_out_of_range then return null;
end$$;
revoke all on function public.ai_bybit_usdt_finance(jsonb) from public,anon,authenticated;
grant execute on function public.ai_bybit_usdt_finance(jsonb) to service_role;

do $patch$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.track_current_provider_risk(uuid,uuid)'::regprocedure);
 target:='else balance_value:=nullif(raw->>''account_wallet_balance'','''')::numeric;equity_value:=nullif(raw->>''account_equity'','''')::numeric;currency_value:=raw->>''account_currency'';end if;';
 if position(target in definition)=0 then raise exception 'AI_NATIVE_USDT_TRACKER_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,$body$
 elsif a.policy_overrides?'ai_execution' then
  balance_value:=(public.ai_bybit_usdt_finance(raw)->>'balance')::numeric;
  equity_value:=(public.ai_bybit_usdt_finance(raw)->>'equity')::numeric;
  currency_value:=public.ai_bybit_usdt_finance(raw)->>'currency';
 else balance_value:=nullif(raw->>'account_wallet_balance','')::numeric;equity_value:=nullif(raw->>'account_equity','')::numeric;currency_value:=raw->>'account_currency';end if;
 $body$);execute definition;
end $patch$;

create function public.ai_setup_current_snapshot(p_customer uuid,p_account uuid) returns jsonb
language plpgsql security invoker set search_path=public,pg_temp as $$
declare a connected_execution_accounts;p jsonb;raw jsonb;finance jsonb;observed timestamptz;flat boolean;begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_customer;
 if not found then raise exception 'ACCOUNT_OWNERSHIP_REQUIRED';end if;
 if upper(a.provider) like 'MT5_%' then
  select to_jsonb(s) into p from mt5_account_snapshots s join mt5_accounts m on m.id=s.account_id and m.user_id=s.owner_id and m.bridge_id=s.bridge_id and m.credential_ref=a.credential_ref
  where s.owner_id=a.customer_id and s.account_id::text=a.provider_account_identity order by s.captured_at desc limit 1;
  flat:=p->>'terminal_authenticated'='true' and p#>>'{read_status,positions}'='true' and p#>>'{read_status,orders}'='true' and jsonb_array_length(p->'positions')=0 and jsonb_array_length(p->'orders')=0 and upper(p#>>'{terminal_identity,provider_environment}')=upper(a.environment);
  observed:=(p->>'captured_at')::timestamptz;
  finance:=jsonb_build_object('balance',(p->>'balance')::numeric,'equity',(p->>'equity')::numeric,'currency',p->>'currency','credit',case when (p#>>'{terminal_identity,credit_observed_at}')::timestamptz between (p->>'captured_at')::timestamptz-interval '30 seconds' and (p->>'captured_at')::timestamptz then p#>'{terminal_identity,account_credit_amount}' else null::jsonb end);
 else
  select to_jsonb(s) into p from execution_account_runtime_proof s where s.customer_id=a.customer_id and s.account_id=a.account_id and s.provider=a.provider and s.execution_instance_id=a.execution_instance_id and s.credential_ref=a.credential_ref and upper(s.environment)=upper(a.environment) and s.monitor_status='healthy' order by s.observed_at desc limit 1;
  raw:=p->'account_state';observed:=(p->>'observed_at')::timestamptz;flat:=raw->>'flat_verified'='true';
  finance:=case when upper(a.provider)='BYBIT' then public.ai_bybit_usdt_finance(raw) else jsonb_build_object('balance',nullif(raw->>'account_total_wallet_balance','')::numeric,'equity',nullif(raw->>'account_total_margin_balance','')::numeric,'currency',raw->>'provider_account_currency','credit',raw->'provider_credit_amount') end;
 end if;
 if p is null or flat is distinct from true or observed is null or observed<clock_timestamp()-interval '30 seconds' or observed>clock_timestamp() or finance->>'currency' not in('USD','USDT') or finance->>'currency' is null or (finance->>'balance')::numeric is null or (finance->>'balance')::numeric<=0 or (finance->>'equity')::numeric<=0 or (finance->>'balance')::numeric::text in('NaN','Infinity','-Infinity') then raise exception 'CURRENT_FLAT_NATIVE_BASELINE_REQUIRED';end if;
 return finance||jsonb_build_object('observed_at',observed,'source_reference',coalesce(p->>'id',a.id::text||':'||observed::text),'execution_account_id',a.id,'customer_id',a.customer_id,'provider_account_identity',a.provider_account_identity,'policy_version',a.policy_version);
end$$;
revoke all on function public.ai_setup_current_snapshot(uuid,uuid) from public,anon,authenticated;
grant execute on function public.ai_setup_current_snapshot(uuid,uuid) to service_role;

-- Setup confirmation records a real current baseline and a reviewed provider
-- statement. Reaching a target can never manufacture a provider phase change.
alter table public.prop_profit_cycles drop constraint if exists prop_profit_cycles_target_pct_check;
alter table public.prop_profit_cycles add constraint prop_profit_cycles_target_pct_check check(target_pct in(2,3,4,5));
alter table public.prop_profit_cycles add column if not exists ai_source_version integer;

create function public.admin_confirm_ai_execution_baseline(p_actor uuid,p_customer uuid,p_account uuid,p_expected_version integer,p_setup jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 a connected_execution_accounts; prior account_observed_risk_tracking; c prop_profit_cycles;
 b hyro_instant_bindings; hc hyro_instant_cycles;
 s jsonb;owner jsonb;approval jsonb;confirmation jsonb;rules jsonb;terms jsonb;old_phase jsonb;tracked jsonb;
 credit numeric;balance_value numeric;initial_value numeric;high_value numeric;floor_value numeric;reference_value text;zone text;
 observed timestamptz;phase_started timestamptz;phase text;program text;revision text;actual_phase text;cycle_id uuid;baseline_id text;
 phase3 boolean:=false;hyro boolean:=false;phase_changed boolean:=false;new_cycle boolean:=false;reset_tracking boolean:=false;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_ROLE_REQUIRED';end if;
 if not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account and customer_id=p_customer for update;
 if not found or a.execution_enabled and a.runtime_control in('START','RESUME') then raise exception 'OWNED_PAUSED_ACCOUNT_REQUIRED';end if;
 if (a.policy_overrides#>>'{ai_execution,version}')::integer is distinct from p_expected_version then raise exception 'AI_ACCOUNT_POLICY_VERSION_CONFLICT';end if;
 reference_value:=nullif(btrim(p_setup->>'reference'),'');new_cycle:=p_setup->>'new_cycle'='true';
 if reference_value is null or length(reference_value)>1000 or p_setup->>'reviewed' is distinct from 'true' then raise exception 'REVIEWED_PROVIDER_BASELINE_REFERENCE_REQUIRED';end if;
 if exists(select 1 from ai_execution_reservations where execution_account_id=a.id and state<>'RELEASED') then raise exception 'AI_ACCOUNT_SUBMISSION_RECONCILIATION_REQUIRED';end if;
 if a.policy_overrides?'ai_objective_stop' and new_cycle is distinct from true then raise exception 'AI_OBJECTIVE_NEW_PHASE_OR_CYCLE_REVIEW_REQUIRED';end if;
 s:=public.ai_setup_current_snapshot(a.customer_id,a.id);observed:=(s->>'observed_at')::timestamptz;balance_value:=(s->>'balance')::numeric;owner:=a.policy_overrides->'ai_execution';
 select * into prior from account_observed_risk_tracking where execution_account_id=a.id for update;
 if prior.execution_account_id is not null and prior.customer_id<>a.customer_id then raise exception 'ACCOUNT_BASELINE_OWNERSHIP_REQUIRED';end if;
 credit:=case when jsonb_typeof(s->'credit')='number' then (s->>'credit')::numeric else (p_setup->>'baseline_credit_amount')::numeric end;
 if credit is null or credit<0 or (upper(a.provider) not like 'MT5_%' and credit>=balance_value) or credit::text in('NaN','Infinity','-Infinity') then raise exception 'KNOWN_BASELINE_CREDIT_REQUIRED';end if;
 baseline_id:='native-baseline:'||gen_random_uuid()::text;
 confirmation:=jsonb_build_object('verified',true,'execution_account_id',a.id,'customer_id',a.customer_id,'provider_account_identity',a.provider_account_identity,'policy_version',a.policy_version,'baseline_id',baseline_id,'baseline_at',observed,'baseline_credit_amount',credit,'source_reference',reference_value,'verified_by',p_actor,'verified_at',clock_timestamp());
 if a.account_mode='PERSONAL' then
  approval:=p_setup->'personal_capital';
  if jsonb_typeof(approval) is distinct from 'object' then raise exception 'PERSONAL_CAPITAL_LIMITS_REQUIRED';end if;
  approval:=approval||jsonb_build_object('scope',jsonb_build_object('accountId',a.id,'customerId',a.customer_id,'accountType','PERSONAL','provider',upper(a.provider),'environment',upper(a.environment),'accountCurrency',s->>'currency','accountPolicyVersion',a.policy_version,'capitalPolicyVersion',coalesce((owner#>>'{personal_capital,scope,capitalPolicyVersion}')::integer,0)+1),'approvalId','capital-approval:'||gen_random_uuid()::text,'approvedBy',p_actor,'approvedAt',clock_timestamp(),'baselineId',baseline_id,'baselineAt',observed,'baselineCashBalanceAmount',balance_value-case when upper(a.provider) like 'MT5_%' then 0 else credit end);
  if (approval->>'approvedPrincipalAmount')::numeric is null or (approval->>'approvedPrincipalAmount')::numeric<=0 or (approval->>'approvedPrincipalAmount')::numeric>(balance_value-(case when upper(a.provider) like 'MT5_%' then 0 else credit end)) then raise exception 'PERSONAL_CAPITAL_BASELINE_LIMIT';end if;
  owner:=jsonb_set(owner,'{personal_capital}',approval);
  zone:='UTC';initial_value:=balance_value;phase_started:=observed;
  -- A reviewed capital allocation does not erase an existing same-unit drawdown.
  reset_tracking:=prior.execution_account_id is null or prior.currency is distinct from s->>'currency';
 else
  rules:=a.policy_overrides->'approved_prop_rules';terms:=owner->'program_terms';old_phase:=a.policy_overrides->'provider_phase_confirmation';
  if rules->>'execution_account_id' is distinct from a.id::text or rules->>'customer_id' is distinct from a.customer_id::text or rules->>'policy_version' is distinct from a.policy_version or nullif(rules->>'approved_by','') is null or nullif(rules->>'approved_at','') is null then raise exception 'ACCOUNT_APPROVED_PROGRAM_SCOPE_REQUIRED';end if;
  hyro:=public.hyro_instant_rules_valid(rules);phase3:=public.phase3_prop_rules_validated(rules,a.account_mode);
  phase:=p_setup->>'phase';program:=p_setup->>'program_id';revision:=p_setup->>'program_version';
  actual_phase:=case when hyro then 'INSTANT' when phase3 then case rules->>'program_phase' when 'CHALLENGE' then 'PHASE_1' when 'VERIFICATION' then 'PHASE_2' else rules->>'program_phase' end else rules->>'account_stage' end;
  if phase is null or phase not in('PHASE_1','PHASE_2','FUNDED','INSTANT') or phase is distinct from actual_phase or
   (a.account_mode='PROP_INSTANT' and phase<>'INSTANT') or (a.account_mode='PROP_FUNDED' and phase<>'FUNDED') or (a.account_mode='PROP_EVALUATION' and phase not in('PHASE_1','PHASE_2')) then raise exception 'ACCOUNT_PROVIDER_PHASE_REQUIRED';end if;
  if program is distinct from (case when hyro then rules->>'provider_program_id' when phase3 then rules->>'program_id' else rules->>'firm_profile' end) or
   revision is distinct from (case when hyro then rules->>'provider_program_version' when phase3 then rules->>'profile_version' else rules->>'profile_revision' end) then raise exception 'ACCOUNT_APPROVED_PROGRAM_MISMATCH';end if;
  initial_value:=(rules->>'initial_balance')::numeric;
  if initial_value is null or initial_value<=0 or initial_value::text in('NaN','Infinity','-Infinity') then raise exception 'ACCOUNT_ORIGINAL_PROGRAM_BALANCE_REQUIRED';end if;
  if not hyro and not phase3 and (rules->>'bundle' is distinct from 'CELL47_CRYPTO_PROP' or coalesce(rules->>'firm_profile','') not in('CFT_2STEP','BRIGHT_2STEP','HYRO_BYBIT_2STEP') or
   terms->>'schema' is distinct from 'ai-execution-program-terms/v1' or terms->>'profileRevision' is distinct from revision or terms->>'phase' is distinct from phase or
   terms->>'accountId' is distinct from a.id::text or terms->>'customerId' is distinct from a.customer_id::text or terms->>'policyVersion' is distinct from a.policy_version or terms->>'accountCurrency' is distinct from s->>'currency' or
   coalesce(terms->>'sourceReference','') not like 'https://%' or nullif(terms->>'verifiedBy','') is null or nullif(terms->>'verifiedAt','') is null or
   (terms->>'totalLossPct')::numeric is null or (terms->>'totalLossPct')::numeric<=0 or (terms->>'totalLossPct')::numeric>=100) then raise exception 'ACCOUNT_OFFICIAL_PROGRAM_TERMS_REQUIRED';end if;
  -- A new approval revision is not a new provider phase and cannot erase the
  -- original balance, trading days or loss history.
  phase_changed:=old_phase is not null and (old_phase->>'phase' is distinct from phase or old_phase->>'program_id' is distinct from program);
  if phase_changed and (new_cycle is distinct from true or balance_value<>initial_value) then raise exception 'ACCOUNT_NEW_PHASE_INITIAL_BASELINE_REQUIRED';end if;
  if a.policy_overrides?'ai_objective_stop' and phase in('PHASE_1','PHASE_2') and not phase_changed then raise exception 'ACCOUNT_PROVIDER_PHASE_CHANGE_REQUIRED';end if;
  zone:=rules->>'reset_timezone';
  if hyro then
   select * into b from hyro_instant_bindings where execution_account_id=a.id and customer_id=a.customer_id and revoked_at is null for update;
   select * into hc from hyro_instant_cycles where execution_account_id=a.id and customer_id=a.customer_id and profile_revision=b.profile_revision and state<>'RESET' order by cycle_number desc limit 1 for update;
   if upper(a.provider)<>'BYBIT' or lower(a.environment)<>'demo' or s->>'currency'<>'USDT' or b.execution_account_id is null or b.provider_account_identity<>a.provider_account_identity or b.profile_revision::text is distinct from rules->>'profile_revision' or b.initial_balance<>initial_value or b.contract_verified is distinct from true or b.automation_permission_verified is distinct from true or hc.id is null or hc.baseline_balance<>initial_value or
    (hc.cycle_number>1 and (hc.prior_payout_confirmed is distinct from true or hc.withdrawal_reconciled is distinct from true)) then raise exception 'ACCOUNT_CURRENT_HYRO_BINDING_CYCLE_REQUIRED';end if;
   -- HYRO's own reconciliation is the only operation that creates a payout cycle.
   if new_cycle and (hc.objective_locked or hc.provider_breach or hc.state in('CLOSING','OBJECTIVE_REVIEW','PAYOUT_WAIT','PAYOUT_READY','PROVIDER_BREACH')) then raise exception 'PROVIDER_HYRO_WITHDRAWAL_RESET_REQUIRED';end if;
   if a.policy_overrides?'ai_objective_stop' and hc.opened_at<=(a.policy_overrides#>>'{ai_objective_stop,observed_at}')::timestamptz then raise exception 'PROVIDER_HYRO_WITHDRAWAL_RESET_REQUIRED';end if;
   cycle_id:=hc.id;phase_started:=b.issued_at;
   reset_tracking:=prior.execution_account_id is null or prior.currency is distinct from 'USDT';
  elsif phase3 then
   if phase_changed then
    if prior.execution_account_id is not null then
     update account_observed_risk_tracking set currency=s->>'currency',initial_balance=initial_value,inception_at=observed,total_peak_equity=greatest(balance_value,(s->>'equity')::numeric),daily_starting_balance=balance_value,daily_peak_equity=greatest(balance_value,(s->>'equity')::numeric),last_balance=balance_value,last_equity=(s->>'equity')::numeric,last_observed_at=observed,source_reference=s->>'source_reference',continuity_state='OBSERVED',reset_timezone=zone where execution_account_id=a.id;
    end if;
    -- Retain immutable old deal rows. The reader ignores pre-phase deals.
    update phase3_mt5_history_state set baseline_at=observed,baseline_balance=initial_value where execution_account_id=a.id and customer_id=a.customer_id;
   end if;
   tracked:=public.track_phase3_mt5_risk(a.customer_id,a.id);
   if tracked->>'state' is distinct from 'READY' then raise exception 'ACCOUNT_CURRENT_PHASE_HISTORY_REQUIRED';end if;
   select * into prior from account_observed_risk_tracking where execution_account_id=a.id;
   phase_started:=prior.inception_at;reset_tracking:=false;
  else
   if prior.execution_account_id is null or prior.currency is distinct from s->>'currency' or phase_changed then
    if phase in('PHASE_1','PHASE_2') and balance_value<>initial_value then raise exception 'ACCOUNT_NEW_PHASE_INITIAL_BASELINE_REQUIRED';end if;
    phase_started:=observed;reset_tracking:=true;
   else
    if prior.initial_balance<>initial_value then raise exception 'ACCOUNT_ORIGINAL_PROGRAM_BASELINE_REQUIRED';end if;
    phase_started:=prior.inception_at;reset_tracking:=false;
   end if;
  end if;
  if not hyro and phase in('FUNDED','INSTANT') then
   select * into c from prop_profit_cycles where execution_account_id=a.id and customer_id=a.customer_id order by cycle_number desc limit 1 for update;
   if c.id is not null and c.state in('CLOSING','PAYOUT_WAIT') then raise exception 'PROVIDER_PAYOUT_RECONCILIATION_REQUIRED';end if;
   if c.id is not null and (c.program_id is distinct from program or c.program_version is distinct from revision) and new_cycle is distinct from true then raise exception 'PROVIDER_PROGRAM_CYCLE_REVIEW_REQUIRED';end if;
   if c.id is not null and c.program_id=program and c.program_version=revision and c.state<>'RESET' and new_cycle is distinct from true then
    cycle_id:=c.id;
   else
    if c.id is not null and c.program_id=program and phase3 then
     perform public.reconcile_phase3_prop_withdrawal(a.id,(tracked#>>'{proof,id}')::bigint);
    end if;
    high_value:=greatest(initial_value,balance_value,case when c.program_id=program then c.highest_booked_balance end);
    if phase3 then
     select greatest(high_value,coalesce(max(booked),initial_value)) into high_value from (
      select (tracked#>>'{history,baseline_balance}')::numeric+sum((d.deal->>'profit')::numeric+(d.deal->>'commission')::numeric+(d.deal->>'swap')::numeric+(d.deal->>'fee')::numeric) over(order by d.deal_at,d.ticket) booked
      from phase3_mt5_deals d where d.execution_account_id=a.id and d.customer_id=a.customer_id and d.deal_at>(tracked#>>'{history,baseline_at}')::timestamptz and d.deal_at<=observed
     ) curve;
    end if;
    floor_value:=case when phase3 and rules->>'drawdown_model'='FTMO_INSTANT_BOOKED_TRAILING' then high_value-initial_value*.1
     when phase3 and rules->>'drawdown_model'='FUNDEDNEXT_INSTANT_CAPPED_BOOKED_TRAILING' then least(initial_value,high_value-initial_value*.06)
     when phase3 then initial_value*(1-(rules->>'total_loss_cap_pct')::numeric/100)
     else initial_value*(1-(terms->>'totalLossPct')::numeric/100) end;
    if c.program_id=program then floor_value:=greatest(floor_value,c.maximum_loss_floor,c.cycle_start_floor);end if;
    if floor_value is null or balance_value<=floor_value or (s->>'equity')::numeric<=floor_value then raise exception 'PROVIDER_WITHDRAWAL_BUFFER_EXHAUSTED';end if;
    update prop_profit_cycles set state='RESET' where execution_account_id=a.id and state<>'RESET';
    insert into prop_profit_cycles(execution_account_id,customer_id,cycle_number,baseline_balance,target_pct,profit_behavior,payout_wait_days,state,last_observed_at,program_id,program_version,program_rules,initial_balance,highest_booked_balance,cycle_start_floor,cycle_highest_booked_balance,maximum_loss_floor,baseline_observed_at,ai_source_version)
    select a.id,a.customer_id,coalesce(max(old.cycle_number),0)+1,balance_value,(owner->>'harvest_target_pct')::numeric,'STOP_AT_TARGET',coalesce((rules->>case when c.id is null then 'payout_wait_days_initial' else 'payout_wait_days_repeat' end)::integer,0),'ACTIVE',observed,program,revision,rules,initial_value,high_value,floor_value,balance_value,floor_value,observed,p_expected_version+1 from prop_profit_cycles old where old.execution_account_id=a.id returning id into cycle_id;
   end if;
  end if;
  a.policy_overrides:=a.policy_overrides||jsonb_build_object('provider_phase_confirmation',jsonb_build_object('verified',true,'execution_account_id',a.id,'customer_id',a.customer_id,'provider_account_identity',a.provider_account_identity,'program_id',program,'program_version',revision,'phase',phase,'policy_version',a.policy_version,'reference',reference_value,'verified_by',p_actor,'confirmed_at',clock_timestamp(),'phase_started_at',phase_started));
 end if;
 if not phase3 then
  if zone is null or not exists(select 1 from pg_timezone_names where name=zone) then raise exception 'PROVIDER_RESET_TIMEZONE_REQUIRED';end if;
  if reset_tracking then
   delete from account_observed_risk_tracking where execution_account_id=a.id;
   insert into account_observed_risk_tracking(execution_account_id,customer_id,currency,initial_balance,inception_at,total_peak_equity,tracking_day,daily_starting_balance,daily_peak_equity,last_balance,last_equity,last_observed_at,source_reference,continuity_state,reset_timezone)
   values(a.id,a.customer_id,s->>'currency',initial_value,phase_started,greatest(initial_value,balance_value,(s->>'equity')::numeric),timezone(zone,observed)::date,balance_value,greatest(balance_value,(s->>'equity')::numeric),balance_value,(s->>'equity')::numeric,observed,s->>'source_reference','OBSERVED',zone);
  else
   if prior.last_observed_at>observed or prior.reset_timezone<>zone then raise exception 'ACCOUNT_BASELINE_RECONCILIATION_REQUIRED';end if;
   update account_observed_risk_tracking set total_peak_equity=greatest(total_peak_equity,balance_value,(s->>'equity')::numeric),daily_starting_balance=case when tracking_day=timezone(zone,observed)::date then daily_starting_balance else last_balance end,daily_peak_equity=case when tracking_day=timezone(zone,observed)::date then greatest(daily_peak_equity,balance_value,(s->>'equity')::numeric) else greatest(last_balance,balance_value,(s->>'equity')::numeric) end,tracking_day=timezone(zone,observed)::date,last_balance=balance_value,last_equity=(s->>'equity')::numeric,last_observed_at=observed,source_reference=s->>'source_reference',continuity_state='OBSERVED' where execution_account_id=a.id;
  end if;
 end if;
 owner:=jsonb_set(owner,'{version}',to_jsonb(p_expected_version+1));
 update connected_execution_accounts set policy_overrides=(a.policy_overrides-'ai_objective_stop')||jsonb_build_object('ai_execution',owner,'provider_credit_confirmation',confirmation),execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',updated_at=clock_timestamp() where id=a.id;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor,'AI_NATIVE_BASELINE_CONFIRMED',jsonb_build_object('source_reference',s->>'source_reference','provider_reference',reference_value,'currency',s->>'currency','balance',balance_value,'credit',credit,'cycle_id',cycle_id,'phase',phase,'phase_started_at',phase_started,'risk_history_preserved',not reset_tracking,'version',p_expected_version+1));
 return jsonb_build_object('account_id',a.id,'policy',owner,'snapshot',s,'phase',phase,'cycle_id',cycle_id,'state','SAVED_PAUSED');
end$$;
revoke all on function public.admin_confirm_ai_execution_baseline(uuid,uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.admin_confirm_ai_execution_baseline(uuid,uuid,uuid,integer,jsonb) to service_role;

-- Purchased crypto prop programmes retain their actual account mode and a
-- versioned common Brain policy. Selecting them never starts execution.
alter table public.account_brain_assignments drop constraint if exists account_brain_assignments_brain_family_check;
alter table public.account_brain_assignments add constraint account_brain_assignments_brain_family_check check(brain_family in('PERSONAL_MT5_GROWTH','PERSONAL_BINANCE_CRYPTO','PERSONAL_BYBIT_CRYPTO','PROP_MT5_STRICT','PROP_BYBIT_CRYPTO'));
create function public.ai_crypto_prop_base_policy(p_provider text,p_mode text) returns jsonb
language plpgsql immutable set search_path=public,pg_temp as $$
declare instant boolean:=p_mode='PROP_INSTANT';mt5 boolean:=p_provider='MT5_PROP';begin
 if p_provider not in('BYBIT','MT5_PROP') or p_mode not in('PROP_EVALUATION','PROP_FUNDED','PROP_INSTANT') or mt5 and instant then raise exception 'AI_CRYPTO_PROP_POLICY_SCOPE_REQUIRED';end if;
 return jsonb_build_object('policy_id',case when mt5 then 'pol_mt5_crypto_prop_' else 'pol_bybit_prop_' end||case p_mode when 'PROP_EVALUATION' then 'eval' when 'PROP_FUNDED' then 'funded' else 'instant' end||'_v1',
  'policy_version','1.0.0','provider',p_provider,'account_type',p_mode,'max_risk_per_trade_pct',case when instant then .35 else .5 end,'max_portfolio_risk_pct',case when instant then .7 else 1.5 end,
  'max_daily_drawdown_pct',case when instant then 1.5 else 4 end,'max_total_drawdown_pct',case when instant then 5 when mt5 and p_mode='PROP_EVALUATION' then 9 else 8 end,'max_open_positions_total',case when instant then 2 else 3 end,'max_open_positions_per_symbol',1,
  'news_restriction',jsonb_build_object('mode','ALLOW','buffer_minutes_before',0,'buffer_minutes_after',0),
  'weekend_restriction',jsonb_build_object('mode','ALLOW','close_cutoff_utc','23:59:59'),
  'allowed_symbols','null'::jsonb,'max_leverage_allowed',case when mt5 then 100 else 5 end,'require_certified_claim',mt5);
end$$;
revoke all on function public.ai_crypto_prop_base_policy(text,text) from public,anon,authenticated;
grant execute on function public.ai_crypto_prop_base_policy(text,text) to service_role;

create function public.bind_ai_crypto_prop_program(p_actor uuid,p_account uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;r jsonb;owner jsonb;base jsonb;mode text;family text;instant boolean;begin
 if auth.role() is distinct from 'service_role' or not exists(select 1 from profiles where id=p_actor and role='admin') then raise exception 'ADMIN_REQUIRED';end if;
 select * into a from connected_execution_accounts where id=p_account for update;r:=a.policy_overrides->'approved_prop_rules';
 if not found or a.execution_enabled or a.runtime_control not in('PAUSE_NEW_ENTRIES','MANAGE_ONLY','STOP_AFTER_FLAT','EMERGENCY_STOP') or r->>'execution_account_id' is distinct from a.id::text or r->>'customer_id' is distinct from a.customer_id::text then raise exception 'AI_CRYPTO_PROP_CONFIGURED_PAUSED_ACCOUNT_REQUIRED';end if;
 instant:=public.hyro_instant_rules_valid(r);
 if instant then
  if upper(a.provider)<>'BYBIT' or lower(a.environment)<>'demo' or not exists(select 1 from hyro_instant_bindings b where b.execution_account_id=a.id and b.customer_id=a.customer_id and b.provider_account_identity=a.provider_account_identity and b.profile_revision::text=r->>'profile_revision' and b.revoked_at is null) then raise exception 'AI_HYRO_PROGRAM_BINDING_REQUIRED';end if;
  mode:='PROP_INSTANT';
 else
  if r->>'bundle' is distinct from 'CELL47_CRYPTO_PROP' or coalesce(r->>'firm_profile','') not in('CFT_2STEP','BRIGHT_2STEP','HYRO_BYBIT_2STEP') or coalesce(r->>'account_stage','') not in('PHASE_1','PHASE_2','FUNDED') or
   upper(a.provider) is distinct from (case when r->>'firm_profile'='HYRO_BYBIT_2STEP' then 'BYBIT' else 'MT5_PROP' end) then raise exception 'AI_CRYPTO_PROP_APPROVED_PROGRAM_REQUIRED';end if;
  mode:=case when r->>'account_stage'='FUNDED' then 'PROP_FUNDED' else 'PROP_EVALUATION' end;
 end if;
 base:=public.ai_crypto_prop_base_policy(upper(a.provider),mode);family:=case when upper(a.provider)='BYBIT' then 'PROP_BYBIT_CRYPTO' else 'PROP_MT5_STRICT' end;
 owner:=coalesce(a.policy_overrides->'ai_execution',public.default_ai_execution_policy(a));
 if owner->>'market' is distinct from 'crypto' then owner:=owner||jsonb_build_object('asset_selection',jsonb_build_object('mode','INHERIT_SHARED'),'source_mappings','[]'::jsonb);end if;
 owner:=owner||jsonb_build_object('version',coalesce((owner->>'version')::integer,0)+1,'enabled',false,'market','crypto','objective',case when instant then 'PROP_INSTANT' else 'PROP_TWO_STEP' end,'personal_capital',null);
 if owner#>>'{program_terms,profileRevision}' is distinct from r->>'profile_revision' then owner:=owner-'program_terms';end if;
 update account_brain_assignments set superseded_at=clock_timestamp() where execution_account_id=a.id and customer_id=a.customer_id and superseded_at is null;
 insert into account_brain_assignments(customer_id,execution_account_id,brain_family,policy_version,risk_preference,strategy_permissions,assignment_reason,assigned_by)
 values(a.customer_id,a.id,family,'1.0.0',(base->>'max_risk_per_trade_pct')::numeric,array['AI_ORIGIN'],'ADMIN_VERIFIED_CRYPTO_PROP_PROGRAM',p_actor);
 update connected_execution_accounts set account_mode=mode,policy_profile_id=base->>'policy_id',policy_version='1.0.0',policy_preset='PROP_SAFE',phase_h_certification_status='REQUIRED',execution_enabled=false,runtime_control='PAUSE_NEW_ENTRIES',
  policy_overrides=policy_overrides||jsonb_build_object('ai_execution',owner,'base_policy',base,'approved_prop_rules',r||jsonb_build_object('policy_version','1.0.0'),
   'policy_configuration',jsonb_build_object('preset','PROP_SAFE','riskPerTradePct',base->'max_risk_per_trade_pct','maxOpenRiskPct',base->'max_portfolio_risk_pct','maxCorrelatedRiskPct',base->'max_portfolio_risk_pct','maxDailyDrawdownPct',base->'max_daily_drawdown_pct','maxTotalDrawdownPct',case when instant then 5 else 8 end,'maxConcurrentPositions',2,'maxLeverage',5,'allowedStrategies','[]'::jsonb,'houseMoney','house-money/v1')),updated_at=clock_timestamp() where id=a.id;
 insert into phase_h_audit_events(customer_id,execution_account_id,actor_id,event_type,safe_metadata) values(a.customer_id,a.id,p_actor,'AI_CRYPTO_PROP_BRAIN_BOUND',jsonb_build_object('account_mode',mode,'policy_id',base->>'policy_id','source','AI_ONLY','new_entries_enabled',false));
end$$;
revoke all on function public.bind_ai_crypto_prop_program(uuid,uuid) from public,anon,authenticated;
grant execute on function public.bind_ai_crypto_prop_program(uuid,uuid) to service_role;

do $$declare definition text;target text;begin
 select pg_get_functiondef('public.configure_hyro_instant_program(uuid,uuid,jsonb,jsonb)'::regprocedure) into definition;
 target:='a.account_mode<>''PERSONAL''';
 if position(target in definition)=0 then raise exception 'HYRO_CONFIGURE_ACCOUNT_MODE_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'a.account_mode not in(''PERSONAL'',''PROP_INSTANT'')');
 target:='perform public.record_hyro_instant_snapshot(a.id,proof.observed_at);';
 if position(target in definition)=0 then raise exception 'HYRO_CONFIGURE_PROGRAM_BINDING_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,target||' perform public.bind_ai_crypto_prop_program(p_actor,a.id);');execute definition;
 select pg_get_functiondef('public.admin_set_cell47_account_controls(uuid,uuid,uuid,jsonb)'::regprocedure) into definition;
 target:='return jsonb_build_object(''execution_account_id'',a.id,''new_entries_enabled'',false,''certification'',''REQUIRED'');';
 if position(target in definition)=0 then raise exception 'CELL47_CONFIGURE_PROGRAM_BINDING_PATCH_REQUIRED';end if;
 definition:=replace(definition,target,'if approved is not null and approved->>''firm_profile'' in(''CFT_2STEP'',''BRIGHT_2STEP'',''HYRO_BYBIT_2STEP'') then perform public.bind_ai_crypto_prop_program(p_actor,a.id);end if; '||target);execute definition;
end$$;

create function public.latch_ai_account_objective_stop() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare a connected_execution_accounts;begin
 if new.review->>'decision' not in('PAUSE','WAIT') or not(coalesce(new.review->'reasonCodes','[]'::jsonb)?|array['HARVEST_TARGET_REACHED_STOP_NEW_ENTRIES','PROVIDER_MINIMUM_REACHED_STOP_NEW_ENTRIES','TARGET_REACHED_PROVIDER_PHASE_CONFIRMATION_REQUIRED']) then return new;end if;
 select * into a from connected_execution_accounts where id=new.execution_account_id and customer_id=new.customer_id for update;
 if not found or new.source_version is distinct from (a.policy_overrides#>>'{ai_execution,version}')::integer or new.review->>'accountPolicyVersion' is distinct from a.policy_version or new.observed_at<clock_timestamp()-interval '30 seconds' or new.observed_at>clock_timestamp() then raise exception 'CURRENT_AI_OBJECTIVE_REVIEW_REQUIRED';end if;
 update connected_execution_accounts set runtime_control='PAUSE_NEW_ENTRIES',policy_overrides=policy_overrides||jsonb_build_object('ai_objective_stop',jsonb_build_object('review_id',new.id,'phase',new.review->>'phase','reason_codes',new.review->'reasonCodes','observed_at',new.observed_at,'source_version',new.source_version)),updated_at=clock_timestamp() where id=a.id;
 update account_signal_authorization_jobs set state='RECORDED',dispatch_state='EXPIRED',last_error='AI_ACCOUNT_OBJECTIVE_STOP',updated_at=clock_timestamp() where execution_account_id=a.id and (state='PENDING' or dispatch_state='PENDING');
 insert into phase_h_audit_events(customer_id,execution_account_id,event_type,safe_metadata) values(a.customer_id,a.id,'AI_ACCOUNT_OBJECTIVE_STOP',jsonb_build_object('review_id',new.id,'reasons',new.review->'reasonCodes','existing_management_unchanged',true));
 return new;
end$$;
create trigger ai_objective_stop_on_review after insert on ai_account_objective_reviews for each row execute function public.latch_ai_account_objective_stop();

-- A reviewed new provider phase keeps the immutable old-phase deal archive.
-- Coverage assertions concern only the current confirmed history baseline.
do $phase_history$ declare definition text;target text;begin
 definition:=pg_get_functiondef('public.track_phase3_mt5_risk(uuid,uuid)'::regprocedure);
 target:='d.deal_at>=from_at and d.deal_at<=to_at';
 if position(target in definition)=0 then raise exception 'PHASE3_HISTORY_BASELINE_PATCH_TARGET_REQUIRED';end if;
 definition:=replace(definition,target,'d.deal_at>=from_at and d.deal_at<=to_at and d.deal_at>h.baseline_at');
 execute definition;
end $phase_history$;
