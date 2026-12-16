import {test} from 'node:test';import assert from 'node:assert/strict';
import {commerceEnvironment,commerceSettingsForSave,redactCommerceSettings} from '../../supabase/functions/_shared/commerce-provider-settings';
test('saved provider settings override legacy values, redact secret values, and cannot shadow unrelated service configuration',async()=>{
 const data={WHOP_API_KEY:'saved-secret',WHOP_COMPANY_ID:'biz_fixture',WHOP_ENVIRONMENT:'sandbox',SUPABASE_SERVICE_ROLE_KEY:'forbidden'};
 const get=await commerceEnvironment({rpc:async(_name:string,args:any)=>({data:args.p_provider==='WHOP'?data:null})},key=>key==='WHOP_API_KEY'?'legacy-secret':key==='SUPABASE_SERVICE_ROLE_KEY'?'real-service-secret':undefined);
 assert.equal(get('WHOP_API_KEY'),'saved-secret');assert.equal(get('SUPABASE_SERVICE_ROLE_KEY'),'real-service-secret');
 const safe=redactCommerceSettings('WHOP',data);assert.deepEqual(safe.WHOP_API_KEY,{present:true});assert.deepEqual(safe.WHOP_COMPANY_ID,{value:'biz_fixture'});assert.ok(!JSON.stringify(safe).includes('saved-secret'));assert.ok(!JSON.stringify(safe).includes('forbidden'));
 await assert.rejects(commerceEnvironment({rpc:async()=>({error:{message:'fixture'}})},()=>undefined),/CONFIGURATION_UNAVAILABLE/);
});
test('first Daraja settings save strips empty aliases and preserves legacy credentials under the allowed canonical names',()=>{
 const values=commerceSettingsForSave('MPESA',{DARAJA_CONSUMER_KEY:'new-key',MPESA_CONSUMER_KEY:'old-key',MPESA_CONSUMER_SECRET:'old-secret',MPESA_SHORTCODE:'123456',MPESA_PASSKEY:'',MPESA_ENVIRONMENT:'sandbox',SUPABASE_SERVICE_ROLE_KEY:'not-commerce'});
 assert.deepEqual(values,{DARAJA_CONSUMER_KEY:'new-key',DARAJA_CONSUMER_SECRET:'old-secret',DARAJA_SHORT_CODE:'123456',DARAJA_ENVIRONMENT:'sandbox'});
 assert.deepEqual(commerceSettingsForSave('PAYPAL',{PAYPAL_CLIENT_SECRET:'',PAYPAL_BUSINESS_APPROVED:'false'}),{PAYPAL_BUSINESS_APPROVED:'false'});
});
