/** Versioned MT5 encryption. Existing environment-encrypted rows never change
 * keys implicitly; new rows can use a server-created Vault envelope key. */
type Database = {rpc(name:string,args:Record<string,unknown>):PromiseLike<{data:any;error:any}>};
type Environment = (key:string)=>string|undefined;
export type Mt5CredentialKey = {version:1|2;reference:string|null;key:CryptoKey};
const encoder=new TextEncoder(),decoder=new TextDecoder();
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const mt5RandomSecret=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
export const mt5Digest=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(value))),b=>b.toString(16).padStart(2,'0')).join('');
async function keyFrom(material:string,version:1|2,reference:string|null):Promise<Mt5CredentialKey>{
 const bytes=encoder.encode(material);if(bytes.length<32||bytes.length>1024)throw Error('MT5_ENCRYPTION_KEY_UNAVAILABLE');
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return {version,reference,key:await crypto.subtle.importKey('raw',digest,{name:'AES-GCM'},false,['encrypt','decrypt'])};
}
export async function newMt5CredentialKey(db:Database,env:Environment):Promise<Mt5CredentialKey>{
 const configured=env('MT5_CREDENTIAL_ENCRYPTION_KEY')??env('MT5_ENCRYPTION_KEY');
 if(configured)return keyFrom(configured,1,null);
 const {data,error}=await db.rpc('ensure_mt5_credential_key',{p_candidate:mt5RandomSecret()});
 if(error||data?.version!==2||typeof data.material!=='string'||!uuid.test(data.reference??''))throw Error('MT5_ENCRYPTION_KEY_UNAVAILABLE');
 return keyFrom(data.material,2,data.reference);
}
export async function existingMt5CredentialKey(db:Database,env:Environment,row:{credential_key_version?:unknown;credential_key_ref?:unknown}):Promise<Mt5CredentialKey>{
 const version=row.credential_key_version??1;
 if(version===1&&row.credential_key_ref==null)return keyFrom(env('MT5_CREDENTIAL_ENCRYPTION_KEY')??env('MT5_ENCRYPTION_KEY')??'',1,null);
 if(version!==2||typeof row.credential_key_ref!=='string'||!uuid.test(row.credential_key_ref))throw Error('MT5_CREDENTIAL_KEY_REFERENCE_INVALID');
 const {data,error}=await db.rpc('read_mt5_credential_key',{p_reference:row.credential_key_ref});
 if(error||typeof data!=='string')throw Error('MT5_ENCRYPTION_KEY_UNAVAILABLE');
 return keyFrom(data,2,row.credential_key_ref);
}
export async function encryptMt5Credential(value:string,material:Mt5CredentialKey){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},material.key,encoder.encode(value)));
 const result=new Uint8Array(iv.length+ciphertext.length);result.set(iv);result.set(ciphertext,iv.length);
 return `\\x${Array.from(result,b=>b.toString(16).padStart(2,'0')).join('')}`;
}
export async function decryptMt5Credential(value:string,material:Mt5CredentialKey){
 const hex=typeof value==='string'&&value.startsWith('\\x')?value.slice(2):value;
 if(typeof hex!=='string'||hex.length<58||hex.length%2||!/^[a-f0-9]+$/i.test(hex))throw Error('MT5_CREDENTIAL_CIPHERTEXT_INVALID');
 const packed=Uint8Array.from(hex.match(/../g)??[],byte=>Number.parseInt(byte,16));
 return decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:packed.slice(0,12)},material.key,packed.slice(12)));
}
