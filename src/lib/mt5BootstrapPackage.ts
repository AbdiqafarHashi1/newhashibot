/** Pure package contract. The fresh token stays in this download call's memory
 * and its owner-selected file; callers must not put it in React or app storage. */
export interface MT5BootstrapStatus {
 account_id:string;owner_id:string;execution_account_id:string|null;bridge_id:string|null;
 revision:number;environment:'demo'|'live';purpose:'EXECUTION'|'SCANNER_FEED';can_provision:boolean;reason:string|null;
}
export interface MT5BootstrapDownload {
 schema_version:'mt5-owner-bootstrap/v1';account_id:string;owner_id:string;execution_account_id:string|null;
 credential_ref:string;bridge_id:string;worker_id:string;revision:number;environment:'demo'|'live';
 purpose:'EXECUTION'|'SCANNER_FEED';feed_identity:string|null;pairing_expires_at:string|null;
 execution_enabled:false;issued_at:string;supabase_url:string;bridge_token:string;pairing_code:string|null;
}
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const MT5_BOOTSTRAP_REQUIRED_FILES=[
 'mt5-agent/main.py','mt5-agent/config.py','mt5-agent/.env.example','mt5-agent/install.ps1','mt5-agent/install.cmd',
 'mt5-agent/windows_agent.ps1','mt5-agent/requirements.txt','mt5-agent/run.ps1','mt5-agent/start.cmd',
 'mt5-agent/calendar_setup.py','mt5-agent/economic_calendar.py','mt5-agent/mql5/HashiCalendar.mq5',
];
export function mt5BootstrapFiles(b:MT5BootstrapDownload):Record<string,string>{
 if(b.schema_version!=='mt5-owner-bootstrap/v1'||!uuid.test(b.account_id)||!uuid.test(b.owner_id)||!uuid.test(b.credential_ref)
  ||!/^hbmt5_[a-f0-9]{64}$/.test(b.bridge_token)||!/^hbmt5-[a-f0-9-]{36}$/.test(b.bridge_id)||!/^worker-[a-f0-9-]{36}$/.test(b.worker_id)
  ||!Number.isInteger(b.revision)||b.revision<1||!['demo','live'].includes(b.environment)||b.execution_enabled!==false
  ||!Number.isFinite(Date.parse(b.issued_at)))throw Error('MT5_BOOTSTRAP_RESPONSE_INVALID');
 const url=new URL(b.supabase_url);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('MT5_BOOTSTRAP_RESPONSE_INVALID');
 const feed=b.purpose==='SCANNER_FEED';
 if(feed){if(b.execution_account_id!==null||b.pairing_code!==null||b.pairing_expires_at!==null||!/^[-a-zA-Z0-9_.]{3,80}$/.test(b.feed_identity??''))throw Error('MT5_BOOTSTRAP_RESPONSE_INVALID');}
 else if(b.purpose!=='EXECUTION'||!uuid.test(b.execution_account_id??'')||!/^\d{10}$/.test(b.pairing_code??'')||!Number.isFinite(Date.parse(b.pairing_expires_at??''))||b.feed_identity!==null)throw Error('MT5_BOOTSTRAP_RESPONSE_INVALID');
 const values:Record<string,string>={
  SUPABASE_URL:url.origin,MT5_BOOTSTRAP_VERSION:'1',MT5_BRIDGE_TOKEN:b.bridge_token,
  BRIDGE_ID:b.bridge_id,MT5_WORKER_ID:b.worker_id,MT5_ACCOUNT_ID:b.account_id,MT5_OWNER_ID:b.owner_id,MT5_CREDENTIAL_REF:b.credential_ref,
  HASHIBOT_EXECUTION_ACCOUNT_ID:b.execution_account_id??'',HASHIBOT_PAIRING_CODE:b.pairing_code??'',HASHIBOT_PAIRING_EXPIRES_AT:b.pairing_expires_at??'',
  MT5_EXPECTED_ENVIRONMENT:b.environment,MT5_DATA_ONLY:String(feed),MT5_MARKET_DATA_FEED_ID:b.feed_identity??'',
  MT5_TERMINAL_PATH:'',MT5_TERMINAL_DATA_PATH:'',MT5_NEWS_CONTEXT_PATH:'AUTO',MT5_PORTABLE:'false',MT5_ALLOW_LIVE_EXECUTION:'false',ALLOW_OFFLINE_TEST_MODE:'false',HASHIBOT_GOLD_TURBO_ENABLED:'false',
 };
 const env='# Private account-scoped HashiBot configuration. Keep this file on your terminal host.\n'+Object.entries(values).map(([key,value])=>`${key}=${JSON.stringify(value)}`).join('\n')+'\n';
 const metadata={schema_version:b.schema_version,account_id:b.account_id,owner_id:b.owner_id,execution_account_id:b.execution_account_id,
  bridge_id:b.bridge_id,worker_id:b.worker_id,revision:b.revision,environment:b.environment,purpose:b.purpose,
  feed_identity:b.feed_identity,pairing_expires_at:b.pairing_expires_at,issued_at:b.issued_at,entries_paused:true,
  next_step:feed?'Extract the full ZIP on your Windows terminal host. Double-click install.cmd once and select terminal64.exe, then double-click start.cmd to connect the data feed. No calendar chart is required for this feed.':'Extract the full ZIP on your Windows terminal host. Double-click install.cmd once and select terminal64.exe. It prepares HashiCalendar; attach the named exporter from MT5 Navigator to one new empty chart and keep it open, then double-click start.cmd to connect. No calendar path editing is needed.'};
 return {'mt5-agent/.env':env,'mt5-agent/bootstrap.json':JSON.stringify(metadata,null,2)+'\n'};
}

export async function createMt5BootstrapArchive(bootstrap:MT5BootstrapDownload,source:Record<string,string>):Promise<Uint8Array>{
 for(const required of MT5_BOOTSTRAP_REQUIRED_FILES)if(!source[required])throw Error('MT5_AGENT_PACKAGE_INCOMPLETE');
 const {default:JSZip}=await import('jszip'),zip=new JSZip();
 for(const [path,content] of Object.entries(source)){
  if(!path.startsWith('mt5-agent/')||path.includes('..')||path==='mt5-agent/.env'||path==='mt5-agent/bootstrap.json')throw Error('MT5_AGENT_PACKAGE_PATH_INVALID');
  zip.file(path,content);
 }
 for(const [path,content] of Object.entries(mt5BootstrapFiles(bootstrap)))zip.file(path,content);
 return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
}
