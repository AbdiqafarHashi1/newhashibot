/** New grants can honor the selected product profile. Existing bounded grants retain their original cap. */
export const PROFILE_AWARE_LIVE_CONSENT='profile-aware-live/v2';
export const LIVE_MODE_RISK_CEILINGS=Object.freeze({PERSONAL:5,PROP_EVALUATION:2,PROP_FUNDED:1,PROP_INSTANT:.35});
export function livePermissionRiskCeiling(mode:string,consentVersion?:string):number{
 if(consentVersion!==PROFILE_AWARE_LIVE_CONSENT)return .25;
 return LIVE_MODE_RISK_CEILINGS[mode.toUpperCase() as keyof typeof LIVE_MODE_RISK_CEILINGS]??0;
}
