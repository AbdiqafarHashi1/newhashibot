import {test,expect,type Page} from '@playwright/test';
import {authenticateAdministrator,fulfillAdministratorIdentity} from './support/authFixture';
import {SIGNAL_PILOT_JOBS} from '../../src/lib/signalSetupFlow';
import {assessSignalModeReadiness} from '../../supabase/functions/_shared/signal-mode-readiness';

type CredentialFixture={saveGate?:Promise<void>;saveError?:string;failReadback?:boolean;verificationError?:string};
async function fixture(page:Page,{missing=false,failReadback=false,credential,bybitSource=false,sourceMode='AI_ONLY'}:{missing?:boolean;failReadback?:boolean;credential?:CredentialFixture;bybitSource?:boolean;sourceMode?:'AI_ONLY'|'AI_PLUS_APPROVED'}={}){
 await authenticateAdministrator(page);
 const date=(days:number)=>new Date(Date.now()+days*86400000).toISOString(),actions:Record<string,any>[]=[];
 let credentialSaved=false;
 const snapshot:any={state:'OK',observed_at:date(0),unavailable:[],connections:['OPENAI','TELEGRAM'].map(service=>({service,source:'VAULT',state:missing?'PRESENT_UNVERIFIED':'AUTH_VERIFIED',revision:1,configured:!missing,verified_at:missing?null:date(0),identity:{},last_error:null,fields:{}})),
  runtime:{lane:'OFF',source_mode:sourceMode,markets:['crypto'],crypto_symbol_budget:5,revision:1,source:'SAVED',explicit_budget:true},
  scanner:{is_enabled:false,schedule_enabled:false,scan_crypto_enabled:false,scan_forex_enabled:false,signal_enable_forex:false,scan_interval_minutes:5,updated_at:date(0)},budget_confirmed:true,hourly_bounded:true,
  budget:{enabled:true,daily_cost_cap_microusd:500000,period_cost_cap_microusd:5000000,daily_token_cap:100000,period_token_cap:1000000,credit_period_start:date(-1),credit_period_end:date(10)},
  program:{bybit_first:bybitSource,source_use:{kind:'COMMERCIAL'},mode:'OFF',version:1,min_interval_seconds:3600,daily_generation_limit:24,max_symbols_per_pass:5,max_plans_per_run:1,max_output_tokens:2000,enabled_markets:['crypto'],valid_until:null},
  model:{provider:'openai',model:'routine-test',analysis_model:'analysis-test',enabled:false,paused_at:null,monthly_budget_units:40000000,languages:['en'],permitted_tasks:['MARKET_CONTEXT'],content_mix:{MARKET_CONTEXT:1},timeout_ms:25000},
  model_prices:['routine-test','analysis-test'].map(model=>({provider:'openai',model,enabled:true,valid_until:date(20),input_microusd_per_token:2,output_microusd_per_token:10,cached_input_microusd_per_token:.1,cache_write_microusd_per_token:5,reasoning_effort:'low',source_url:'https://developers.openai.com/api/docs/pricing'})),
  rooms:[{audience:'VIP_CRYPTO',chat_id:'-100123',enabled:false,bot_permission_verified_at:date(0)}],content:[{audience:'VIP_CRYPTO',enabled:false,content:{new_signals:true,conditional_setups:false,outcomes:true},tp1_image_daily_cap:2,version:1}],
  schedules:SIGNAL_PILOT_JOBS.map(job=>({name:job.name,active:false,actual_schedule:job.cadence})),minimum_jobs:SIGNAL_PILOT_JOBS.map(job=>job.name),optional_jobs:{},generation:[],runs:[],delivery:[],outcomes:[],feed:[]};
 await page.route('**/*.supabase.co/**',async route=>{
  if(await fulfillAdministratorIdentity(route))return;
  const path=new URL(route.request().url()).pathname;
  let body:any={};try{body=route.request().postDataJSON()??{};}catch{/* GET */}
  if(path.endsWith('/scanner_config')&&route.request().method()==='PATCH'){
   actions.push({action:'scanner',...body});Object.assign(snapshot.scanner,body);return route.fulfill({json:snapshot.scanner});
  }
  if(path.endsWith('/admin-scheduler-action')){
   actions.push(body);const job=snapshot.schedules.find((job:any)=>job.name===body.name);if(job)job.active=body.enabled;
   return route.fulfill({json:{success:true,jobs:snapshot.schedules}});
  }
  if(!path.endsWith('/phase-o-agents'))return route.fulfill({json:[]});
  actions.push(body);
  if(body.action==='SIGNAL_SETUP_OVERVIEW')return credentialSaved&&credential?.failReadback
   ?route.fulfill({status:503,json:{error:'SIGNAL_CONNECTIONS_UNAVAILABLE'}}):route.fulfill({json:snapshot});
  if(body.action==='TELEGRAM_OVERVIEW')return route.fulfill({json:{state:'OK',data:{channels:[],secrets:{},health:[],observedAt:date(0)}}});
  if(body.action==='SIGNAL_MODE_READINESS')return route.fulfill({json:{state:'OK',data:{...assessSignalModeReadiness({scanner:null,controls:null,channels:null,schedules:null,roles:null,destinations:null,guides:null,campaigns:null,feeds:null},()=>undefined),checks:[],scannerOnlyConfigurationReady:snapshot.scanner.is_enabled&&!failReadback,finalSwitch:{key:'scanner_config.is_enabled',enabled:snapshot.scanner.is_enabled}}}});
  if(body.action==='AI_OPPORTUNITY_OVERVIEW')return route.fulfill({json:{program:{...snapshot.program,frames:['5m','15m'],scalp_enabled:true,intraday_enabled:true,timeout_ms:25000,free_sample_every:5},profile_ready:true,roster:[{market:'crypto',symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true}]}});
  if(body.action==='SIGNAL_FOREX_OVERVIEW')return route.fulfill({json:{connection:{source:'UNCONFIGURED',revision:0,provider:'oanda',environment:null,feed_id:'',
   configured:false,state:'UNCONFIGURED',verified_at:null,last_error:null,available_symbols:[],missing_symbols:[],token_present:false,account_present:false},
   owner_feeds:[],owner_feeds_unavailable:false}});
  if(body.action==='SAVE_SIGNAL_CONNECTION'){
   await credential?.saveGate;
   if(credential?.saveError)return route.fulfill({status:400,json:{error:credential.saveError}});
   const connection=snapshot.connections.find((item:any)=>item.service===body.service);
   Object.assign(connection,{source:'VAULT',state:'PRESENT_UNVERIFIED',configured:true,revision:connection.revision+1,verified_at:null,identity:{},last_error:null});
   if(body.service==='OPENAI'){snapshot.budget.enabled=false;snapshot.budget_confirmed=false;}
   else snapshot.rooms.forEach((room:any)=>Object.assign(room,{enabled:false,bot_permission_verified_at:null}));
   credentialSaved=true;
   return route.fulfill({json:{state:'SAVED',service:body.service,revision:connection.revision,connection}});
  }
  if(body.action==='VERIFY_SIGNAL_CONNECTION'){
   const connection=snapshot.connections.find((item:any)=>item.service===body.service);
   Object.assign(connection,{state:credential?.verificationError?'CHECK_FAILED':'AUTH_VERIFIED',verified_at:credential?.verificationError?null:date(0),identity:credential?.verificationError?{}:body.service==='TELEGRAM'?{bot_username:'fixture_bot'}:{model:'analysis-test'},last_error:credential?.verificationError??null});
   return route.fulfill({json:connection});
  }
  if(body.action==='SAVE_CONFIG'){Object.assign(snapshot.model,body,{paused_at:null});return route.fulfill({json:{state:'SAVED'}});}
  if(body.action==='SAVE_TELEGRAM_CONTENT_POLICY'){Object.assign(snapshot.content[0],body);return route.fulfill({json:{state:'SAVED'}});}
  if(body.action==='SAVE_CHANNEL'){snapshot.rooms[0].enabled=true;return route.fulfill({json:{state:'SAVED_VERIFY_REQUIRED'}});}
  if(body.action==='SAVE_AI_OPPORTUNITY_PROGRAM'){Object.assign(snapshot.program,body.program);return route.fulfill({json:{state:'SAVED'}});}
  if(body.action==='SAVE_SIGNAL_RUNTIME_SETTINGS'){Object.assign(snapshot.runtime,body.settings);return route.fulfill({json:{state:'SAVED'}});}
  return route.fulfill({status:503,json:{error:'FIXTURE_UNAVAILABLE'}});
 });
 return actions;
}

test('owner setup opens paused, keeps secret fields blank and points to missing inputs',async({page})=>{
 const actions=await fixture(page,{missing:true});await page.goto('/admin/telegram?tab=setup');
 const setup=page.getByRole('region',{name:'Signal Mode setup',exact:true});
 await expect(setup.getByRole('heading',{name:'Next action'})).toBeVisible();
 await expect(setup.getByLabel('OpenAI API key',{exact:true})).toHaveValue('');
 await expect(setup.getByLabel('Telegram bot token',{exact:true})).toHaveValue('');
 await expect(setup.getByRole('button',{name:'Start Signal Mode',exact:true})).toBeDisabled();
 await expect(setup.getByLabel('Signal analysis model',{exact:true})).not.toBeVisible();
 await expect(setup.getByText('Add your OpenAI API key in the secure form below.',{exact:true}).first()).toBeVisible();
 expect(actions.filter(action=>action.action.startsWith('SAVE_')||action.action==='set_release_schedule')).toEqual([]);
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

for(const service of ['TELEGRAM','OPENAI'] as const)test(`${service} credential save and check show inline progress without activation`,async({page})=>{
 let finishSave!:()=>void;
 const saveGate=new Promise<void>(resolve=>{finishSave=resolve;});
 const actions=await fixture(page,{missing:true,credential:{saveGate}});
 const telegram=service==='TELEGRAM',secret=telegram?'123456789:synthetic_token_for_browser_test_only':'sk-synthetic_key_for_browser_test_only';
 await page.goto('/admin/telegram?tab=setup');
 const card=page.getByRole('article',{name:telegram?'Telegram bot':'OpenAI analysis',exact:true});
 const field=card.getByLabel(telegram?'Telegram bot token':'OpenAI API key',{exact:true});
 const check=card.getByRole('button',{name:telegram?'Check bot identity':'Check model access',exact:true});
 await field.fill(secret);
 await expect(field).toHaveAttribute('type','password');
 await expect(check).toBeDisabled();
 await expect(card.getByText(telegram?'Save this token securely before checking the bot identity.':'Save this key securely before checking model access.',{exact:true})).toBeVisible();
 try{
  await card.getByRole('button',{name:'Save credential securely',exact:true}).click();
  await expect(card.getByRole('status')).toHaveText(`Saving ${telegram?'Telegram':'OpenAI'} credential securely…`);
  await expect(card.getByRole('status')).toBeInViewport({ratio:.9});
  await expect(card.getByRole('button',{name:'Saving securely…',exact:true})).toBeDisabled();
  await expect(field).toBeDisabled();
  await expect(check).toBeDisabled();
  expect(actions.filter(action=>action.action==='SAVE_SIGNAL_CONNECTION')).toHaveLength(1);
 }finally{finishSave();}
 await expect(card.getByRole('status')).toContainText(`${telegram?'Telegram':'OpenAI'} credential saved securely.`);
 await expect(card.getByRole('status')).toBeInViewport({ratio:.9});
 await expect(card.getByRole('status')).toContainText(telegram?'Posting stays paused.':'Paid generation stays paused.');
 await expect(field).toHaveValue('');
 await expect(check).toBeEnabled();
 await check.click();
 await expect(card.getByRole('status')).toContainText(telegram?'Telegram bot identity verified':'OpenAI authenticated');
 await expect(page.locator('body')).not.toContainText(secret);
 const changes=actions.filter(action=>action.action.startsWith('SAVE_')||action.action==='set_release_schedule'||action.action==='scanner');
 expect(changes).toEqual([{action:'SAVE_SIGNAL_CONNECTION',service,expected_revision:1,values:{[telegram?'TELEGRAM_BOT_TOKEN':'OPENAI_API_KEY']:secret}}]);
 expect(actions.filter(action=>action.action==='VERIFY_SIGNAL_CONNECTION')).toEqual([{action:'VERIFY_SIGNAL_CONNECTION',service,expected_revision:2}]);
 await expect(page.getByRole('button',{name:'Start Signal Mode',exact:true})).toBeDisabled();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('Telegram save errors stay beside the masked input and a retry can verify the saved credential',async({page})=>{
 const credential:CredentialFixture={saveError:'SIGNAL_CONNECTION_FIELDS_INVALID'};
 const actions=await fixture(page,{missing:true,credential});
 const secret='123456789:synthetic_token_for_browser_test_only';
 await page.goto('/admin/telegram?tab=setup');
 const card=page.getByRole('article',{name:'Telegram bot',exact:true}),field=card.getByLabel('Telegram bot token',{exact:true});
 await field.fill(secret);
 await card.getByRole('button',{name:'Save credential securely',exact:true}).click();
 await expect(card.getByRole('alert')).toContainText('Enter the complete bot token from BotFather, including the numbers before the colon.');
 await expect(card.getByRole('alert')).toBeInViewport({ratio:.9});
 await expect(field).toHaveValue(secret);
 await expect(field).toHaveAttribute('type','password');
 await expect(card.getByRole('button',{name:'Save credential securely',exact:true})).toBeEnabled();
 await expect(card.getByRole('button',{name:'Check bot identity',exact:true})).toBeDisabled();
 credential.saveError=undefined;
 await card.getByRole('button',{name:'Save credential securely',exact:true}).click();
 await expect(card.getByRole('status')).toContainText('Telegram credential saved securely.');
 await expect(field).toHaveValue('');
 credential.verificationError=`Provider failed at https://api.telegram.org/bot${secret}/getMe`;
 await card.getByRole('button',{name:'Check bot identity',exact:true}).click();
 await expect(card.getByRole('alert')).toContainText('Telegram connection change was not confirmed.');
 await expect(card.getByRole('alert')).toBeInViewport({ratio:.9});
 await expect(page.locator('body')).not.toContainText(secret);
 credential.verificationError=undefined;
 await card.getByRole('button',{name:'Check bot identity',exact:true}).click();
 await expect(card.getByRole('status')).toContainText('Telegram bot identity verified');
 expect(actions.filter(action=>action.action.startsWith('SAVE_')).map(action=>action.action)).toEqual(['SAVE_SIGNAL_CONNECTION','SAVE_SIGNAL_CONNECTION']);
 expect(actions.some(action=>action.action==='set_release_schedule'||action.action==='scanner')).toBe(false);
});

test('accepted Telegram save with failed readback keeps a local recovery action and blocks stale controls',async({page})=>{
 const credential:CredentialFixture={failReadback:true};
 const actions=await fixture(page,{missing:true,credential});
 await page.goto('/admin/telegram?tab=setup');
 const card=page.getByRole('article',{name:'Telegram bot',exact:true}),field=card.getByLabel('Telegram bot token',{exact:true});
 await field.fill('123456789:synthetic_token_for_browser_test_only');
 await card.getByRole('button',{name:'Save credential securely',exact:true}).click();
 await expect(card.getByRole('alert')).toHaveText('The credential save was accepted, but its current status could not be refreshed. Use Refresh saved status below before continuing.');
 await expect(card.getByRole('alert')).toBeInViewport({ratio:.9});
 await expect(field).toHaveValue('');
 await expect(field).toBeDisabled();
 await expect(card.getByRole('button',{name:'Check bot identity',exact:true})).toBeDisabled();
 credential.failReadback=false;
 await card.getByRole('button',{name:'Refresh saved status',exact:true}).click();
 await expect(card.getByRole('status')).toHaveText('Saved connection status refreshed. Review it before continuing.');
 await expect(card.getByRole('button',{name:'Check bot identity',exact:true})).toBeEnabled();
 expect(actions.filter(action=>action.action==='SAVE_SIGNAL_CONNECTION')).toHaveLength(1);
 expect(actions.some(action=>action.action==='set_release_schedule'||action.action==='scanner')).toBe(false);
});

test('explicit service start does not turn a failed final readback into success',async({page})=>{
 const actions=await fixture(page,{failReadback:true});await page.goto('/admin/telegram?tab=setup');
 const setup=page.getByRole('region',{name:'Signal Mode setup',exact:true});
 await setup.getByRole('button',{name:'Start Signal Mode',exact:true}).click();
 await expect(setup.getByRole('status').filter({hasText:'final readback did not confirm'})).toBeVisible();
 await expect(setup.getByText(/Signal Mode started\. Market reviews/)).toHaveCount(0);
 const jobs=actions.filter(action=>action.action==='set_release_schedule');
 expect(jobs.map(job=>job.name)).toEqual(SIGNAL_PILOT_JOBS.map(job=>job.name));
 expect(actions.filter(action=>action.action==='scanner')).toHaveLength(1);
 expect(actions.some(action=>action.action==='SAVE_CONFIG'&&action.resume_paused_role===true)).toBe(true);
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});


test('Bybit source preserves native contracts beside separate broker setup without changing settings',async({page})=>{
 const actions=await fixture(page,{bybitSource:true});await page.goto('/admin/telegram?tab=setup');
 const nativeHeading=page.getByRole('heading',{name:'Bybit Forex & Gold market data',exact:true});
 await expect(nativeHeading).toBeVisible();
 const native=nativeHeading.locator('..'),broker=page.locator('#signal-forex-data-setup');
 for(const symbol of ['XAUUSDT','EURUSDUSDT','GBPUSDUSDT','USDJPYUSDT'])await expect(native).toContainText(symbol);
 await expect(native).toContainText('Bybit contracts keep their own source and costs.');
 await expect(broker).not.toContainText('XAUUSDT');
 await broker.locator('summary').click();
 await expect(broker.getByLabel('Analysis price provider')).toHaveValue('oanda');
 await expect(broker.getByRole('option',{name:'Existing owner MT5 feed',exact:true})).toHaveCount(1);
 const token=broker.getByLabel('OANDA personal access token'),account=broker.getByLabel('OANDA account ID');
 await expect(token).toBeVisible();await expect(token).toHaveValue('');await expect(token).toHaveAttribute('type','password');
 await expect(account).toHaveValue('');await expect(account).toHaveAttribute('type','password');
 await expect.poll(()=>actions.some(action=>action.action==='SIGNAL_FOREX_OVERVIEW')).toBe(true);
 expect(actions.some(action=>action.action.startsWith('SAVE_')||action.action==='VERIFY_SIGNAL_FOREX_CONNECTION'||action.action==='scanner'||action.action==='set_release_schedule')).toBe(false);
});


test('hybrid mode retains its broker feed controls even when original discovery is Bybit-first',async({page})=>{
 const actions=await fixture(page,{bybitSource:true,sourceMode:'AI_PLUS_APPROVED'});await page.goto('/admin/telegram?tab=setup');
 await expect(page.getByRole('heading',{name:'Bybit Forex & Gold market data'})).toHaveCount(0);
 await page.getByText('Forex & Gold data connection',{exact:true}).click();
 await expect(page.getByLabel('OANDA personal access token')).toBeVisible();
 await expect.poll(()=>actions.some(action=>action.action==='SIGNAL_FOREX_OVERVIEW')).toBe(true);
 expect(actions.some(action=>action.action.startsWith('SAVE_')||action.action==='scanner'||action.action==='set_release_schedule')).toBe(false);
});
