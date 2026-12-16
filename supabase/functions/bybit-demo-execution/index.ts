import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { authorizeInternalOrAdmin } from "../_shared/internal-auth.ts";
import { withEdgeProviderCredential } from "../_shared/execution-ownership.ts";
import { classifyBybitFailure, clockDeltaMs, normalizedQuery, resolveBybitBaseUrl, resolveBybitEnvironment, safeFingerprint, signBybitV5Get } from "../_shared/bybit-v5-auth.ts";
import {collectBybitPages} from '../_shared/bybit-managed-protection.ts';
import {admitProviderPositions} from '../_shared/provider-snapshot-admission.ts';
import {bybitNativeProtectionProof} from '../_shared/bybit-native-protection-proof.ts';
import {providerReadFinancials} from '../_shared/provider-read-financials.ts';
import {resolveReadOnlyProviderCredential} from '../_shared/provider-read-only-credentials.ts';

type Json = Record<string, unknown>;
const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization, x-hashibot-internal-secret, x-hashibot-action-id, x-hashibot-correlation-id", "Content-Type": "application/json" };
const readEnv = (name: string) => Deno.env.get(name);
const PAIR_B_DIAGNOSTIC_ACTION = "diagnose_bybit_demo_pair_b";
const PAIR_B_DEMO_BASE_URL = "https://api-demo.bybit.com";
const PAIR_B_SECRET_NAMES = { apiKey: "BYBIT_API_KEY", apiSecret: "BYBIT_API_SECRET" } as const;

class BybitReadError extends Error {
  constructor(readonly receipt: Json) { super(String(receipt.blocker)); }
}

async function credentialMetadata(apiKey: string, apiSecret: string, source: string, secretNames: { apiKey: string; apiSecret: string }): Promise<Json> {
  const candidates = await Promise.all([
    ["BYBIT_DEMO_API_KEY", "BYBIT_DEMO_API_SECRET"], ["BYBIT_TESTNET_API_KEY", "BYBIT_TESTNET_API_SECRET"], ["BYBIT_API_KEY", "BYBIT_API_SECRET"],
  ].map(async ([keyName, secretName]) => {
    const key = readEnv(keyName) ?? ""; const secret = readEnv(secretName) ?? "";
    return { secret_name_pair: [keyName, secretName], api_key_present: Boolean(key), api_key_length: key.length, api_key_fingerprint: await safeFingerprint(key), secret_present: Boolean(secret), secret_length: secret.length, secret_fingerprint: await safeFingerprint(secret) };
  }));
  return { source, selected_secret_name_pair: [secretNames.apiKey, secretNames.apiSecret], api_key_present: Boolean(apiKey), api_key_length: apiKey.length, api_key_fingerprint: await safeFingerprint(apiKey), secret_present: Boolean(apiSecret), secret_length: apiSecret.length, secret_fingerprint: await safeFingerprint(apiSecret), system_secret_candidates: candidates };
}

async function serverClock(baseUrl: string): Promise<{ delta: number | null; status: number | null }> {
  const local = Date.now();
  try {
    const response = await fetch(`${baseUrl}/v5/market/time`, { signal: AbortSignal.timeout(5000) });
    const body = await response.json().catch(() => ({})) as Json;
    const result = (body.result ?? {}) as Json;
    const server = Number(result.timeSecond) * 1000 || Number(result.timeNano) / 1_000_000 || Number(body.time);
    return { delta: clockDeltaMs(server, local), status: response.status };
  } catch { return { delta: null, status: null }; }
}

async function signedGet<T>(input: { apiKey: string; apiSecret: string; baseUrl: string; environment: string; credential: Json; clock: { delta: number | null }; path: string; params: Record<string, string | number | boolean> }): Promise<T> {
  const timestamp = String(Date.now()); const recvWindow = "5000"; const query = normalizedQuery(input.params);
  const { signature } = await signBybitV5Get({ timestamp, apiKey: input.apiKey, apiSecret: input.apiSecret, recvWindow, query });
  const url = `${input.baseUrl}${input.path}?${query}`;
  const response = await fetch(url, { method: "GET", headers: { "X-BAPI-API-KEY": input.apiKey, "X-BAPI-TIMESTAMP": timestamp, "X-BAPI-RECV-WINDOW": recvWindow, "X-BAPI-SIGN": signature, "X-BAPI-SIGN-TYPE": "2" }, signal: AbortSignal.timeout(10000) });
  const body = await response.json().catch(() => ({})) as { retCode?: number; retMsg?: string; result?: T };
  if (!response.ok || body.retCode !== 0) {
    const classification = classifyBybitFailure(response.status, body.retCode, body.retMsg);
    throw new BybitReadError({ provider: "bybit", environment: input.environment, hostname: new URL(input.baseUrl).hostname, deployment_version: readEnv("DENO_DEPLOYMENT_ID") ?? readEnv("GIT_COMMIT_SHA") ?? "unknown", credential: input.credential, endpoint: input.path, http_status: response.status, retCode: body.retCode ?? null, retMsg: body.retMsg ?? response.statusText, clock_delta_ms: input.clock.delta, ...classification, request: { method: "GET", path: input.path, normalized_query: query, timestamp_ms: Number(timestamp), receive_window_ms: Number(recvWindow), signer_version: "bybit-v5-hmac-sha256-type-2" }, read_only: true, mutations_attempted: 0 });
  }
  return body.result as T;
}

/** One-time, secret-safe probe. This deliberately bypasses—not modifies—the normal resolver. */
async function diagnoseBybitDemoPairB(): Promise<Json> {
  const environment = "demo";
  const baseUrl = PAIR_B_DEMO_BASE_URL;
  const apiKey = readEnv(PAIR_B_SECRET_NAMES.apiKey) ?? "";
  const apiSecret = readEnv(PAIR_B_SECRET_NAMES.apiSecret) ?? "";
  const credential = {
    source: "one_time_pair_b_diagnostic",
    selected_secret_name_pair: [PAIR_B_SECRET_NAMES.apiKey, PAIR_B_SECRET_NAMES.apiSecret],
    api_key_fingerprint: await safeFingerprint(apiKey),
    secret_fingerprint: await safeFingerprint(apiSecret),
  };
  const receipt: Json = {
    success: false, target: "bybit-demo-execution", action: PAIR_B_DIAGNOSTIC_ACTION,
    provider: "bybit", environment, hostname: new URL(baseUrl).hostname,
    credential, endpoint: "/v5/account/wallet-balance", http_status: null,
    retCode: null, retMsg: null, blocker: null, read_only: true, mutations_attempted: 0,
  };
  if (!apiKey || !apiSecret) return { ...receipt, blocker: "BYBIT_PAIR_B_CREDENTIAL_MISSING", retMsg: "Pair B is not fully configured" };

  const timestamp = String(Date.now());
  const recvWindow = "5000";
  const query = normalizedQuery({ accountType: "UNIFIED" });
  const { signature } = await signBybitV5Get({ timestamp, apiKey, apiSecret, recvWindow, query });
  try {
    const response = await fetch(`${baseUrl}/v5/account/wallet-balance?${query}`, {
      method: "GET",
      headers: { "X-BAPI-API-KEY": apiKey, "X-BAPI-TIMESTAMP": timestamp, "X-BAPI-RECV-WINDOW": recvWindow, "X-BAPI-SIGN": signature, "X-BAPI-SIGN-TYPE": "2" },
      signal: AbortSignal.timeout(10000),
    });
    const body = await response.json().catch(() => ({})) as { retCode?: number; retMsg?: string };
    const authenticated = response.ok && body.retCode === 0;
    const classification = authenticated ? {} : classifyBybitFailure(response.status, body.retCode, body.retMsg);
    return { ...receipt, success: authenticated, http_status: response.status, retCode: body.retCode ?? null,
      retMsg: body.retMsg ?? response.statusText, blocker: authenticated ? null : classification.blocker };
  } catch (error) {
    return { ...receipt, blocker: "BYBIT_READ_FAILED", retMsg: error instanceof Error ? error.message : String(error) };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers });
  const supabase = createClient(readEnv("SUPABASE_URL") ?? "", readEnv("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  const auth = await authorizeInternalOrAdmin(req, supabase);
  if (!auth.ok) return new Response(JSON.stringify({ success: false, blocker: auth.error }), { status: auth.status, headers });
  const body = await req.json().catch(() => ({})) as Json;
  if (body.action === PAIR_B_DIAGNOSTIC_ACTION) return new Response(JSON.stringify(await diagnoseBybitDemoPairB()), { status: 200, headers });
  if (body.action !== "prove_bybit_trade_management") return new Response(JSON.stringify({ success: false, blocker: "read_only_action_required" }), { status: 400, headers });
  const environment = resolveBybitEnvironment(readEnv); const baseUrl = resolveBybitBaseUrl(environment, readEnv);
  try {
    const resolved = await resolveReadOnlyProviderCredential(supabase,"bybit",environment,{
      customerId:typeof body.customer_id==='string'?body.customer_id:undefined,accountId:typeof body.account_id==='string'?body.account_id:undefined,
      environment:typeof body.environment==='string'?body.environment:undefined,executionInstanceId:typeof body.execution_instance_id==='string'?body.execution_instance_id:undefined,
      credentialRef:typeof body.credential_ref==='string'?body.credential_ref:undefined,executionScopeKey:typeof body.execution_scope_key==='string'?body.execution_scope_key:undefined,
    });
    const clock=await serverClock(baseUrl);
    const credential = await credentialMetadata(resolved.credential.apiKey, resolved.credential.apiSecret, resolved.source, resolved.secretNames);
    const result = await withEdgeProviderCredential(resolved.credential, async () => {
      const request = <T>(path: string, params: Record<string, string | number | boolean>) => signedGet<T>({ ...resolved.credential, baseUrl, environment, credential, clock, path, params });
      // Authenticate with the smallest account read first, then continue the proof.
      const wallet = await request<Json>("/v5/account/wallet-balance", { accountType: "UNIFIED" });
      const walletObservedAt=new Date().toISOString();
      if(!wallet||!Array.isArray(wallet.list)||wallet.list.length!==1||!wallet.list[0]||!Array.isArray(wallet.list[0].coin))throw Error('BYBIT_WALLET_SNAPSHOT_MALFORMED');
      const positionsResult=await collectBybitPages(cursor=>request<Json>('/v5/position/list',{category:'linear',settleCoin:'USDT',limit:200,...(cursor?{cursor}:{})}));
      const orders=await collectBybitPages(cursor=>request<Json>('/v5/order/realtime',{category:'linear',settleCoin:'USDT',openOnly:0,limit:50,...(cursor?{cursor}:{})}));
      const positions=admitProviderPositions(positionsResult,'bybit').filter(row=>Number(row.size)>0);
      const protection=positions.map(position=>bybitNativeProtectionProof(position,orders));
      const ownership=resolved.credential.ownership;
      return { success: true, target: "bybit-demo-execution", provider: "bybit", environment, hostname: new URL(baseUrl).hostname, credential, clock_delta_ms: clock.delta, read_only: true, mutations_attempted: 0, wallet_reachable: Boolean(wallet), financials:providerReadFinancials('bybit',wallet,walletObservedAt), observed_at:new Date().toISOString(), positions_found: positions.length, open_orders_found: orders.length, protection, credential_resolution: { source: resolved.source, attempted: resolved.attempts }, account: {customer_id:ownership.customer_id,account_id:ownership.account_id,execution_instance_id:ownership.execution_instance_id,credential_ref:ownership.credential_ref,environment:ownership.environment,execution_scope_key:ownership.execution_scope_key} };
    });
    return new Response(JSON.stringify(result), { status: 200, headers });
  } catch (error) {
    const receipt = error instanceof BybitReadError ? error.receipt : { blocker: error instanceof Error ? error.message : String(error) };
    return new Response(JSON.stringify({ success: false, target: "bybit-demo-execution", provider: "bybit", environment, hostname: new URL(baseUrl).hostname, ...receipt, read_only: true, mutations_attempted: 0, credential_resolution: { attempted: { explicit_account: Boolean(body.account_id), operational_account: false, system_secret: false } } }), { status: 200, headers });
  }
});
