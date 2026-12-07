-- Keep the observed status, audit row, paper projection and outbox in one transaction.
create function public.commit_reference_signal_outcome(
  p_signal_id uuid, p_previous_status text, p_expected_updated_at timestamptz,
  p_next_status text, p_price numeric, p_reason text, p_message text,
  p_paper_status text, p_paper_block_reason text, p_details text
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  signal_row public.signals%rowtype;
  occurred_at timestamptz;
  paper_updated boolean := false;
  publication_id uuid;
  event_version integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'SERVICE_ROLE_REQUIRED';
  end if;

  select * into signal_row from public.signals where id = p_signal_id for update;
  if not found or signal_row.status is distinct from p_previous_status
     or signal_row.updated_at is distinct from p_expected_updated_at
     or signal_row.mode_slug is not distinct from 'conditional_execution' then
    return jsonb_build_object('applied', false);
  end if;

  if (case
    when p_previous_status in ('waiting', 'new', 'approved') then
      p_next_status in ('active', 'expired') or
      (lower(signal_row.market_type) = 'forex' and p_next_status in ('tp1_hit', 'tp2_hit', 'sl_hit'))
    when p_previous_status = 'active' then p_next_status in ('tp1_hit', 'tp2_hit', 'sl_hit', 'expired')
    when p_previous_status = 'tp1_hit' then p_next_status in ('tp2_hit', 'sl_hit', 'expired')
    else false
  end) is distinct from true then
    raise exception 'INVALID_REFERENCE_OUTCOME_TRANSITION';
  end if;

  if exists (select 1 from public.signal_updates
             where signal_id = p_signal_id and new_status = p_next_status) then
    return jsonb_build_object('applied', false);
  end if;

  occurred_at := clock_timestamp();
  update public.signals set status = p_next_status, updated_at = occurred_at where id = p_signal_id;
  insert into public.signal_updates(
    signal_id, update_type, previous_status, old_status, new_status,
    message, price, reason, telegram_sent, created_at
  ) values (
    p_signal_id, 'outcome_status_change', p_previous_status, p_previous_status, p_next_status,
    p_message, p_price, p_reason, false, occurred_at
  );

  if signal_row.paper_execution_intent_id is not null and p_paper_status is not null then
    update public.paper_execution_intents
       set status = p_paper_status, block_reason = p_paper_block_reason, updated_at = occurred_at
     where id = signal_row.paper_execution_intent_id;
    paper_updated := found;
  end if;

  if p_next_status in ('tp1_hit', 'tp2_hit', 'sl_hit', 'expired') then
    event_version := array_position(array['active', 'tp1_hit', 'tp2_hit', 'sl_hit', 'expired', 'cancelled'], p_next_status);
    publication_id := public.enqueue_canonical_lifecycle_event(
      'signal-outcome:' || p_signal_id, 'SIGNAL_OUTCOME', event_version,
      p_signal_id, null, null, null, occurred_at,
      to_jsonb(signal_row) || jsonb_build_object('status', p_next_status, 'event_price', p_price, 'details', p_details),
      array['vip']
    );
  end if;

  return jsonb_build_object('applied', true, 'paper_updated', paper_updated, 'publication_id', publication_id);
end
$$;

revoke all on function public.commit_reference_signal_outcome(uuid,text,timestamptz,text,numeric,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.commit_reference_signal_outcome(uuid,text,timestamptz,text,numeric,text,text,text,text,text) to service_role;
