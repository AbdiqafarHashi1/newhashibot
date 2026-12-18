const messages:Record<string,string>={
 ADMIN_REQUIRED:'Administrator access is required.',AUTHENTICATION_REQUIRED:'Please sign in again.',
 ACCOUNT_PAUSED_BASELINE_REQUIRED:'Pause new entries for this account before reading or confirming its baseline.',
 ACCOUNT_BASELINE_SCOPE_REQUIRED:'The provider connection no longer matches this account setup. Reload the account before continuing.',
 PROVIDER_BASELINE_MONITORING_REQUIRED:'Verify this provider connection and enable its account monitor before reading the baseline.',
 CURRENT_PROVIDER_BASELINE_REFRESH_UNAVAILABLE:'The account monitor cannot refresh this baseline yet. Its refresh service needs to be available before you continue.',
 CURRENT_PROVIDER_BASELINE_REFRESH_FAILED:'The provider balance could not be refreshed. Check the connection status and try again; no baseline was saved.',
 CURRENT_PROVIDER_BASELINE_REFRESH_BUSY:'This account is already being refreshed. Try reading the baseline again shortly.',
 CURRENT_FLAT_NATIVE_BASELINE_REQUIRED:'A fresh provider reading with no open positions or orders is required. Check the account and read the baseline again.',
 AI_ACCOUNT_QUALITY_PROFILE_INVALID:'Choose a supported entry quality filter.',
 AI_ACCOUNT_QUALITY_PROFILE_SCOPE_REQUIRED:'The A+ entry filter is available only for a Personal Bybit demo account.',
 AI_ACCOUNT_RISK_PROFILE_INVALID:'Choose a supported account capital profile.',
 AI_ACCOUNT_RISK_PROFILE_SCOPE_REQUIRED:'Aggressive demo compounding needs a confirmed Personal Bybit demo baseline and capital approval.',
 AI_ACCOUNT_RISK_PROFILE_LIMITS_REQUIRED:'The recorded demo profile limits do not match. Review the capital allocation and confirm a fresh baseline.',
 AI_ACCOUNT_RISK_PROFILE_CONTEXT_REQUIRED:'The account observation no longer matches the approved demo profile. Reload the account and read its baseline again.',
 AI_ACCOUNT_RISK_PROFILE_CONFIGURATION_REQUIRED:'The recorded account limits do not match its demo profile. Review the profile and confirm a fresh baseline.',
 AI_ACCOUNT_RISK_PROFILE_RESTORE_REQUIRED:'The previous approved account profile must be available before returning to Standard. Reload the account and review its saved setup.',
 AI_DEMO_RISK_PROFILE_ASSIGNMENT_REQUIRED:'An approved Personal Bybit demo policy assignment is required before confirming this profile.',
 AI_CAPITAL_BASELINE_SETUP_REQUIRED:'Save capital allocations and capital profile changes through baseline confirmation.',
 AI_DEMO_CAPITAL_CEILING_REQUIRED:'Enter a positive capital allocation and a maximum trading capital at least as large, up to 1,000,000,000.',
 VALID_EMAIL_REQUIRED:'Enter a valid email address.',VALID_TELEGRAM_HANDLE_REQUIRED:'Enter a Telegram username with 5–32 letters, numbers or underscores.',INTERNATIONAL_PHONE_REQUIRED:'Enter the phone number with its country code, for example +254711123456.',
 CONTACT_ALREADY_RECORDED:'That contact is already in the pipeline. Open the existing prospect.',PROSPECT_CHANGED_RELOAD:'This prospect changed in another window. Refresh it before saving.',
 OPT_OUT_CANNOT_BE_OVERRIDDEN:'This contact opted out. Its contact details and suppression must be preserved.',CONTACT_SUPPRESSED:'This contact opted out. Further contact is suppressed.',CONTACT_PERMISSION_REQUIRED:'Save confirmed contact permission before preparing outreach.',ACTIVITY_NOTE_REQUIRED:'Add an activity note first.',
 SAVE_SETTINGS_BEFORE_VERIFICATION:'Save the provider settings before verifying them.',SETTINGS_CHANGED_RELOAD:'Provider settings changed. Refresh and verify the current revision.',
 WHOP_FIELDS_REQUIRED:'Add the Whop API key, company ID, webhook signing secret and a plan ID.',DARAJA_FIELDS_REQUIRED:'Complete the Daraja credentials, business shortcode, receiving Till or PayBill and callback URL.',
 USE_THIS_PROJECT_MPESA_CALLBACK:'Use the callback URL shown for this HashiBot project.',WHOP_PLAN_PRICE_OR_ACCOUNT_MISMATCH:'The Whop plan does not match the configured company, price, currency or monthly billing terms.',WHOP_PROVIDER_REQUEST_FAILED:'Whop did not confirm the request. Check the provider credentials and plan.',MPESA_AUTH_FAILED:'Daraja authentication failed. Check the credentials and sandbox or production environment.',
 APPROVED_MPESA_PRICES_REQUIRED:'M-Pesa needs approved 7-day and 30-day VIP prices in whole Kenyan shillings.',ACTIVE_PRICES_REQUIRED:'No active price is available for this provider.',MATCHING_PROVIDER_PLANS_REQUIRED:'Add a provider plan that matches an active HashiBot price.',
 SETTINGS_SAVE_FAILED:'The settings were not saved. Check that the commerce migrations and Vault are available.',SETTINGS_UNAVAILABLE:'Provider settings could not be loaded. Check the backend connection and migrations.',COMMERCE_CONFIGURATION_UNAVAILABLE:'Commerce configuration is unavailable. Restore the backend and apply the release migrations.',
 RECOVERY_CLOCK_NOT_CONFIGURED:'Automatic payment recovery could not be scheduled. Check pg_cron, pg_net and the existing scanner cron token before enabling checkout.',
 RECOVERY_WORKER_NOT_CONFIGURED:'The backend recovery service is not configured.',RECOVERY_REQUEST_NOT_CONFIRMED:'The recovery worker did not confirm completion. Inspect payment events before retrying.',RECOVERY_STATUS_UNAVAILABLE:'Payment event status could not be loaded.',
};
/** Only known server reason codes become UI messages; database/provider details are never echoed. */
export async function adminRequestError(data:unknown,error:unknown){
 let body:Record<string,unknown>|null=data&&typeof data==='object'?data as Record<string,unknown>:null;const context=error&&typeof error==='object'&&'context' in error?error.context:undefined;
 if(!body&&context instanceof Response){try{body=await context.clone().json()}catch{/* The transport may return a non-JSON error page. */}}
 const code=body?.error??body?.reason;if(typeof code==='string'&&messages[code])return messages[code];
 if(context instanceof Response&&context.status===401)return 'Please sign in again.';
 if(context instanceof Response&&context.status===403)return 'Administrator access is required.';
 return 'The request could not be confirmed. Check the backend connection, refresh the page and retry.';
}
