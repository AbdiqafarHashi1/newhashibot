import { supabase } from './supabase';
import type { AccountMode, AssetClass, Provider } from './phaseH';
import type {ExecutionSetupRequestInput,RequestedExecutionPreferences} from '../../supabase/functions/_shared/execution-setup-request';

export type OnboardingDraft = {
  propPhase?:'CHALLENGE'|'VERIFICATION'|'FUNDED'|'INSTANT'; environment?:'testnet'|'demo'|'live'; stage: number; packageCode: string; access: 'SIGNALS'|'AUTO'; asset: AssetClass;
  mode: AccountMode; provider: Provider; risk: number; strategies: string[]; ack: boolean;
};
export type AuthorityResult<T=Record<string,unknown>> = { state:string; data?:T; reason?:string; version?:number };
export type PreparedExecutionSetup = {execution_account_id:string;customer_id:string;requested_preferences:RequestedExecutionPreferences;account_mode:string;execution_enabled:false;policy_state:'ASSIGNED'|'PROGRAM_REVIEW_REQUIRED';reused:boolean;owner_demo_access?:{expires_at:string;payment_created:false}};

async function authority<T>(action:string, payload:Record<string,unknown>={}):Promise<AuthorityResult<T>> {
  const { data, error } = await supabase.functions.invoke('phase-h-authority', { body: { action, ...payload } });
  if (error) {
    let reason='REQUEST_NOT_CONFIRMED';try{const payload=await error.context?.json();if(typeof payload?.reason==='string'&&/^[A-Z0-9_]+$/.test(payload.reason))reason=payload.reason;}catch{/* Only safe authority codes are presented. */}
    throw new Error(reason);
  }
  return data as AuthorityResult<T>;
}
export const phaseHApi = {
  authorizeLive: (executionAccountId:string,demoAccountId:string,maximumEquity:number,maximumRiskPct:number,confirmation:string,certificationRunId?:string) => authority('authorize_live_account',{execution_account_id:executionAccountId,demo_account_id:demoAccountId,maximum_equity:maximumEquity,maximum_risk_pct:maximumRiskPct,confirmation,certification_run_id:certificationRunId}),
  refreshAccountData: (executionAccountId:string) => authority('refresh_account_data',{execution_account_id:executionAccountId}),
  revokeLive: (executionAccountId:string) => authority('revoke_live_permission',{execution_account_id:executionAccountId}),
  ownerDemoAccess: (executionAccountId:string) => authority('grant_owner_demo_access',{execution_account_id:executionAccountId}),
  control: (executionAccountId:string, control:string) => authority<{execution_account_id:string;runtime_control:string;protection_enabled:boolean}>('set_account_control',{execution_account_id:executionAccountId,control}),
  complete: () => authority('complete_onboarding'),
  load: () => authority<{session:OnboardingDraft|null}>('load_onboarding'),
  save: (draft:OnboardingDraft, idempotencyKey:string, version?:number) => authority('save_onboarding',{draft,idempotency_key:idempotencyKey,version}),
  recommendBrain: (provider:Provider, mode:AccountMode) => authority('recommend_brain',{provider,mode}),
  assignBrain: (executionAccountId:string, risk:number, strategies:string[], idempotencyKey:string) => authority('assign_brain',{execution_account_id:executionAccountId,risk,strategies,idempotency_key:idempotencyKey}),
  createAccountDraft: (input:Record<string,unknown>) => authority<{execution_account_id:string}>('create_account_draft',input),
  prepareExecutionSetup: (preferences:ExecutionSetupRequestInput,idempotencyKey:string,customerId?:string,requestId?:string) => authority<PreparedExecutionSetup>('prepare_execution_setup',{preferences,idempotency_key:idempotencyKey,...(customerId?{customer_id:customerId}:{}),...(requestId?{request_id:requestId}:{})}),
  executionSetup: (executionAccountId:string,customerId?:string) => authority<{execution_account_id:string;customer_id:string;requested_preferences:RequestedExecutionPreferences;connection_state:string;execution_enabled:boolean}>('execution_setup_status',{execution_account_id:executionAccountId,...(customerId?{customer_id:customerId}:{})}),
  acknowledge: (executionAccountId:string|undefined, version='2026.09') => authority('acknowledge_risk',{execution_account_id:executionAccountId,version}),
  detail: (executionAccountId:string) => authority('account_detail',{execution_account_id:executionAccountId}),
  policy: (executionAccountId:string) => authority<{family:string;version:string;risk:number;strategies:string[];assignmentId:string}>('account_policy',{execution_account_id:executionAccountId}),
  readiness: (executionAccountId:string) => authority('refresh_readiness',{execution_account_id:executionAccountId}),
  pairing: (executionAccountId:string,customerId?:string) => authority<{code:string;expires_at:string}>('create_pairing',{execution_account_id:executionAccountId,...(customerId?{customer_id:customerId}:{})}),
  pairingStatus: (executionAccountId:string,customerId?:string) => authority('pairing_status',{execution_account_id:executionAccountId,...(customerId?{customer_id:customerId}:{})}),
  revokePairing: (executionAccountId:string) => authority('revoke_pairing',{execution_account_id:executionAccountId}),
  submitCredentials: (provider:'BINANCE'|'BYBIT', executionAccountId:string, credentials:{apiKey:string;apiSecret:string;passphrase?:string}, idempotencyKey:string,allowDemoWriteProbe=false,customerId?:string) => authority('submit_credentials',{provider,execution_account_id:executionAccountId,credentials,idempotency_key:idempotencyKey,allow_demo_write_probe:allowDemoWriteProbe,...(customerId?{customer_id:customerId}:{})}),
  rotateCredentials: (executionAccountId:string) => authority('rotate_credentials',{execution_account_id:executionAccountId}),
  revokeCredentials: (executionAccountId:string) => authority('revoke_credentials',{execution_account_id:executionAccountId}),
  support: (input:Record<string,unknown>) => authority('create_support_request',input),
  additionalAccount: (preferences:ExecutionSetupRequestInput) => authority<{id:string;state:string;requested_preferences:RequestedExecutionPreferences;reused:boolean}>('request_additional_account',{preferences}),
};

export function reconcileDraft(local:OnboardingDraft, remote:OnboardingDraft|null) {
  if (!remote) return local;
  return remote.stage >= local.stage ? remote : {...local, ...remote, stage:local.stage};
}
