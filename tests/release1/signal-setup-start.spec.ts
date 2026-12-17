import {test,expect,type Page} from '@playwright/test';
import {authenticateAdministrator,fulfillAdministratorIdentity} from './support/authFixture';
import {SIGNAL_PILOT_JOBS} from '../../src/lib/signalSetupFlow';
import {assessSignalModeReadiness} from '../../supabase/functions/_shared/signal-mode-readiness';

async function fixture(page:Page,{missing=false,failReadback=false}={}){
 await authenticateAdministrator(page);
 const date=(days:number)=>new Date(Date.now()+days*86400000).toISOString(),actions:Record<string,any>[]=[];
 const snapshot:any={state:'OK',observed_at:date(0),unavailable:[],connections:['OPENAI','TELEGRAM'].map(service=>({service,source:'VAULT',state:missing?'PRESENT_UNVERIFIED':'AUTH_VERIFIED',revision:1,configured:!missing,verified_at:missing?null:date(0),identity:{},last_error:null,fields:{}})),
  runtime:{lane:'OFF',source_mode:'AI_ONLY',markets:['crypto'],crypto_symbol_budget:5,revision:1,source:'SAVED',explicit_budget:true},
  scanner:{is_enabled:false,schedule_enabled:false,scan_crypto_enabled:false,scan_forex_enabled:false,signal_enable_forex:false,scan_interval_minutes:5,updated_at:date(0)},budget_confirmed:true,hourly_bounded:true,
  budget:{enabled:true,daily_cost_cap_microusd:500000,period_cost_cap_microusd:5000000,daily_token_cap:100000,period_token_cap:1000000,credit_period_start:date(-1),credit_period_end:date(10)},
  program:{mode:'OFF',version:1,min_interval_seconds:3600,daily_generation_limit:24,max_symbols_per_pass:5,max_plans_per_run:1,max_output_tokens:2000,enabled_markets:['crypto'],valid_until:null},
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
  if(body.action==='SIGNAL_SETUP_OVERVIEW')return route.fulfill({json:snapshot});
  if(body.action==='TELEGRAM_OVERVIEW')return route.fulfill({json:{state:'OK',data:{channels:[],secrets:{},health:[],observedAt:date(0)}}});
  if(body.action==='SIGNAL_MODE_READINESS')return route.fulfill({json:{state:'OK',data:{...assessSignalModeReadiness({scanner:null,controls:null,channels:null,schedules:null,roles:null,destinations:null,guides:null,campaigns:null,feeds:null},()=>undefined),checks:[],scannerOnlyConfigurationReady:snapshot.scanner.is_enabled&&!failReadback,finalSwitch:{key:'scanner_config.is_enabled',enabled:snapshot.scanner.is_enabled}}}});
  if(body.action==='AI_OPPORTUNITY_OVERVIEW')return route.fulfill({json:{program:{...snapshot.program,frames:['5m','15m'],scalp_enabled:true,intraday_enabled:true,timeout_ms:25000,free_sample_every:5},profile_ready:true,roster:[{market:'crypto',symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true}]}});
  if(body.action==='VERIFY_SIGNAL_CONNECTION')return route.fulfill({json:{state:'AUTH_VERIFIED'}});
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

test('explicit service start does not turn a failed final readback into success',async({page})=>{
 const actions=await fixture(page,{failReadback:true});await page.goto('/admin/telegram?tab=setup');
 const setup=page.getByRole('region',{name:'Signal Mode setup',exact:true});
 await setup.getByRole('button',{name:'Start Signal Mode',exact:true}).click();
 await expect(setup.getByRole('status').filter({hasText:'final readback did not confirm'})).toBeVisible();
 await expect(setup.getByText(/Signal Mode started\. Hourly reviews/)).toHaveCount(0);
 const jobs=actions.filter(action=>action.action==='set_release_schedule');
 expect(jobs.map(job=>job.name)).toEqual(SIGNAL_PILOT_JOBS.map(job=>job.name));
 expect(actions.filter(action=>action.action==='scanner')).toHaveLength(1);
 expect(actions.some(action=>action.action==='SAVE_CONFIG'&&action.resume_paused_role===true)).toBe(true);
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
