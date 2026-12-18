import {signalDiscoveryCadence} from './signal-discovery-cadence.ts';
import {loadSignalRuntimeSettings,parseSignalRuntimeDraft} from './signal-runtime-settings.ts';
import {clearSignalConnectionCache, loadSignalConnections, resolveSignalEnvironment, SIGNAL_SERVICE_FIELDS, signalConnectionStatus, signalValuesForSave, type SignalEnv, type SignalService} from './signal-service-settings.ts';

export const SIGNAL_SETUP_ACTIONS = ['SIGNAL_SETUP_OVERVIEW', 'SAVE_SIGNAL_CONNECTION', 'VERIFY_SIGNAL_CONNECTION', 'PREPARE_SIGNAL_PILOT', 'SAVE_SIGNAL_RUNTIME_SETTINGS'] as const;
const safeError = (error: any) => {
  const text = String(error?.message ?? '');
  return Error(['SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED', 'CONFIRMED_HASHIBOT_ADMIN_REQUIRED', 'SIGNAL_CONNECTION_FIELDS_INVALID']
    .find(code => text.includes(code)) ?? 'SIGNAL_CONNECTIONS_UNAVAILABLE');
};
const serviceName = (value: unknown): SignalService => {
  if (value !== 'OPENAI' && value !== 'TELEGRAM') throw Error('SIGNAL_SERVICE_REQUIRED');
  return value;
};

/** Authentication/model discovery only: no Responses request and no Telegram message. */
export async function inspectSignalConnection(service: SignalService, env: SignalEnv, model: string, fetcher: typeof fetch = fetch) {
  const key = env(SIGNAL_SERVICE_FIELDS[service][0]);
  if (!key) return {verified: false, identity: {}, error: 'CONNECTION_MISSING'};
  if (service === 'OPENAI' && !/^[A-Za-z0-9._-]{1,100}$/.test(model)) return {verified: false, identity: {}, error: 'MODEL_UNAVAILABLE'};
  try {
    const response = await fetcher(service === 'OPENAI' ? `https://api.openai.com/v1/models/${encodeURIComponent(model)}` : `https://api.telegram.org/bot${key}/getMe`, {
      method: 'GET', ...(service === 'OPENAI' ? {headers: {Authorization: `Bearer ${key}`}} : {}), signal: AbortSignal.timeout(8000),
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403) return {verified: false, identity: {}, error: 'KEY_REJECTED'};
    if (service === 'OPENAI' && response.status === 404) return {verified: false, identity: {}, error: 'MODEL_UNAVAILABLE'};
    if (service === 'OPENAI' && response.ok && data.id === model) return {verified: true, identity: {model}, error: null};
    if (service === 'TELEGRAM' && response.ok && data.ok === true && data.result?.is_bot === true
      && /^[0-9]{1,20}$/.test(String(data.result.id)) && /^[A-Za-z0-9_]{1,64}$/.test(String(data.result.username ?? '')))
      return {verified: true, identity: {bot_id: String(data.result.id), bot_username: String(data.result.username)}, error: null};
    return {verified: false, identity: {}, error: 'CONNECTION_CHECK_FAILED'};
  } catch { return {verified: false, identity: {}, error: 'CONNECTION_CHECK_FAILED'}; } // Never echo a token-bearing Telegram URL.
}

export async function signalSetupOverview(db: any, fallback: SignalEnv) {
  const connections = await loadSignalConnections(db);
  const queries = [
    ['budget', () => db.from('ai_generation_budget_policy').select('enabled,daily_cost_cap_microusd,period_cost_cap_microusd,daily_token_cap,period_token_cap,credit_period_start,credit_period_end').eq('id', 1).maybeSingle()],
    ['program', () => db.from('ai_opportunity_program').select('mode,version,source_use,bybit_first,strategy_gpt_enabled,enabled_markets,min_interval_seconds,daily_generation_limit,max_symbols_per_pass,max_plans_per_run,max_output_tokens,approved_at,valid_until').eq('id', 1).maybeSingle()],
    ['model', () => db.from('phase_o_agent_configurations').select('provider,model,analysis_model,enabled,paused_at,monthly_budget_units,languages,permitted_tasks,content_mix,timeout_ms').eq('role', 'CONTENT_PROOF').maybeSingle()],
    ['scanner', () => db.from('scanner_config').select('is_enabled,schedule_enabled,scan_crypto_enabled,scan_forex_enabled,signal_enable_forex,scan_interval_minutes,updated_at').eq('id', 1).maybeSingle()],
    ['rooms', () => db.from('telegram_audience_configuration').select('audience,chat_id,enabled,bot_permission_verified_at').in('audience', ['FREE','VIP_CRYPTO','VIP_FOREX_GOLD','ADMIN'])],
    ['schedules', () => db.rpc('signal_mode_schedule_state')],
    ['generation', () => db.from('ai_generation_requests').select('id,provider,model,status,charged_cost_microusd,created_at,settled_at').eq('operation', 'ai_opportunity_generation').order('created_at', {ascending: false}).limit(1)],
    ['model_prices', () => db.from('ai_generation_model_prices').select('provider,model,enabled,valid_until,input_microusd_per_token,output_microusd_per_token,cached_input_microusd_per_token,cache_write_microusd_per_token,reasoning_effort,source_url').eq('provider', 'openai').limit(100)],
    ['feed', () => db.from('candles').select('symbol,timeframe,source,open_time').order('open_time', {ascending: false}).limit(1)],
    ['runs', () => db.from('ai_opportunity_runs').select('id,status,generation_id,created_at,finished_at').order('created_at', {ascending: false}).limit(1)],
    ['delivery', () => db.from('signal_publication_work').select('id,destination,status,updated_at').eq('event_type', 'AI_OPPORTUNITY').eq('status', 'sent').order('updated_at', {ascending: false}).limit(1)],
    ['outcomes', () => db.from('ai_opportunity_events').select('event_type,occurred_at,opportunity_id').in('event_type', ['TP1','TP2','SL','TIMEOUT','EXPIRED','INVALIDATED']).order('occurred_at', {ascending: false}).limit(1)],
    ['content', () => db.from('telegram_channel_content_policy').select('audience,enabled,content,tp1_image_daily_cap,version')],
  ] as const;
  const data: Record<string, any> = {}, unavailable: string[] = [];
  const results = await Promise.allSettled(queries.map(([, query]) => query()));
  results.forEach((result, index) => {
    const name = queries[index][0];
    if (result.status === 'rejected' || result.value.error) { data[name] = null; unavailable.push(name); }
    else data[name] = result.value.data;
  });
  const runtime=await loadSignalRuntimeSettings(db,fallback).catch(()=>{unavailable.push('runtime');return null;});
  const now = Date.now(), budget = data.budget, program = data.program;
  const budgetConfirmed = budget?.enabled === true && Number(budget.daily_cost_cap_microusd) > 0 && Number(budget.period_cost_cap_microusd) > 0
    && Date.parse(budget.credit_period_start) <= now && Date.parse(budget.credit_period_end) > now;
  return {state: unavailable.length ? 'PARTIAL' : 'OK', observed_at: new Date().toISOString(), unavailable,
    connections: (Object.keys(SIGNAL_SERVICE_FIELDS) as SignalService[]).map(service => signalConnectionStatus(service, connections[service], fallback, data.model?.analysis_model ?? '')),
    ...data, runtime, budget_confirmed: budgetConfirmed,
    hourly_bounded: !!program && program.min_interval_seconds >= 3600 && program.daily_generation_limit <= 24,
    discovery_cadence: signalDiscoveryCadence(program),
    minimum_jobs: ['hashibot_scheduled_market_scanner_5m', 'hashibot_conditional_watch_1m', 'hashibot_reporting_1m'],
    optional_jobs: {legacy_signal_outcomes: 'hashibot_outcomes_5m', briefs_and_news: 'hashibot_intelligence_5m', paid_membership: 'hashibot_telegram_membership_1m'},
  };
}

/** Caller must be a confirmed HashiBot admin; each mutating RPC repeats that check. */
export async function handleSignalSetupAction(db: any, actor: string, body: Record<string, unknown>, fallback: SignalEnv, fetcher: typeof fetch = fetch) {
  if (body.action === 'SIGNAL_SETUP_OVERVIEW') return signalSetupOverview(db, fallback);
  if (body.action === 'PREPARE_SIGNAL_PILOT') {
    const result = await db.rpc('prepare_hashibot_signal_pilot', {p_actor: actor});
    if (result.error) {
      const message = String(result.error.message ?? '');
      throw Error(['ONE_EXISTING_JOB_PER_SIGNAL_TASK_REQUIRED','PAUSE_SELECTED_SIGNAL_JOBS_FIRST','CONFIRMED_HASHIBOT_ADMIN_REQUIRED','SIGNAL_DISCOVERY_CADENCE_REQUIRED'].find(code => message.includes(code)) ?? 'SIGNAL_PILOT_PREPARATION_UNAVAILABLE');
    }
    if (result.data?.state !== 'PREPARED_PAUSED' || !Array.isArray(result.data.jobs) || result.data.jobs.length !== 3 || result.data.jobs.some((job: any) => job.active !== false))
      throw Error('SIGNAL_PILOT_PREPARATION_UNCONFIRMED');
    return result.data;
  }
  if(body.action==='SAVE_SIGNAL_RUNTIME_SETTINGS') {
    if(!Number.isSafeInteger(body.expected_revision)||Number(body.expected_revision)<0||body.override_environment!==true)throw Error('SIGNAL_RUNTIME_EXPLICIT_OVERRIDE_REQUIRED');
    const settings=parseSignalRuntimeDraft(body.settings);
    const result=await db.rpc('save_hashibot_signal_runtime_settings',{p_actor:actor,p_expected_revision:body.expected_revision,p_settings:settings,p_override_environment:true});
    if(result.error)throw Error(['SIGNAL_RUNTIME_CHANGED_RELOAD_REQUIRED','CONFIRMED_HASHIBOT_ADMIN_REQUIRED','SIGNAL_RUNTIME_SETTINGS_INVALID',
      'CURRENT_MATCHING_AI_PROGRAM_REQUIRED','CURRENT_GPT_STRATEGY_APPROVAL_REQUIRED','LEGACY_SIGNAL_LIFECYCLES_MUST_FINISH']
      .find(code=>String(result.error.message??'').includes(code))??'SIGNAL_RUNTIME_SETTINGS_UNAVAILABLE');
    if(result.data?.state!=='SAVED')throw Error('SIGNAL_RUNTIME_SETTINGS_UNAVAILABLE');
    return {state:'SAVED',runtime:await loadSignalRuntimeSettings(db,fallback)};
  }
  const service = serviceName(body.service), connections = await loadSignalConnections(db), saved = connections[service];
  if (!Number.isSafeInteger(body.expected_revision) || Number(body.expected_revision) < 0 || body.expected_revision !== (saved?.revision ?? 0))
    throw Error('SIGNAL_CONNECTION_CHANGED_RELOAD_REQUIRED');
  if (body.action === 'SAVE_SIGNAL_CONNECTION') {
    const values = signalValuesForSave(service, body.values);
    // Preserve compatible Edge values on the first explicit save. Legacy companion
    // secrets outside the current format are omitted so the private RPC generates them.
    if (!saved) for (const key of SIGNAL_SERVICE_FIELDS[service]) {
      const legacy = fallback(key);
      if (values[key] || !legacy) continue;
      if (service === 'TELEGRAM' && key !== 'TELEGRAM_BOT_TOKEN') {
        try { Object.assign(values, signalValuesForSave(service, {[key]: legacy})); }
        catch (error) { if (!(error instanceof Error) || error.message !== 'SIGNAL_CONNECTION_FIELDS_INVALID') throw error; }
      } else values[key] = legacy;
    }
    const result = await db.rpc('save_hashibot_signal_connection', {p_actor: actor, p_service: service, p_expected_revision: body.expected_revision, p_values: values});
    if (result.error) throw safeError(result.error);
    clearSignalConnectionCache(db);
    return {...result.data, connection: signalConnectionStatus(service, (await loadSignalConnections(db))[service], fallback)};
  }
  if (body.action !== 'VERIFY_SIGNAL_CONNECTION') throw Error('SIGNAL_SETUP_ACTION_INVALID');
  const modelResult = service === 'OPENAI' ? await db.from('phase_o_agent_configurations').select('provider,analysis_model').eq('role', 'CONTENT_PROOF').maybeSingle() : {data: null, error: null};
  if (service === 'OPENAI' && (modelResult.error || modelResult.data?.provider !== 'openai')) throw Error('OPENAI_MODEL_CONFIGURATION_REQUIRED');
  const result = await inspectSignalConnection(service, resolveSignalEnvironment(connections, fallback, true), modelResult.data?.analysis_model ?? '', fetcher);
  if (!saved) {
    // Inspect legacy Edge secrets without silently copying/rotating them or changing any controls.
    return {state: result.verified ? 'AUTH_VERIFIED' : 'CHECK_FAILED', service, source: 'EDGE_ENVIRONMENT', revision: 0,
      verified_at: result.verified ? new Date().toISOString() : null, identity: result.identity, last_error: result.error,
      persistent: false, generation_or_delivery_verified: false};
  }
  const recorded = await db.rpc('record_hashibot_signal_verification', {p_actor: actor, p_service: service, p_revision: saved.revision,
    p_verified: result.verified, p_identity: result.identity, p_error: result.error});
  if (recorded.error) throw safeError(recorded.error);
  clearSignalConnectionCache(db);
  return {...recorded.data, generation_or_delivery_verified: false};
}
