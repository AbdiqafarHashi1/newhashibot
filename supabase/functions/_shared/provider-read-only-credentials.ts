import {ownershipFromRow,type EdgeExecutionOwnership,type ExecutionProvider,type OperatorCredentialResolution} from './execution-ownership.ts';

export type ReadOnlyAccountPins={customerId?:string;accountId?:string;environment?:string;executionInstanceId?:string;credentialRef?:string;executionScopeKey?:string};
const pin=(value:unknown)=>typeof value==='string'&&value.length>0&&value===value.trim();

/** Only observational proof actions may use this boundary. No selectable,
 * operational or system credential fallback and no live execution permission. */
export async function resolveReadOnlyProviderCredential(
 store:{rpc(name:string,args:Record<string,unknown>):PromiseLike<{data?:unknown;error?:unknown}>},
 provider:ExecutionProvider,environment:EdgeExecutionOwnership['environment'],selection?:ReadOnlyAccountPins,
):Promise<OperatorCredentialResolution>{
 if(!selection||![selection.customerId,selection.accountId,selection.environment,selection.executionInstanceId,selection.credentialRef,selection.executionScopeKey].every(pin))throw Error('READ_ONLY_ACCOUNT_PINS_REQUIRED');
 if(selection.environment!==environment)throw Error('READ_ONLY_ACCOUNT_ENVIRONMENT_MISMATCH');
 const ownership=ownershipFromRow({customer_id:selection.customerId,provider,account_id:selection.accountId,
  environment,execution_instance_id:selection.executionInstanceId,credential_ref:selection.credentialRef,execution_scope_key:selection.executionScopeKey},provider);
 const {data,error}=await store.rpc('inspect_execution_account_credentials',{
  p_customer_id:ownership.customer_id,p_provider:provider,p_account_id:ownership.account_id,p_environment:environment,
  p_execution_instance_id:ownership.execution_instance_id,p_credential_ref:ownership.credential_ref,p_execution_scope_key:ownership.execution_scope_key,
 });
 if(error||!Array.isArray(data)||data.length!==1)throw Error('READ_ONLY_ACCOUNT_CREDENTIAL_UNAVAILABLE');
 const row=data[0] as Record<string,unknown>;
 if(typeof row?.api_key!=='string'||!row.api_key.trim()||typeof row.api_secret!=='string'||!row.api_secret.trim())throw Error('READ_ONLY_ACCOUNT_CREDENTIAL_UNAVAILABLE');
 return {credential:{apiKey:row.api_key,apiSecret:row.api_secret,ownership},source:'explicit_account',
  secretNames:{apiKey:'connected_execution_accounts.api_key',apiSecret:'connected_execution_accounts.api_secret'},
  attempts:{explicit_account:true,operational_account:false,system_secret:false}};
}
