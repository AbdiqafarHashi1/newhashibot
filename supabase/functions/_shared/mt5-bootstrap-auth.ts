import {mt5Digest} from './mt5-credential-encryption.ts';
export interface Mt5BootstrapScope {
 account_id:string;owner_id:string;bridge_id:string;worker_id:string;credential_ref:string;
 execution_account_id:string|null;environment:'demo'|'live';purpose:'EXECUTION'|'SCANNER_FEED';feed_identity:string|null;
 active_instance_id:string|null;revision:number;
}
export type Mt5BridgeAuthorization={kind:'LEGACY'}|{kind:'SCOPED';scope:Mt5BootstrapScope;tokenHash:string};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const executionActions=new Set(['register_bridge','assign_account','discover_accounts','retrieve_credential','heartbeat','poll_commands','ack_command','sync_state','sync_symbols','pair_customer_account','gold_turbo_lease']);
const feedActions=new Set(['register_bridge','assign_account','discover_accounts','retrieve_credential','heartbeat','sync_symbols','publish_market_data']);
export async function authorizeMt5Bridge(req:Request,db:any,legacyToken:string):Promise<Mt5BridgeAuthorization|null>{
 const supplied=req.headers.get('X-MT5-Bridge-Token')??'';
 if(legacyToken.length>=32&&supplied.length===legacyToken.length){
  const [expected,actual]=await Promise.all([mt5Digest(legacyToken),mt5Digest(supplied)]);let different=0;
  for(let i=0;i<expected.length;i++)different|=expected.charCodeAt(i)^actual.charCodeAt(i);
  if(different===0)return {kind:'LEGACY'};
 }
 if(!/^hbmt5_[a-f0-9]{64}$/.test(supplied))return null;
 const tokenHash=await mt5Digest(supplied);
 const {data,error}=await db.rpc('resolve_mt5_bootstrap_token',{p_token_hash:tokenHash});
 if(error||!data||!uuid.test(data.account_id??'')||!uuid.test(data.owner_id??'')||!uuid.test(data.credential_ref??'')
  ||!['demo','live'].includes(data.environment)||!['EXECUTION','SCANNER_FEED'].includes(data.purpose))return null;
 return {kind:'SCOPED',scope:data,tokenHash};
}
/** Reject scope changes before any worker RPC, read or mutation. Native proof is
 * still checked by the existing pairing/snapshot authority after this gate. */
export function assertMt5BootstrapRequest(authorization:Mt5BridgeAuthorization,action:string,body:Record<string,any>){
 if(authorization.kind==='LEGACY')return;
 const s=authorization.scope,allowed=s.purpose==='EXECUTION'?executionActions:feedActions;
 if(!allowed.has(action)||body.bridge_id!==s.bridge_id||body.worker_id!==s.worker_id||body.account_id!==s.account_id||body.owner_id!==s.owner_id
  ||!uuid.test(body.instance_id??'')||(action!=='register_bridge'&&body.instance_id!==s.active_instance_id))throw Error('BRIDGE_ACCOUNT_SCOPE_MISMATCH');
 if(body.account_ids!==undefined&&(!Array.isArray(body.account_ids)||body.account_ids.length!==1||body.account_ids[0]!==s.account_id))throw Error('BRIDGE_ACCOUNT_SCOPE_MISMATCH');
 if(['retrieve_credential','assign_account'].includes(action)&&body.credential_ref!==s.credential_ref)throw Error('BRIDGE_ACCOUNT_SCOPE_MISMATCH');
 if(action==='pair_customer_account'&&(body.execution_account_id!==s.execution_account_id||body.account_proof?.environment!==s.environment))throw Error('MT5_ENVIRONMENT_MISMATCH');
 if(action==='sync_state'&&body.snapshot?.environment!==s.environment)throw Error('MT5_ENVIRONMENT_MISMATCH');
 if(action==='publish_market_data'&&body.feed_identity!==s.feed_identity)throw Error('BRIDGE_ACCOUNT_SCOPE_MISMATCH');
}
