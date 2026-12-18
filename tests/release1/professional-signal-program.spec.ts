import {AI_DEFAULT_CONSUMER_CATALOG} from '../../supabase/functions/_shared/ai-consumer-profiles';
import {applyAiConsumerProfileChanges} from '../../supabase/functions/_shared/ai-consumer-profile-editing';
import {test,expect,type Page} from '@playwright/test';
import {EXPECTED_SUPABASE_PROJECT_REF} from '../../src/lib/supabaseEnv';
import {assessSignalModeReadiness} from '../../supabase/functions/_shared/signal-mode-readiness';

async function fixture(page:Page,unavailable=false,profilesReady=true,profileBlockers:{code:string;count:number}[]=[],allocationReady=true,privateSource:false|'valid'|'mismatch'=false){
 const actions:Record<string,unknown>[]=[];let profileCatalog=structuredClone(AI_DEFAULT_CONSUMER_CATALOG);
 const user={id:'11111111-1111-4111-8111-111111111111',aud:'authenticated',role:'authenticated',email:'owner@example.test',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
 await page.addInitScript(({ref,user})=>{const expires_at=Math.floor(Date.now()/1000)+3600;localStorage.setItem(`sb-${ref}-auth-token`,JSON.stringify({access_token:`e30.${btoa(JSON.stringify({sub:user.id,role:'authenticated',exp:expires_at}))}.fixture`,refresh_token:'fixture',token_type:'bearer',expires_in:3600,expires_at,user}));},{ref:EXPECTED_SUPABASE_PROJECT_REF,user});
 let program={enabled:false,education_enabled:true,free_enabled:true,daily_vip_limit:4,daily_free_limit:3,valid_until:null as string|null,version:1};
 let scannerPolicy={id:1,version:1,mode:'OFF',max_candidates:12,max_rank_shift:2,daily_review_limit:24,min_interval_seconds:300,timeout_ms:8000,max_output_tokens:2400,valid_until:null as string|null};
 let aiSource={...(privateSource?{source_use:{kind:'PRIVATE_OWNER_DEMO' as const,scopeId:'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'},bybit_first:true}:{}),id:1,version:1,mode:'OFF',enabled_markets:privateSource?['crypto']:['crypto','forex'],frames:['5m','15m','1h'],scalp_enabled:true,intraday_enabled:true,max_symbols_per_pass:6,max_plans_per_run:3,daily_generation_limit:48,min_interval_seconds:900,timeout_ms:30000,max_output_tokens:4000,free_sample_every:5,valid_until:null as string|null};
 let aiRoster=[{market:'crypto',symbol:'BTCUSDT',source_symbol:'BTCUSDT',enabled:true,position:1},{market:'crypto',symbol:'ETHUSDT',source_symbol:'ETHUSDT',enabled:true,position:2},{market:'forex',symbol:'XAUUSD',source_symbol:'XAUUSD',enabled:true,position:16}];
 let policy={enabled:false,daily_cost_cap_microusd:0,period_cost_cap_microusd:0,daily_token_cap:0,period_token_cap:0,credit_period_start:null,credit_period_end:null};let media=false;
 await page.route('**/*.supabase.co/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/auth/v1/user'))return route.fulfill({json:user});
  if(path.endsWith('/hashibot_profiles'))return route.fulfill({json:{...user,full_name:'Owner test',role:'admin'}});
  if(unavailable)return route.fulfill({status:503,json:{message:'Fixture backend unavailable'}});
  if(path.endsWith('/signal_editorial_program'))return route.fulfill({json:program});
  if(privateSource&&path.endsWith('/admin_original_status'))return route.fulfill({json:{sourceUse:aiSource.source_use,privateScopeAllowed:true,privateAccountLabel:'BYBIT · Personal',day:'2026-12-18',crypto:0,forex:0,accounts:[],workers:{discovery:{observed_at:new Date().toISOString(),status:'COMPLETE',reason:null,skipped:0}},model:'gpt-6.2-sol',sources:[{venue:'BYBIT',licensed:false,observed:new Date().toISOString(),status:'PRIMARY_HEALTHY',reason:null,lastGood:Date.now(),calls:8,weight:8},{venue:'BINANCE',licensed:false,status:'UNAVAILABLE'}],usage:{calls:1,unsettled:0,input:1000,output:500,cached:0,settled:1000,remaining:1000000,todayRemaining:1000000,todayTokens:10000,periodTokens:10000,end:new Date(Date.now()+86400000).toISOString(),enabled:true}}});
  if(path.endsWith('/subscriber_media_settings'))return route.fulfill({json:{enabled:media}});
  if(path.endsWith('/save_signal_editorial_program')){const body=route.request().postDataJSON();actions.push(body);program={...program,enabled:body.p_enabled,version:2,valid_until:new Date(Date.now()+30*86400000).toISOString()};return route.fulfill({json:[program]});}
  if(path.endsWith('/set_subscriber_media_enabled')){const body=route.request().postDataJSON();actions.push(body);media=body.p_enabled;return route.fulfill({json:[{enabled:media}]});}
  if(path.endsWith('/phase-o-agents')){
   const body=route.request().postDataJSON();
   const editState=()=>{const blockers=[...profileBlockers,...(aiSource.mode!=='OFF'?[{code:'AI_PROFILE_SOURCE_MUST_BE_OFF',count:1}]:[])];return {revision:profileCatalog.revision,catalog:profileCatalog.profiles,editable:blockers.length===0,blockers};};
   if(body.action==='AI_CONSUMER_PROFILE_EDIT_STATE')return profilesReady?route.fulfill({json:editState()}):route.fulfill({status:503,json:{error:'AI_CONSUMER_PROFILE_EDIT_STATE_UNAVAILABLE'}});
   if(body.action==='SAVE_AI_CONSUMER_PROFILE'){actions.push(body);if(!editState().editable)return route.fulfill({status:409,json:{error:'AI_PROFILE_EDIT_BLOCKED'}});if(body.expected_revision!==profileCatalog.revision)return route.fulfill({status:409,json:{error:'AI_CONSUMER_PROFILE_CHANGED_RELOAD_REQUIRED'}});profileCatalog=applyAiConsumerProfileChanges(profileCatalog,body.profile_id,body.changes,profileCatalog.revision+1);return route.fulfill({json:{...editState(),state:'SAVED'}});}
   if(body.action==='SCANNER_AI_OVERVIEW')return route.fulfill({json:{state:'OK',policy:scannerPolicy,recent:[],day:{}}});
   if(body.action==='AI_OPPORTUNITY_OVERVIEW')return route.fulfill({json:{program:aiSource,roster:aiRoster,recent_runs:[],plans:privateSource?[{id:'private-plan',mode:'PUBLISH',source_use:{kind:'PRIVATE_OWNER_DEMO',scopeId:'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'},status:'WATCH',plan:{symbol:'BTCUSDT',market:'crypto',track:'SCALP',timeframe:'5m',side:'buy',setupFamily:'Observed private setup',thesis:'A bounded private setup awaits its original confirmation.',expiresAt:new Date(Date.now()+60000).toISOString()},state:{},updated_at:new Date().toISOString()}]:[],profile_ready:profilesReady,profile_revision:profilesReady?profileCatalog.revision:null,standard_profiles:profilesReady?profileCatalog.profiles:[],day:{requests:0,complete:0,no_opportunity:0,held:0,pending:0}}});
   if(body.action==='SAVE_AI_OPPORTUNITY_PROGRAM'){actions.push(body);aiSource={...aiSource,...body.program,version:aiSource.version+1};if(privateSource==='mismatch')aiSource.source_use={kind:'PRIVATE_OWNER_DEMO',scopeId:'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'};aiRoster=aiRoster.map(a=>({...a,...body.roster.find((r:{market:string;symbol:string})=>r.market===a.market&&r.symbol===a.symbol)}));return route.fulfill({json:{state:'SAVED',program:aiSource,roster:aiRoster,profile_ready:profilesReady,profile_revision:profilesReady?profileCatalog.revision:null,standard_profiles:profilesReady?profileCatalog.profiles:[]}});}
   if(body.action==='SAVE_SCANNER_AI_POLICY'){actions.push(body);scannerPolicy={...scannerPolicy,...body,version:scannerPolicy.version+1};return route.fulfill({json:{state:'SAVED',policy:scannerPolicy}});}
   if(body.action==='AI_USAGE')return route.fulfill({json:{policy,requests:[],usage:{day_cost_microusd:0,period_cost_microusd:0,day_tokens:0,period_tokens:0},...(allocationReady?{allocation:{version:1,maximum_period_microusd:100_000_000,...Object.fromEntries(['discovery','news','channels','reserve'].map(key=>[key,{allocated_microusd:Math.floor(policy.period_cost_cap_microusd*(key==='discovery'?.7:.1)),charged_microusd:0}]))}}:{})}});
   if(body.action==='SAVE_AI_BUDGET'){actions.push(body);policy={...policy,...body};return route.fulfill({json:{state:'SAVED',policy}});}
   if(body.action==='SIGNAL_MODE_READINESS')return route.fulfill({json:{state:'OK',data:assessSignalModeReadiness({scanner:null,controls:null,channels:null,schedules:null,roles:null,destinations:null,guides:null,campaigns:null,feeds:null},()=>undefined)}});
   if(body.action==='EVIDENCE_OPTIONS')return route.fulfill({json:{sources:[]}});
   return route.fulfill({json:{state:'OK',data:{},unavailable:[]}});
  }
  return route.fulfill({json:[]});
 });
 return actions;
}
test('professional program makes budget dates explicit, saves bounded controls and previews education on phone and desktop',async({page})=>{
 const actions=await fixture(page);await page.goto('/admin/telegram?tab=content');
 const program=page.getByRole('region',{name:'Professional Signal Mode program'});
 await expect(program.getByRole('heading',{name:'Analysis, education and measured delivery'})).toBeVisible();
 await expect(program.getByLabel('Daily AI dollar limit')).toHaveValue('5');
 await expect(program.getByLabel('Spending window AI dollar limit')).toHaveValue('100');
 await expect(program.getByRole('button',{name:'Save and enable within allowance'})).toBeDisabled();
 await program.getByLabel('HashiBot spending window start').fill('2026-12-13T00:00');await program.getByLabel('HashiBot spending window end').fill('2027-01-09T00:00');
 await program.getByRole('button',{name:'Save and enable within allowance'}).click();
 await expect.poll(()=>actions.some(x=>x.action==='SAVE_AI_BUDGET'&&x.daily_cost_cap_microusd===5_000_000&&x.period_cost_cap_microusd===100_000_000&&x.daily_token_cap===2_000_000&&x.period_token_cap===40_000_000&&x.credit_period_end==='2027-01-09T00:00:00.000Z')).toBe(true);
 await program.getByRole('button',{name:'Approve program for 30 days'}).click();await expect.poll(()=>actions.some(x=>x.p_enabled===true&&x.p_vip_limit===4&&x.p_free_limit===3)).toBe(true);
 await program.getByRole('button',{name:'Enable result images'}).click();await expect(program.getByRole('button',{name:'Pause result images'})).toBeVisible();
 await program.getByText('Review the 14 reusable lessons',{exact:true}).click();await expect(program.getByRole('heading',{name:'14. Confidence needs a definition'})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
test('unavailable backend cannot enable AI, editorial or media through default form values',async({page})=>{
 const actions=await fixture(page,true);await page.goto('/admin/telegram?tab=content');
 const program=page.getByRole('region',{name:'Professional Signal Mode program'});
 await expect(program.getByText(/Some settings are unavailable/)).toBeVisible();
 await expect(program.getByRole('button',{name:'Save and enable within allowance'})).toBeDisabled();
 await expect(program.getByRole('button',{name:'Approve program for 30 days'})).toBeDisabled();
 await expect(program.getByRole('button',{name:'Image setting unavailable'})).toBeDisabled();
 expect(actions).toHaveLength(0);
});

test('the application refuses an allowance draft above the shared 100 dollar ceiling',async({page})=>{
 const actions=await fixture(page);await page.goto('/admin/telegram?tab=content');
 const program=page.getByRole('region',{name:'Professional Signal Mode program'});
 await program.getByLabel('HashiBot spending window start').fill('2026-12-13T00:00');await program.getByLabel('HashiBot spending window end').fill('2027-01-09T00:00');
 await program.getByLabel('Spending window AI dollar limit').fill('101');
 await expect(program.getByRole('button',{name:'Save and enable within allowance'})).toBeDisabled();
 await expect(program.getByText(/cannot exceed \$100/)).toBeVisible();
 expect(actions.some(action=>action.action==='SAVE_AI_BUDGET')).toBe(false);
});

test('missing verified task allocation blocks spending activation while pause stays available',async({page})=>{
 const actions=await fixture(page,false,true,[],false);await page.goto('/admin/telegram?tab=content');
 const program=page.getByRole('region',{name:'Professional Signal Mode program'});
 await program.getByLabel('HashiBot spending window start').fill('2026-12-13T00:00');await program.getByLabel('HashiBot spending window end').fill('2027-01-09T00:00');
 await expect(program.getByRole('button',{name:'Save and enable within allowance'})).toBeDisabled();
 await program.getByRole('button',{name:'Pause API generation'}).click();
 await expect(program.getByText('New API generation paused and reloaded. Existing signal updates remain independent.')).toBeVisible();
 expect(actions.filter(action=>action.action==='SAVE_AI_BUDGET')).toEqual([expect.objectContaining({enabled:false,period_cost_cap_microusd:0})]);
});

test('scanner AI starts paused and comparison mode records an explicit bounded policy without changing execution',async({page})=>{
 const actions=await fixture(page);await page.goto('/admin/telegram?tab=content');
 const review=page.getByRole('region',{name:'Scanner AI candidate review'});
 await expect(review.getByText('OFF',{exact:true})).toBeVisible();
 await expect(review.getByLabel('Maximum review requests / Nairobi day')).toHaveValue('24');
 await expect(review.getByLabel('Minimum seconds between new reviews')).toHaveValue('300');
 await expect(review.getByText('No connected review receipts yet.')).toBeVisible();
 await review.getByRole('radio',{name:/^Compare only/}).check();
 await review.getByRole('button',{name:'Save scanner review policy'}).click();
 await expect.poll(()=>actions.some(x=>x.action==='SAVE_SCANNER_AI_POLICY'&&x.mode==='SHADOW'&&x.expected_version===1&&x.max_rank_shift===2&&x.daily_review_limit===24)).toBe(true);
 await expect(review.getByText('SHADOW',{exact:true})).toBeVisible();
 expect(actions.some(x=>x.mode==='RERANK')).toBe(false);
 await review.getByRole('button',{name:'Pause candidate review'}).click();
 await expect.poll(()=>actions.some(x=>x.action==='SAVE_SCANNER_AI_POLICY'&&x.mode==='OFF'&&x.expected_version===2)).toBe(true);
 await expect(review.getByText('OFF',{exact:true})).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('shared AI source keeps drafts local and pauses the saved roster without applying unsaved changes',async({page})=>{
 const actions=await fixture(page);await page.goto('/admin/telegram?tab=content');const source=page.getByRole('region',{name:'AI opportunity source program'});
 await expect(source.getByLabel('Saved source status')).toHaveText('Paused');await expect(source.getByLabel('Watch BTCUSDT')).toBeChecked();
 await source.getByRole('radio',{name:/Signal Mode on/}).check();await source.getByLabel('Watch BTCUSDT').uncheck();
 expect(actions.filter(x=>x.action==='SAVE_AI_OPPORTUNITY_PROGRAM')).toHaveLength(0);
 await source.getByRole('button',{name:'Save AI source program'}).click();
 await expect.poll(()=>actions.some(x=>x.action==='SAVE_AI_OPPORTUNITY_PROGRAM'&&x.expected_version===1&&(x.program as {mode:string}).mode==='PUBLISH'&&(x.roster as {symbol:string;enabled:boolean}[]).some(a=>a.symbol==='BTCUSDT'&&!a.enabled))).toBe(true);
 await expect(source.getByLabel('Saved source status')).toHaveText('Signal Mode on');
 await source.getByLabel('Watch ETHUSDT').uncheck();await source.getByRole('button',{name:'Pause new AI discovery'}).click();
 await expect.poll(()=>actions.some(x=>x.action==='SAVE_AI_OPPORTUNITY_PROGRAM'&&x.expected_version===2&&(x.program as {mode:string}).mode==='OFF'&&(x.roster as {symbol:string;enabled:boolean}[]).some(a=>a.symbol==='ETHUSDT'&&a.enabled))).toBe(true);
 await expect(source.getByLabel('Saved source status')).toHaveText('Paused');await expect(source.getByLabel('Watch ETHUSDT')).toBeChecked();await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
test('standard profiles are visible and missing deployment blocks enablement without disabling pause',async({page})=>{
 const actions=await fixture(page,false,false);await page.goto('/admin/telegram?tab=content');
 const source=page.getByRole('region',{name:'AI opportunity source program'});
 await expect(source.getByRole('heading',{name:'Shared trading profiles'})).toBeVisible();
 await expect(source.getByRole('region',{name:'Shared trading profiles'}).getByRole('table')).toHaveCount(0);
 await expect(source.getByRole('region',{name:'Shared trading profiles'}).getByRole('status')).toContainText('AI_CONSUMER_PROFILE_EDIT_STATE_UNAVAILABLE');
 await expect(source.getByText(/Standard profiles need matching backend deployment/)).toBeVisible();
 await source.getByRole('radio',{name:/Signal Mode on/}).check();
 await expect(source.getByRole('button',{name:'Save AI source program'})).toBeDisabled();
 await expect(source.getByRole('button',{name:'Pause new AI discovery'})).toBeEnabled();
 await source.getByRole('button',{name:'Pause new AI discovery'}).click();
 await expect.poll(()=>actions.some(x=>x.action==='SAVE_AI_OPPORTUNITY_PROGRAM'&&(x.program as {mode:string}).mode==='OFF')).toBe(true);
 await expect(source.getByText(/No opportunity is a completed analysis result/)).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('readiness exposes separate AI source and hybrid review controls without implying candidate eligibility',async({page})=>{
 await fixture(page);await page.goto('/admin/telegram?tab=readiness');
 const readiness=page.getByRole('region',{name:'Signal Mode readiness',exact:true});
 await expect(readiness.getByText('Original AI source',{exact:true})).toBeVisible();
 await expect(readiness.getByText('Hybrid strategy review',{exact:true})).toBeVisible();
 await expect(readiness.getByText('Deployment not verified',{exact:true})).toBeVisible();
 await expect(readiness.getByRole('status')).toHaveText('Preparation required');
 await expect(readiness).toContainText('The runtime lane and the approved source programme must agree.');
 await expect(readiness).toContainText('Off pauses new discovery; Shadow holds subscriber entries.');
 await expect(readiness).toContainText('Existing active plans continue their observed lifecycle.');
 await expect(readiness).toContainText('Source reapproval cannot override these checks');
 await expect(readiness.getByRole('link',{name:'Review Signal runtime →'}).first()).toHaveAttribute('href','/admin/telegram?tab=setup#signal-runtime-settings');
 const source=readiness.getByRole('link',{name:'Review original AI source →'}).first();
 await expect(source).toHaveAttribute('href','/admin/telegram?tab=content#ai-opportunity-program');
 await expect(readiness.getByRole('link',{name:'Review hybrid GPT approval →'}).first()).toHaveAttribute('href','/admin/telegram?tab=content#scanner-review');
 await source.click();await expect(page.getByRole('region',{name:'AI opportunity source program'})).toBeVisible();
});

test('paused owner profile edits save a shared revision, read it back and keep source entries off',async({page})=>{
 const actions=await fixture(page);await page.goto('/admin/telegram?tab=content');
 const editor=page.getByRole('region',{name:'Shared trading profiles',exact:true});
 await expect(editor.getByRole('table').getByRole('row')).toHaveCount(11);
 await editor.getByLabel('Shared mode profile').selectOption('PERSONAL_CRYPTO');
 await expect(editor.getByLabel('Scalp maximum hold minutes')).toHaveValue('120');
 await editor.getByLabel('Scalp maximum hold minutes').fill('30');
 await editor.getByLabel('Enable intraday opportunities').uncheck();
 await editor.getByLabel('Preferred trade management').selectOption('FULL_TARGET');
 expect(actions.some(a=>a.action==='SAVE_AI_CONSUMER_PROFILE')).toBe(false);
 await editor.getByRole('button',{name:'Save shared profile'}).click();
 await expect(editor.getByRole('status')).toContainText('Shared profile saved at revision 2');
 const writes=actions.filter(a=>a.action==='SAVE_AI_CONSUMER_PROFILE');expect(writes).toHaveLength(1);
 expect(writes[0]).toMatchObject({expected_revision:1,profile_id:'PERSONAL_CRYPTO',changes:{maximumHoldingSeconds:{SCALP:1800,INTRADAY:null},preferredManagement:'FULL_TARGET'}});
 await expect(editor.getByRole('row').filter({hasText:'Crypto personal standard'})).toContainText('30 min');
 await expect(editor.getByRole('row').filter({hasText:'Crypto personal standard'})).toContainText('Off');
 await expect(page.getByRole('region',{name:'AI opportunity source program'}).getByLabel('Saved source status')).toHaveText('Paused');
 expect(actions.some(a=>a.action==='SAVE_AI_OPPORTUNITY_PROGRAM')).toBe(false);
 await editor.getByRole('button',{name:'Refresh profiles'}).click();await expect(editor.getByLabel('Scalp maximum hold minutes')).toHaveValue('30');
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('active account entry brains explain the edit blocker and keep the saved catalog visible',async({page})=>{
 const actions=await fixture(page,false,true,[{code:'AI_PROFILE_ACTIVE_EXECUTION_ACCOUNTS',count:2}]);
 await page.goto('/admin/telegram?tab=content');const editor=page.getByRole('region',{name:'Shared trading profiles',exact:true});
 await expect(editor.getByLabel('Profile edit blockers')).toContainText('Pause AI account entry brains (2)');
 await expect(editor.getByRole('table').getByRole('row')).toHaveCount(11);
 await expect(editor.getByLabel('Shared mode profile')).toBeDisabled();await expect(editor.getByRole('button',{name:'Save shared profile'})).toBeDisabled();
 expect(actions.some(a=>a.action==='SAVE_AI_CONSUMER_PROFILE')).toBe(false);
});

test('required strategy approval is an explicit choice and cannot be enabled through missing source settings',async({page})=>{
 const actions=await fixture(page);await page.goto('/admin/telegram?tab=content');const review=page.getByRole('region',{name:'Scanner AI candidate review'});
 await review.getByRole('radio',{name:/Required approval/}).check();expect(actions.some(x=>x.mode==='REVIEW')).toBe(false);await review.getByRole('button',{name:'Save scanner review policy'}).click();
 await expect.poll(()=>actions.some(x=>x.action==='SAVE_SCANNER_AI_POLICY'&&x.mode==='REVIEW')).toBe(true);await expect(review.getByText('REVIEW',{exact:true})).toBeVisible();
});


test('private demo program preserves scope, labels execution accurately, and excludes channel and forex controls',async({page})=>{
 const actions=await fixture(page,false,true,[],true,'valid');await page.goto('/admin/telegram?tab=content');
 const source=page.getByRole('region',{name:'AI opportunity source program'});
 await expect(source.getByRole('heading',{name:'Private demo GPT opportunities'})).toBeVisible();
 await expect(source.getByRole('radio',{name:/Signal Mode on/})).toHaveCount(0);
 await expect(source.getByRole('checkbox',{name:'Forex & gold'})).toHaveCount(0);
 await expect(source.getByRole('checkbox',{name:'Crypto',exact:true})).toBeDisabled();
 await expect(source).not.toContainText('aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa');
 await source.getByText('Saved plans and discovery receipts',{exact:true}).click();
 await expect(source).toContainText('Private demo execution / WATCH');
 await source.getByText('Discovery cadence and limits',{exact:true}).click();
 await expect(source.getByLabel('Free selection: one in N eligible plans')).toHaveCount(0);
 await expect(source.getByRole('region',{name:'Original discovery status'})).not.toContainText('BINANCE');
 await source.getByRole('radio',{name:/Private demo review/}).check();await source.getByRole('button',{name:'Save AI source program'}).click();
 await expect(source.getByRole('status')).toContainText('Private demo review saved.');
 await source.getByRole('radio',{name:/Owner demo execution/}).check();await source.getByRole('button',{name:'Save AI source program'}).click();
 await expect(source.getByRole('status')).toContainText('Owner demo execution source saved.');
 const saves=actions.filter(a=>a.action==='SAVE_AI_OPPORTUNITY_PROGRAM');expect(saves).toHaveLength(2);
 for(const save of saves)expect(save.program).toMatchObject({source_use:{kind:'PRIVATE_OWNER_DEMO',scopeId:'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'},enabled_markets:['crypto'],free_sample_every:5});
 await expect(source.getByRole('region',{name:'Original discovery status'})).toContainText('Private demo scope verified');
 await expect(source.getByRole('region',{name:'Original discovery status'})).toContainText('Private demo account: BYBIT · Personal');
 await expect(source.getByRole('region',{name:'Original discovery status'})).not.toContainText('Held · commercial permission unverified');
 await expect(source.getByRole('region',{name:'Original discovery status'})).toContainText('Commercial use disabled');
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('a changed private binding in save readback is not reported as a successful configuration',async({page})=>{
 const actions=await fixture(page,false,true,[],true,'mismatch');await page.goto('/admin/telegram?tab=content');
 const source=page.getByRole('region',{name:'AI opportunity source program'});
 await source.getByRole('radio',{name:/Private demo review/}).check();await source.getByRole('button',{name:'Save AI source program'}).click();
 await expect(source.getByRole('status')).toContainText('not acknowledged exactly');
 await expect(source.getByRole('button',{name:'Save AI source program'})).toBeDisabled();
 expect(actions.filter(a=>a.action==='SAVE_AI_OPPORTUNITY_PROGRAM')).toHaveLength(1);
});
