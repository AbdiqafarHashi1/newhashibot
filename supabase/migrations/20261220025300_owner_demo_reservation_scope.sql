begin;
-- The invoker reconciler cannot read the private owner grant. Expose just
-- equality against a server-recorded decision, with no caller-provided scope.
create or replace function hashibot_private.owner_demo_grant_matches(
 p_account uuid,p_customer uuid,p_decision text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.role() is not distinct from 'service_role' and exists(
   select from public.connected_execution_accounts a
   join public.execution_account_policy_decisions d
    on d.execution_account_id=a.id and d.customer_id=a.customer_id and d.policy_version=a.policy_version
   where a.id=p_account and a.customer_id=p_customer and d.id=p_decision
    and d.decision in ('ALLOW','REDUCE') and a.account_mode='PERSONAL'
    and ((a.provider='bybit' and a.environment='demo') or (a.provider='binance' and a.environment='testnet'))
    and d.decision_evidence#>'{aiAdmission,demoSignalSampling}'=hashibot_private.ai_demo_signal_mirror_scope(a)
 );
$$;
revoke all on function hashibot_private.owner_demo_grant_matches(uuid,uuid,text) from public,anon,authenticated;
grant execute on function hashibot_private.owner_demo_grant_matches(uuid,uuid,text) to service_role;

do $patch$
declare
 fn text:=pg_get_functiondef('public.reconcile_ai_execution_reservations(uuid,uuid)'::regprocedure);
 old_check text:=$sql$d.decision_evidence#>'{aiAdmission,demoSignalSampling}'=hashibot_private.ai_demo_signal_mirror_scope(a)$sql$;
 new_check text:='hashibot_private.owner_demo_grant_matches(a.id,a.customer_id,d.id)';
begin
 if strpos(fn,new_check)>0 and strpos(fn,old_check)=0 then return; end if;
 if strpos(fn,'Owner demo preclaim range rejection v1')=0 or strpos(fn,'SERVICE_ROLE_REQUIRED')=0
    or array_length(string_to_array(fn,old_check),1) is distinct from 2
    or strpos(fn,'SECURITY DEFINER')>0 then raise exception 'Unexpected reservation reconciler';end if;
 execute replace(fn,old_check,new_check);
end
$patch$;
commit;
