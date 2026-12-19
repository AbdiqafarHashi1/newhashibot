import {test,expect} from '@playwright/test';
import {build} from 'esbuild';
import {readdir} from 'node:fs/promises';

// Isolated UI with local RPC receipts. Never sign into an owner or provider.
test('one Bybit watchlist, permission warnings, quotas and paused admin receipts',async({page})=>{
 const js=await build({bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},
  stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
   import {createRoot} from 'react-dom/client';
   import {OriginalStatus} from './src/components/operations/OriginalStatus';
   import {BybitWatchlist} from './src/components/operations/BybitWatchlist';
   createRoot(document.body).render(<><BybitWatchlist accountId="mine"/><OriginalStatus program={{mode:'OFF',version:1}} demand={false} reload={async()=>{}}/></>);
  `},plugins:[{name:'mock',setup(b){
   b.onResolve({filter:/lib\/supabase$/},()=>({path:'supabase',namespace:'mock'}));
   b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
    export const supabase={rpc:async(name,args)=>{
     if(name==='admin_original_status')return {data:{accounts:['account-A','account-B'].map(id=>({id,provider:'BYBIT',environment:'DEMO',account_mode:'PERSONAL',runtime_control:'PAUSE',demoSignalMirror:id==='account-A',used:0,occupied:0,uncertain:0})),crypto:6,forex:7,signalLimitMode:'UNLIMITED',signalDailyLimit:null,sources:[{venue:'BYBIT',licensed:false}],usage:{
      calls:1,unsettled:0,input:120,output:40,settled:1000,todayTokens:500,periodTokens:800,todayRemaining:9000,remaining:10000,cached:0}}};
     if(args?.p_scope)window.saved=args;
     return {data:{scope:args.p_scope??'CRYPTO',symbols:args.p_symbols??null,used:3,confirmed:3,paused:true,bonus:false,net:null,considered:[],
      roster:[{symbol:'BTCUSDT',market:'crypto',native:'BTCUSDT'},{symbol:'XAUUSDT',market:'forex',native:'XAUUSDT',permission:'Agreement and region unverified'}]}};
    }};
   `}));
  }}]});
 await page.route('**/*',r=>r.abort());
 await page.setContent('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body></body>');
 for(const f of await readdir('dist/assets'))if(f.endsWith('.css'))await page.addStyleTag({path:'dist/assets/'+f});
 await page.addScriptTag({content:js.outputFiles[0].text});
 await expect(page.getByText('3 / 3',{exact:true})).toBeVisible();
 await expect(page.getByRole('heading',{name:'GPT discovery · Paused'})).toBeVisible();
 await expect(page.getByText('6 Crypto · 7 Forex & Gold · No daily limit',{exact:true})).toBeVisible();
 await expect(page.getByText(/Commercial use disabled/)).toBeVisible();
 await expect(page.getByText('Tokens remaining today')).toBeVisible();
 await page.getByText(/Account limits, risk locks/).click();
 await expect(page.getByText(/Admin demo sampling · no daily entry limit/)).toBeVisible();
 await expect(page.getByText(/0\/3 normal · 0\/1 bonus/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Authorize conditional fourth entry'})).toHaveCount(1);
 const approvals=page.getByRole('button',{name:'Record verification'});
 await page.getByLabel('Verification receipt ID').first().fill('fixture-A');
 await expect(approvals.first()).toBeEnabled();
 await expect(approvals.last()).toBeDisabled();
 await page.getByText(/Account limits, risk locks/).click();
 await page.getByRole('button',{name:'Forex & Gold'}).click();
 await expect(page.getByText('BTCUSDT')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Save watchlist'})).toBeDisabled();
 await page.getByRole('checkbox',{name:/XAUUSDT/}).check();
 await page.getByRole('button',{name:'All Markets'}).click();
 await page.getByRole('checkbox',{name:/BTCUSDT/}).check();
 await page.getByRole('button',{name:'Save watchlist'}).click();
 await expect(page.getByRole('status')).toContainText('Saved.');
 expect(await page.evaluate(()=>Reflect.get(window,'saved'))).toEqual({p_account:'mine',p_scope:'ALL',p_symbols:['XAUUSDT','BTCUSDT']});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
