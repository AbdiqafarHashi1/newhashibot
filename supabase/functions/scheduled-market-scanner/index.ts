import {refreshScanningAccounts} from '../_shared/scanner-provider-refresh.ts';
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { authorizeInternalOrAdmin } from "../_shared/internal-auth.ts";
import { internalHeaders } from "../_shared/operator-invocation.ts";
import { wakePropScheduler } from "../_shared/prop-scheduler-wakeup.ts";
import {loadSignalRuntimeSettings} from "../_shared/signal-runtime-settings.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, x-scanner-cron-secret, x-hashibot-cron-token, x-hashibot-internal-secret, x-hashibot-correlation-id, x-hashibot-action-id, Idempotency-Key",
};


function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function parseBody(res: Response): Promise<Record<string, unknown> | string> {
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return text;
  }
}

function numberMetric(body: Record<string, unknown> | null, key: string, fallback = 0): number {
  const value = body?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function appendWarning(warnings: string[], warning: string | undefined) {
  if (warning) warnings.push(warning);
}

function compactError(prefix: string, detail: unknown) {
  const text = typeof detail === "string" ? detail : JSON.stringify(detail ?? "unknown");
  return `${prefix}: ${text}`.slice(0, 1800);
}

async function createScheduledRun(supabase: SupabaseClient, source: string) {
  const { data, error } = await supabase.from("scanner_runs").insert({
    status: "running",
    run_type: "scheduled",
    source: source,
    triggered_by: "pg_cron",
    is_automatic: true,
    started_at: new Date().toISOString(),
    error_message: `scheduled-market-scanner accepted cron call (source=${source})`,
  }).select("id").single();
  if (error) throw new Error(`Unable to create scheduled scanner_runs proof row: ${error.message}`);
  return data?.id as string;
}

async function finishScheduledRun(
  supabase: SupabaseClient,
  runId: string | null,
  fields: Record<string, unknown>,
  warnings: string[],
) {
  if (!runId) return;
  const { error } = await supabase.from("scanner_runs").update({
    finished_at: new Date().toISOString(),
    ...fields,
  }).eq("id", runId);
  if (error) warnings.push(`scanner_runs diagnostic update failed: ${error.message}`);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  const warnings: string[] = [];
  const errors: string[] = [];
  let marketScannerCalled = false;
  let marketScannerSuccess = false;
  let marketScannerStatus: number | null = null;
  let proxiedJson: Record<string, unknown> | null = null;
  let runId: string | null = null;
  let supabaseForCatch: SupabaseClient | null = null;

  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const source = typeof body.source === "string" && body.source ? body.source : "pg_cron";
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceRole) {
      errors.push("Scheduled scanner is not configured: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing");
      return jsonResponse({ success: false, wrapper: "scheduled-market-scanner", run_type: "scheduled", market_scanner_called: false, outcome_called: false, warnings, errors }, 500);
    }

    const supabase = createClient(supabaseUrl, serviceRole);
    const auth = await authorizeInternalOrAdmin(req, supabase);
    if (!auth.ok) {
      errors.push(auth.error);
      return jsonResponse({ success: false, wrapper: "scheduled-market-scanner", run_type: "scheduled", market_scanner_called: false, outcome_called: false, warnings, errors }, auth.status);
    }
    supabaseForCatch = supabase;

    const { data: cfg, error: cfgError } = await supabase.from("scanner_config").select("*").eq("id", 1).maybeSingle();
    appendWarning(warnings, cfgError?.message ? `scanner_config read warning: ${cfgError.message}` : undefined);

    if (cfgError || cfg?.is_enabled !== true) {
      const reason = "scanner_disabled";
      warnings.push(reason);
      await finishScheduledRun(supabase, runId, { status: "failed", error_message: reason }, warnings);
      return jsonResponse({ success: false, wrapper: "scheduled-market-scanner", run_type: "scheduled", run_id: runId, skipped: true, reason, market_scanner_called: false, outcome_called: false, warnings, errors });
    }
    if (cfg?.schedule_enabled !== true) {
      const reason = "schedule_disabled";
      await supabase.from("scanner_config").update({ heartbeat_status: "inactive", heartbeat_updated_at: new Date().toISOString() }).eq("id", 1);
      warnings.push(reason);
      await finishScheduledRun(supabase, runId, { status: "failed", error_message: reason }, warnings);
      return jsonResponse({ success: false, wrapper: "scheduled-market-scanner", run_type: "scheduled", run_id: runId, skipped: true, reason, heartbeat_status: "inactive", market_scanner_called: false, outcome_called: false, warnings, errors });
    }

    const runtime = await loadSignalRuntimeSettings(supabase);
    if (runtime.lane === 'OFF') return jsonResponse({success:true,skipped:true,reason:'SIGNAL_RUNTIME_PAUSED',market_scanner_called:false,outcome_called:false});
    runId = await createScheduledRun(supabase, source);
    const isCronWake = ["scanner_cron_secret", "hashibot_cron_token_env", "cron_pg_token_header", "service_role"].includes(auth.method);
    // Begin provider I/O before scanning. A refresh is never an entry
    // authorization and cannot interrupt or delay subscriber publication.
    if (isCronWake && runtime.lane === 'PUBLISH') {
      const edge = (globalThis as typeof globalThis & { EdgeRuntime?: {waitUntil(task:Promise<unknown>):void} }).EdgeRuntime;
      edge?.waitUntil(refreshScanningAccounts(supabase).catch(()=>console.warn('SCAN_PROVIDER_REFRESH_DEFERRED')));
    }
    const propWake = isCronWake && runtime.source_mode !== 'AI_ONLY' ? wakePropScheduler(Deno.env.get("BYBIT_PROP_WAKE_URL"), Deno.env.get("BYBIT_PROP_WAKE_SECRET")) : undefined;
    if (propWake) {
      const isolatedTask = propWake.catch(() => console.warn("Isolated Bybit Prop wake-up unavailable"));
      const runtime = (globalThis as typeof globalThis & { EdgeRuntime?: {waitUntil(task:Promise<unknown>):void} }).EdgeRuntime;
      runtime?.waitUntil(isolatedTask);
    }

    const scannerUrl = `${supabaseUrl}/functions/v1/market-scanner`;
    marketScannerCalled = true;
    let requestedMode = typeof body.market_mode === "string" && body.market_mode ? body.market_mode : "combined";
    // The downstream runtime intersects this hint with the saved market ceiling.
    // Do not widen an explicit crypto request to combined scanning.
    const proxy = await fetch(scannerUrl, {
      method: "POST",
      headers: internalHeaders(String(body.correlation_id ?? crypto.randomUUID()), String(body.action_id ?? runId ?? crypto.randomUUID())),
      body: JSON.stringify({ run_type: "scheduled", source, market_mode: requestedMode, scanner_run_id: runId, correlation_id: body.correlation_id, action_id: body.action_id }),
    });
    marketScannerStatus = proxy.status;
    const proxiedBody = await parseBody(proxy);
    proxiedJson = typeof proxiedBody === "string" ? null : proxiedBody;
    marketScannerSuccess = proxy.ok && proxiedJson?.success !== false;

    if (!marketScannerSuccess) {
      const errorMessage = compactError("market-scanner failed", proxiedJson?.error ?? proxiedJson?.reason ?? proxiedBody ?? `HTTP ${proxy.status}`);
      errors.push(errorMessage);
      await finishScheduledRun(supabase, runId, {
        status: "failed",
        symbols_scanned: numberMetric(proxiedJson, "symbols_scanned"),
        crypto_symbols_scanned: numberMetric(proxiedJson, "crypto_symbols_scanned"),
        forex_symbols_scanned: numberMetric(proxiedJson, "forex_symbols_scanned"),
        forex_skipped_rate_limit: proxiedJson?.forex_skipped_rate_limit === true,
        forex_provider_calls_attempted: numberMetric(proxiedJson, "forex_provider_calls_attempted"),
        signals_created: numberMetric(proxiedJson, "signals_created"),
        telegram_sent_count: numberMetric(proxiedJson, "telegram_sent"),
        error_message: errorMessage,
      }, warnings);
      return jsonResponse({
        success: false,
        wrapper: "scheduled-market-scanner",
        run_type: "scheduled",
        market_scanner_called: marketScannerCalled,
        market_scanner_success: false,
        market_scanner_status: marketScannerStatus,
        run_id: runId,
        symbols_scanned: numberMetric(proxiedJson, "symbols_scanned"),
        crypto_symbols_scanned: numberMetric(proxiedJson, "crypto_symbols_scanned"),
        forex_symbols_scanned: numberMetric(proxiedJson, "forex_symbols_scanned"),
        forex_skipped_rate_limit: proxiedJson?.forex_skipped_rate_limit === true,
        forex_provider_calls_attempted: numberMetric(proxiedJson, "forex_provider_calls_attempted"),
        signals_created: numberMetric(proxiedJson, "signals_created"),
        telegram_status: "not_required",
        telegram_sent: numberMetric(proxiedJson, "telegram_sent"),
        telegram_skipped: numberMetric(proxiedJson, "telegram_skipped"),
        telegram_failed: numberMetric(proxiedJson, "telegram_failed"),
        outcome_called: false,
        outcome_success: null,
        outcome_state: "independent_schedule",
        outcomes_checked: 0,
        outcomes_updated: 0,
        outcome_telegram_sent: 0,
        warnings,
        errors,
        proxied_body: proxiedJson ?? proxiedBody,
      }, 502);
    }

    // Outcome evaluation belongs to the independent outcome schedule. Calling it
    // here would duplicate that work and couple its health to discovery runs.
    const telegramSent = numberMetric(proxiedJson, "telegram_sent");
    const telegramSkipped = numberMetric(proxiedJson, "telegram_skipped");
    const telegramFailed = numberMetric(proxiedJson, "telegram_failed");
    const telegramStatus = telegramSent > 0 ? "sent" : telegramFailed > 0 ? "failed" : telegramSkipped > 0 ? "skipped" : "not_required";

    return jsonResponse({
      success: true,
      wrapper: "scheduled-market-scanner",
      run_type: "scheduled",
      run_id: runId,
      market_scanner_called: marketScannerCalled,
      market_scanner_success: marketScannerSuccess,
      market_scanner_status: marketScannerStatus,
      symbols_scanned: numberMetric(proxiedJson, "symbols_scanned"),
      crypto_symbols_scanned: numberMetric(proxiedJson, "crypto_symbols_scanned"),
      forex_symbols_scanned: numberMetric(proxiedJson, "forex_symbols_scanned"),
      forex_skipped_rate_limit: proxiedJson?.forex_skipped_rate_limit === true,
      forex_skip_reason: proxiedJson?.forex_skip_reason ?? "",
      forex_provider_calls_attempted: numberMetric(proxiedJson, "forex_provider_calls_attempted"),
      forex_next_allowed_scan_at: proxiedJson?.forex_next_allowed_scan_at ?? null,
      signals_created: numberMetric(proxiedJson, "signals_created"),
      telegram_status: telegramStatus,
      telegram_sent: telegramSent,
      telegram_skipped: telegramSkipped,
      telegram_failed: telegramFailed,
      telegram_skip_reasons: proxiedJson?.telegram_skip_reasons ?? {},
      outcome_called: false,
      outcome_success: null,
      outcome_status: null,
      outcomes_checked: 0,
      outcomes_updated: 0,
      outcome_telegram_sent: 0,
      outcome_telegram_skipped: 0,
      outcome_telegram_failed: 0,
      outcome_state: "independent_schedule",
      outcome_warning: null,
      warnings,
      errors,
      proxied_body: proxiedJson,
      outcome_tracking: null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    errors.push(message);
    if (supabaseForCatch && runId) {
      await finishScheduledRun(supabaseForCatch, runId, { status: "failed", error_message: compactError("scheduled-market-scanner exception", message) }, warnings);
    }
    return jsonResponse({
      success: false,
      wrapper: "scheduled-market-scanner",
      run_type: "scheduled",
      run_id: runId,
      market_scanner_called: marketScannerCalled,
      market_scanner_success: marketScannerSuccess,
      market_scanner_status: marketScannerStatus,
      outcome_called: false,
      outcome_success: null,
      outcome_state: "independent_schedule",
      warnings,
      errors,
    }, 500);
  }
});
