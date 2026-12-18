import {AI_DEFAULT_CONSUMER_CATALOG} from '../../../supabase/functions/_shared/ai-consumer-profiles';
import {applyAiConsumerProfileChanges} from '../../../supabase/functions/_shared/ai-consumer-profile-editing';
import type {Page} from '@playwright/test';
import {authenticateAdministrator, fulfillAdministratorIdentity} from './authFixture';
import type {TelegramContentPolicy} from '../../../src/lib/telegramContentPolicy';
import {assessSignalModeReadiness} from '../../../supabase/functions/_shared/signal-mode-readiness';
const TELEGRAM_AUDIENCES = ['FREE', 'VIP_CRYPTO', 'VIP_FOREX_GOLD', 'ADMIN'] as const;
const TELEGRAM_CONTENT_KEYS = ['new_signals', 'conditional_setups', 'tp1', 'tp2', 'stop_loss', 'break_even', 'trailing_updates', 'management_updates', 'expiry', 'cancellation', 'briefs', 'news', 'market_analysis', 'opportunity_watchlist', 'education', 'daily_recap', 'promotions', 'tp1_images', 'result_images', 'admin_alerts'] as const;

export async function telegramGodModeFixture(page: Page) {
  await authenticateAdministrator(page);
  const actions: Record<string, any>[] = [];
  const future = () => new Date(Date.now() + 7 * 86400_000).toISOString();
  const policies: TelegramContentPolicy[] = TELEGRAM_AUDIENCES.map(audience => ({audience, version: 1, enabled: true,
    content: Object.fromEntries(TELEGRAM_CONTENT_KEYS.map(key => [key, true])) as TelegramContentPolicy['content'],
    tp1_image_daily_cap: 3, updated_at: '2026-12-13T08:00:00Z', updated_by: '11111111-1111-4111-8111-111111111111'}));
  policies[0].content.news = false;
  policies[1].content.stop_loss = false;
  const control = {unavailable: false, saveFailure: '' as '' | 'DENIED' | 'READBACK_ERROR' | 'READBACK_STALE',
    failBudgetReadback: false, failScannerReadback: false, failSourceReadback: false, mismatchedWebReadback: false, deniedWebSave: false, malformedWebUsage: false, holdSave: false, releaseSave: () => {}};
  let policySaved = false, oldPolicies = structuredClone(policies), media = true, budgetSaved = false, scannerSaved = false, sourceSaved = false;
  let budget = {enabled: false, daily_cost_cap_microusd: 5_000_000, period_cost_cap_microusd: 75_000_000, daily_token_cap: 800_000, period_token_cap: 10_000_000, credit_period_start: new Date(Date.now() - 86400_000).toISOString(), credit_period_end: future()};
  let program = {enabled: true, education_enabled: true, free_enabled: true, daily_vip_limit: 4, daily_free_limit: 3, valid_until: future(), version: 1};
  let reviewer = {id: 1, version: 1, mode: 'OFF', max_candidates: 12, max_rank_shift: 2, daily_review_limit: 24, min_interval_seconds: 300, timeout_ms: 8000, max_output_tokens: 2400, valid_until: null as string | null};
  let profileCatalog=structuredClone(AI_DEFAULT_CONSUMER_CATALOG);
  let source = {id: 1, version: 1, mode: 'OFF', enabled_markets: ['crypto', 'forex'], frames: ['5m', '15m', '1h'], scalp_enabled: true, intraday_enabled: true,
    max_symbols_per_pass: 6, max_plans_per_run: 3, daily_generation_limit: 48, min_interval_seconds: 900, timeout_ms: 30000, max_output_tokens: 4000, free_sample_every: 5, valid_until: null as string | null};
  let roster = [{market: 'crypto', symbol: 'BTCUSDT', source_symbol: 'BTCUSDT', enabled: true, position: 1}, {market: 'crypto', symbol: 'ETHUSDT', source_symbol: 'ETHUSDT', enabled: true, position: 2}, {market: 'forex', symbol: 'XAUUSD', source_symbol: 'XAUUSD', enabled: true, position: 16}];
  let web = {version: 1, enabled: false, daily_request_limit: 4, min_interval_seconds: 1800, max_output_tokens: 2200, timeout_ms: 30000, valid_until: null as string | null, price_valid_until: future()};
  let webSaved = false;
  await page.route('**/*.supabase.co/**', async route => {
    if (await fulfillAdministratorIdentity(route)) return;
    const path = new URL(route.request().url()).pathname;
    if (control.unavailable) return route.fulfill({status: 503, json: {error: 'Fixture backend unavailable'}});
    if (path.endsWith('/signal_editorial_program')) return route.fulfill({json: program});
    if (path.endsWith('/subscriber_media_settings')) return route.fulfill({json: {enabled: media}});
    if (path.endsWith('/set_subscriber_media_enabled')) {const body = route.request().postDataJSON(); actions.push(body); media = body.p_enabled; return route.fulfill({json: [{enabled: media}]});}
    if (path.endsWith('/save_signal_editorial_program')) {const body = route.request().postDataJSON(); actions.push(body); program = {...program, enabled: body.p_enabled, daily_vip_limit: body.p_vip_limit, daily_free_limit: body.p_free_limit, education_enabled: body.p_education_enabled, free_enabled: body.p_free_enabled, version: program.version + 1}; return route.fulfill({json: [program]});}
    if (!path.endsWith('/phase-o-agents')) return route.fulfill({json: []});
    const body = route.request().postDataJSON(); actions.push(body);
    if (body.action === 'TELEGRAM_CONTENT_POLICY') {
      if (policySaved && control.saveFailure === 'READBACK_ERROR') return route.fulfill({status: 503, json: {error: 'Fixture policy readback unavailable'}});
      const rows = policySaved && control.saveFailure === 'READBACK_STALE' ? oldPolicies : policies;
      return route.fulfill({json: {state: 'OK', policies: rows, timezone: 'Africa/Nairobi', observed_at: new Date().toISOString(),
        media_usage: rows.map((p, i) => {const used = i === 0 ? 1 : i === 1 ? 2 : 0; return {audience: p.audience, day: '2026-12-13', used, cap: p.tp1_image_daily_cap, remaining: Math.max(0, p.tp1_image_daily_cap - used)};}),
        prerequisites: rows.map(p => ({audience: p.audience, channel_enabled: true, channel_ready: true, permission_verified_at: '2026-12-13T08:00:00Z', editorial_enabled: program.enabled, editorial_valid_until: program.valid_until, media_enabled: media})),
      }});
    }
    if (body.action === 'SAVE_TELEGRAM_CONTENT_POLICY') {
      if (control.saveFailure === 'DENIED') return route.fulfill({status: 403, json: {error: 'ADMIN_AUTHORIZATION_REQUIRED'}});
      const index = policies.findIndex(p => p.audience === body.audience);
      if (index < 0 || body.expected_version !== policies[index].version) return route.fulfill({status: 409, json: {error: 'TELEGRAM_CONTENT_POLICY_CHANGED_RELOAD_REQUIRED'}});
      oldPolicies = structuredClone(policies);
      policies[index] = {...policies[index], enabled: body.enabled, content: structuredClone(body.content), tp1_image_daily_cap: body.tp1_image_daily_cap, version: policies[index].version + 1};
      policySaved = true;
      if (control.holdSave) await new Promise<void>(resolve => {control.releaseSave = resolve;});
      return route.fulfill({json: {state: 'SAVED', policy: policies[index]}});
    }
    if (body.action === 'AI_USAGE') {
      if (budgetSaved && control.failBudgetReadback) return route.fulfill({status: 503, json: {error: 'Fixture allowance readback unavailable'}});
      return route.fulfill({json: {policy: budget, requests: [], usage: {day_cost_microusd: 1_000_000, period_cost_microusd: 5_000_000, day_tokens: 100, period_tokens: 500}, allocation: {version: 1, maximum_period_microusd: 100_000_000, ...Object.fromEntries(['discovery','news','channels','reserve'].map(key => [key, {allocated_microusd: Math.floor(budget.period_cost_cap_microusd * (key === 'discovery' ? .7 : .1)), charged_microusd: key === 'discovery' ? 5_000_000 : 0}]))}}});
    }
    if (body.action === 'SAVE_AI_BUDGET') {budget = {...budget, ...body}; budgetSaved = true; return route.fulfill({json: {state: 'SAVED', policy: budget}});}
    if (body.action === 'SCANNER_AI_OVERVIEW') {
      if (scannerSaved && control.failScannerReadback) return route.fulfill({status: 503, json: {error: 'Fixture scanner readback unavailable'}});
      return route.fulfill({json: {state: 'OK', policy: reviewer, recent: [], day: {reviews: 0, generated: 0, fallback: 0, pending: 0, limit: 24}}});
    }
    if (body.action === 'SAVE_SCANNER_AI_POLICY') {reviewer = {...reviewer, ...body, version: reviewer.version + 1}; scannerSaved = true; return route.fulfill({json: {state: 'SAVED', policy: reviewer}});}
    const editState=()=>({revision:profileCatalog.revision,catalog:profileCatalog.profiles,editable:source.mode==='OFF',blockers:source.mode==='OFF'?[]:[{code:'AI_PROFILE_SOURCE_MUST_BE_OFF',count:1}]});
    if(body.action==='AI_CONSUMER_PROFILE_EDIT_STATE')return route.fulfill({json:editState()});
    if(body.action==='SAVE_AI_CONSUMER_PROFILE'){if(!editState().editable)return route.fulfill({status:409,json:{error:'AI_PROFILE_EDIT_BLOCKED'}});if(body.expected_revision!==profileCatalog.revision)return route.fulfill({status:409,json:{error:'AI_CONSUMER_PROFILE_CHANGED_RELOAD_REQUIRED'}});profileCatalog=applyAiConsumerProfileChanges(profileCatalog,body.profile_id,body.changes,profileCatalog.revision+1);return route.fulfill({json:{...editState(),state:'SAVED'}});}
    if (body.action === 'AI_OPPORTUNITY_OVERVIEW') {
      if (sourceSaved && control.failSourceReadback) return route.fulfill({status: 503, json: {error: 'Fixture source readback unavailable'}});
      return route.fulfill({json: {program: source, roster, recent_runs: [], plans: [], profile_ready:true,profile_revision:profileCatalog.revision,standard_profiles:profileCatalog.profiles,day: {requests: 0, complete: 0, no_opportunity: 0, held: 0, pending: 0}}});
    }
    if (body.action === 'SAVE_AI_OPPORTUNITY_PROGRAM') {
      if (body.expected_version !== source.version) return route.fulfill({status: 409, json: {error: 'AI_SOURCE_CHANGED_RELOAD_REQUIRED'}});
      source = {...source, ...body.program, version: source.version + 1};
      roster = roster.map(a => ({...a, ...body.roster.find((r: {market: string; symbol: string}) => r.market === a.market && r.symbol === a.symbol)}));
      sourceSaved = true;return route.fulfill({json: {state: 'SAVED', program: source, roster,profile_ready:true,profile_revision:profileCatalog.revision,standard_profiles:profileCatalog.profiles}});
    }
    if (body.action === 'WEB_NEWS_OVERVIEW') return route.fulfill({json: {state: 'OK', policy: webSaved && control.mismatchedWebReadback ? {...web, daily_request_limit: 12} : web, day: control.malformedWebUsage ? {} : {requests: 1, cost_microusd: 20_000}, recent: []}});
    if (body.action === 'SAVE_WEB_NEWS_POLICY') {if (control.deniedWebSave) return route.fulfill({status: 403, json: {error: 'ADMIN_AUTHORIZATION_REQUIRED'}}); web = {...web, ...body, version: web.version + 1}; webSaved = true; return route.fulfill({json: {state: 'SAVED', policy: web}});}
    if (body.action === 'SIGNAL_MODE_READINESS') return route.fulfill({json: {state: 'OK', data: assessSignalModeReadiness({scanner: null, controls: null, channels: null, schedules: null, roles: null, destinations: null, guides: null, campaigns: null, feeds: null}, () => undefined)}});
    if (body.action === 'EVIDENCE_OPTIONS') return route.fulfill({json: {sources: []}});
    return route.fulfill({json: {state: 'OK', data: {}, unavailable: []}});
  });
  return {actions, control, policy: (audience: string) => structuredClone(policies.find(p => p.audience === audience))};
}
