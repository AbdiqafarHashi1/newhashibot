import {test, expect, type Page} from '@playwright/test';
import {build} from 'esbuild';
import {readdir} from 'node:fs/promises';

const accountId = '33333333-3333-4333-8333-333333333333';
const customerId = '22222222-2222-4222-8222-222222222222';
const secondAccountId = '44444444-4444-4444-8444-444444444444';

// Render the production component with local authority receipts. All network
// traffic is blocked; no customer, provider or administrator session is used.
async function mount(page: Page, options: Record<string, unknown> = {}) {
  const bundle = await build({bundle: true, write: false, metafile: true, jsx: 'automatic', define: {'process.env.NODE_ENV': '"production"'},
    stdin: {loader: 'tsx', resolveDir: process.cwd(), contents: `
      import {createRoot} from 'react-dom/client';
      import {useState} from 'react';
      import {AccountSnapshot} from './src/components/operations/AccountSnapshot';
      window.fixture={runtime:'PAUSE_NEW_ENTRIES',runtimes:{},fresh:true,allowStart:true,admin:false,result:'accepted',...${JSON.stringify(options)}};
      window.requests=[];
      function App(){
        const [account,setAccount]=useState('${accountId}');window.selectAccount=setAccount;
        return <main className="mx-auto max-w-6xl p-4 text-zinc-100 sm:p-8"><header className="mb-5"><p className="text-xs uppercase tracking-wider text-blue-300">Local design preview · sample data</p><h1 className="mt-2 text-2xl font-bold">My trading account</h1></header>
          <AccountSnapshot key={account} accountId={account} customerId="${customerId}" admin={window.fixture.admin} allowStart={window.fixture.allowStart}
            compactAccount={{runtime_control:window.fixture.runtime,account_mode:'PERSONAL',display_label:account==='${accountId}'?'Bybit Personal Demo':'Second account',provider:'bybit',environment:'demo'}}/>
        </main>;
      }
      createRoot(document.getElementById('root')).render(<App/>);
    `}, plugins: [{name: 'local-authority', setup(builder) {
      // AccountSnapshot imports ../../lib/supabase, while phaseHApi uses ./supabase.
      builder.onResolve({filter: /\/supabase$/}, () => ({path: 'supabase', namespace: 'fixture'}));
      builder.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: `
        export const supabase={
          functions:{invoke:async(name,{body})=>{
            const f=window.fixture,id=body.execution_account_id;window.requests.push(body);
            if(body.action==='account_detail'||body.action==='admin_account_detail'){
              if(f.failRefresh)return {data:null,error:Error('unavailable')};
              const report={data:{state:'LOADED',data:{
                observedAt:new Date(Date.now()-(f.fresh?1000:120000)).toISOString(),source:'Local fixture',
                runtime:{control:f.runtimes[id]??f.runtime,executionEnabled:true,providerHealth:'HEALTHY',readiness:'READY_FOR_DEMO'},
                finance:f.unknown?null:{balance:10248.50,equity:10261.75,freeMargin:9620.25,unrealizedPnl:13.25,currency:'USDT'},
                equityHistory:f.unknown?[]:[{at:new Date(Date.now()-30000).toISOString(),equity:10243},{at:new Date().toISOString(),equity:10261.75}],
                positions:f.unknown?null:[{symbol:'BTCUSDT',direction:'BUY',quantity:0.002,unrealized_pnl:13.25}],
                orders:f.unknown?null:[{symbol:'BTCUSDT',type:'STOP_LOSS',status:'ACTIVE'}],
                outcomes:[],entitlements:[],decisions:[],dispatches:[],certifications:[]
              }},error:null};
              if(f.holdNextRead){f.holdNextRead=false;await new Promise(resolve=>{window.releaseOldRead=resolve});}
              return report;
            }
            if(body.action==='set_account_control'){
              if(f.hold)await new Promise(resolve=>{window.releaseControl=resolve});
              if(f.result==='denied')return {data:{state:'DENIED',reason:'ACCOUNT_PROTECTION_REQUIRED'},error:null};
              if(f.result!=='wrong-account')f.runtimes[id]=body.control;
              return {data:{state:'RECORDED',data:{execution_account_id:f.result==='wrong-account'?'${secondAccountId}':id,runtime_control:body.control,protection_enabled:true}},error:null};
            }
            throw Error('Unexpected authority action '+body.action);
          }},
          from:()=>{const query={select:()=>query,eq:()=>query,order:()=>query,limit:()=>query,maybeSingle:async()=>({data:null,error:null})};return query;}
        };
      `}));
    }}]});
  expect(Object.keys(bundle.metafile.inputs)).not.toContain('src/lib/supabase.ts');
  await page.route('**/*', route => route.abort());
  await page.setContent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:#09090b"><div id="root"></div></body>');
  if (process.env.BOT_CONTROL_CSS) await page.addStyleTag({path: process.env.BOT_CONTROL_CSS});
  else for (const file of await readdir('dist/assets')) if (file.endsWith('.css')) await page.addStyleTag({path: 'dist/assets/' + file});
  await page.addScriptTag({content: bundle.outputFiles[0].text});
  await expect(page.getByRole('region', {name: 'Bot controls'})).toBeVisible();
}

const controls = (page: Page) => page.getByRole('region', {name: 'Bot controls'});
const commandRequests = (page: Page) => page.evaluate(() => (Reflect.get(window, 'requests') as {action: string}[]).filter(row => row.action === 'set_account_control'));

test('customer console uses scoped Start and safe Stop with real observation cards on desktop and phone', async ({page}, info) => {
  await mount(page);
  await expect(controls(page).getByRole('button', {name: 'Start bot', exact: true})).toBeEnabled();
  await expect(controls(page)).toContainText('10,248.50');
  await expect(controls(page)).toContainText('9,620.25');
  await expect(page.getByRole('region', {name: 'Account and trade monitor'})).toContainText('BTCUSDT');
  await expect(page.getByText('Account diagnostics & advanced stop', {exact: true})).toHaveCount(0);
  await expect(page.getByRole('button', {name: 'Stop after positions close'})).toHaveCount(0);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('spinbutton')).toHaveCount(0);
  await page.screenshot({path: `test-results/bot-stopped-${info.project.name}.png`, fullPage: true});
  await controls(page).getByRole('button', {name: 'Start bot', exact: true}).click();
  await expect(page.getByRole('status')).toContainText('Start request recorded.');
  await expect(controls(page)).toContainText('Start requested');
  await expect(controls(page)).not.toContainText(/Bot active|accuracy|uptime|latency/i);
  await expect(page.getByRole('button', {name: 'Stop bot', exact: true})).toBeEnabled();
  await page.screenshot({path: `test-results/bot-start-requested-${info.project.name}.png`, fullPage: true});
  await controls(page).getByRole('button', {name: 'Stop bot', exact: true}).click();
  await expect(page.getByRole('status')).toContainText('Stop recorded. New entries are paused; existing positions retain their management.');
  await expect(controls(page)).toContainText('New entries paused');
  expect(await commandRequests(page)).toEqual(['START', 'PAUSE_NEW_ENTRIES'].map(control => ({action: 'set_account_control', execution_account_id: accountId, control})));
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

for (const options of [{fresh: false}, {allowStart: false}, {fresh: false, runtime: 'START'}]) {
  test(`safe Stop remains available with ${JSON.stringify(options)}`, async ({page}) => {
    await mount(page, options);
    if (!options.runtime) await expect(controls(page).getByRole('button', {name: 'Start bot', exact: true})).toBeDisabled();
    const stop = controls(page).getByRole('button', {name: 'Stop bot', exact: true});
    await expect(stop).toBeEnabled();
    await stop.click();
    await expect(page.getByRole('status')).toContainText('Stop recorded.');
    expect(await commandRequests(page)).toEqual([{action: 'set_account_control', execution_account_id: accountId, control: 'PAUSE_NEW_ENTRIES'}]);
  });
}

test('denied or mismatched receipts never display a successful start', async ({page}) => {
  await mount(page, {result: 'denied'});
  await controls(page).getByRole('button', {name: 'Start bot', exact: true}).click();
  await expect(page.getByRole('status')).toHaveText('ACCOUNT PROTECTION REQUIRED');
  await expect(controls(page)).toContainText('New entries paused');
  await page.evaluate(() => {Reflect.get(window, 'fixture').result = 'wrong-account';});
  await controls(page).getByRole('button', {name: 'Start bot', exact: true}).click();
  await expect(page.getByRole('status')).toHaveText('Account control was not confirmed for this account.');
  await expect(controls(page)).toContainText('New entries paused');
  expect((await commandRequests(page)).length).toBe(2);
});

test('a late receipt from the preceding account cannot change the selected account console', async ({page}) => {
  await mount(page, {hold: true});
  await controls(page).getByRole('button', {name: 'Start bot', exact: true}).click();
  await expect(controls(page).getByRole('button', {name: 'Start bot', exact: true})).toBeDisabled();
  await page.evaluate(id => Reflect.get(window, 'selectAccount')(id), secondAccountId);
  await expect(controls(page)).toContainText('Second account');
  await page.evaluate(() => Reflect.get(window, 'releaseControl')());
  await expect(controls(page).getByRole('button', {name: 'Start bot', exact: true})).toBeEnabled();
  await expect(controls(page)).toContainText('New entries paused');
  await expect(page.getByRole('status')).toHaveCount(0);
  expect(await commandRequests(page)).toEqual([{action: 'set_account_control', execution_account_id: accountId, control: 'START'}]);
});

test('post-acknowledgement reads reject an earlier poll and later server pauses replace local Start', async ({page}) => {
  await mount(page);
  await expect(controls(page).getByRole('button', {name: 'Start bot', exact: true})).toBeEnabled();
  await page.evaluate(() => {Reflect.get(window, 'fixture').holdNextRead = true;});
  await page.getByRole('button', {name: 'Refresh account', exact: true}).click();
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'releaseOldRead'))).toBe('function');
  await controls(page).getByRole('button', {name: 'Start bot', exact: true}).click();
  await expect(page.getByRole('status')).toContainText('Start request recorded.');
  // The forced read after acknowledgement must complete even while the older
  // PAUSE response is held; that late response must not restore its old state.
  await expect(page.getByRole('button', {name: 'Refresh account', exact: true})).toBeEnabled();
  await page.evaluate(() => Reflect.get(window, 'releaseOldRead')());
  await expect(controls(page)).toContainText('Start requested');
  await expect(controls(page).getByRole('button', {name: 'Stop bot', exact: true})).toBeEnabled();
  // Simulate an administrator or account guard saving a later pause. The next
  // authorized report, not the historical local acknowledgement, owns display.
  await page.evaluate(id => {Reflect.get(window, 'fixture').runtimes[id] = 'PAUSE_NEW_ENTRIES';}, accountId);
  await page.getByRole('button', {name: 'Refresh account', exact: true}).click();
  await expect(controls(page)).toContainText('New entries paused');
  await expect(controls(page)).not.toContainText('Start requested');
  await expect(controls(page).getByRole('button', {name: 'Start bot', exact: true})).toBeEnabled();
  await expect(page.getByRole('status')).toHaveCount(0);
  expect(await commandRequests(page)).toEqual([{action: 'set_account_control', execution_account_id: accountId, control: 'START'}]);
});

test('administrator retains account diagnostics and stop-after-flat behind a disclosure', async ({page}, info) => {
  await mount(page, {admin: true, runtime: 'START'});
  const advanced = page.getByText('Account diagnostics & advanced stop', {exact: true});
  await expect(advanced).toBeVisible();
  await expect(page.getByRole('button', {name: 'Stop after positions close'})).toBeHidden();
  await advanced.click();
  await page.getByRole('button', {name: 'Stop after positions close'}).click();
  await expect(page.getByRole('status')).toContainText('Stop after flat recorded.');
  await expect(controls(page)).toContainText('Stopping after positions close');
  const reads = await page.evaluate(() => (Reflect.get(window, 'requests') as {action: string}[]).filter(row => row.action === 'admin_account_detail'));
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.every(row => Reflect.get(row, 'customer_id') === customerId && Reflect.get(row, 'execution_account_id') === accountId)).toBe(true);
  expect(await commandRequests(page)).toEqual([{action: 'set_account_control', execution_account_id: accountId, control: 'STOP_AFTER_FLAT'}]);
  await page.screenshot({path: `test-results/bot-admin-${info.project.name}.png`, fullPage: true});
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('missing account data stays unknown instead of creating a balance or performance claim', async ({page}) => {
  await mount(page, {unknown: true, fresh: false});
  await expect(controls(page).getByText('Unknown', {exact: true})).toHaveCount(4);
  await expect(controls(page)).toContainText('Currency not supplied');
  await expect(page.getByRole('img', {name: 'Account equity trend'})).toHaveCount(0);
  await expect(page.getByRole('region', {name: 'Account and trade monitor'})).toContainText('Open positions · Unknown');
});
