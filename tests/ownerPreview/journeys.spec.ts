import {expect, test} from '@playwright/test';
import {ownerPreviewRoutes} from '../../src/lib/ownerPreview/routes';
import {EXPECTED_SUPABASE_ORIGIN} from '../../src/lib/supabaseEnv';
import {administratorFixture, authenticateAdministrator} from '../release1/support/authFixture';

// The production demonstration login was retired. Exercise the real router
// and guards with fixture responses, without giving storage flags authority.
test.use({serviceWorkers:'block'});
test.beforeEach(async({page})=>{
  await page.routeWebSocket('**/*',socket=>socket.close());
  await page.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin==='http://127.0.0.1:4173'&&request.method()==='GET'&&!url.pathname.startsWith('/api/'))
      return route.continue();
    return route.abort();
  });
  await page.addInitScript(()=>{
    sessionStorage.setItem('hashibot.owner-preview.v1','active');
    localStorage.setItem('hashibot_admin_bypass','true');
    localStorage.setItem('owner-preview-preservation-test','unrelated preference');
  });
});

test('retired flags cannot open any private route or start an operation',async({page})=>{
  const calls:string[]=[],errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{
    const url=new URL(request.url());
    if(request.method()!=='GET'||/^\/(api|functions|rest)\//.test(url.pathname))calls.push(url.pathname);
  });
  await page.goto('/');
  await expect(page.locator('footer').first()).toBeVisible();
  await expect(page.getByRole('button',{name:'Owner Preview',exact:true})).toHaveCount(0);
  await page.goto('/admin/launch');
  await expect(page.getByRole('heading',{name:'Welcome back'})).toBeVisible();
  expect(await page.evaluate(()=>[sessionStorage.getItem('hashibot.owner-preview.v1'),localStorage.getItem('hashibot_admin_bypass')])).toEqual([null,null]);
  for(const path of ownerPreviewRoutes){
    // Exercise compatibility redirects too, without reloading the bundle for each URL.
    await page.evaluate(path=>{
      sessionStorage.setItem('hashibot.owner-preview.v1','admin-shell');
      localStorage.setItem('hashibot_admin_bypass','true');
      history.pushState(null,'',path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    },path);
    await expect(page,path).toHaveURL(/\/login$/);
  }
  await expect(page.getByRole('heading',{name:'Welcome back'})).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('owner-preview-preservation-test'))).toBe('unrelated preference');
  expect(calls).toEqual([]);
  expect(errors).toEqual([]);
});

test('a customer cannot inherit a former admin role or another customer profile',async({page})=>{
  await authenticateAdministrator(page);
  let role:'user'|'admin'|'foreign'|'unavailable'='admin';
  const actor=administratorFixture;
  const writes:string[]=[];
  await page.route(EXPECTED_SUPABASE_ORIGIN+'/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.pathname.endsWith('/auth/v1/user'))return route.fulfill({json:actor});
    if(url.pathname.endsWith('/hashibot_profiles')&&request.method()==='GET'){
      expect(url.searchParams.get('id')).toBe('eq.'+actor.id);
      if(role==='unavailable')return route.fulfill({status:503,json:{message:'Offline'}});
      const foreign=role==='foreign';
      return route.fulfill({json:{...actor,id:foreign?'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa':actor.id,
        role:foreign?'admin':role,full_name:foreign?'Foreign Owner':'Scoped Customer'}});
    }
    if(request.method()!=='GET'&&!url.pathname.startsWith('/rest/v1/rpc/')){
      const body=request.postDataJSON();
      const statusRead=url.pathname==='/functions/v1/saas-launch-status'&&Object.keys(body).length===0;
      const readinessRead=url.pathname==='/functions/v1/phase-o-agents'&&body.action==='SIGNAL_MODE_READINESS';
      if(!statusRead&&!readinessRead)writes.push(url.pathname+' '+(body?.action??''));
    }
    return route.fulfill({status:403,json:{message:'Not permitted in the fixture'}});
  });
  await page.goto('/admin/launch');
  await expect(page.getByText('Setup and strategy activation',{exact:true})).toBeVisible();
  role='user';
  await page.reload();
  await expect(page).toHaveURL(/\/app\/dashboard$/);
  await expect(page.getByRole('heading',{name:'Welcome, Scoped'})).toBeVisible();
  await expect(page.getByText('Setup and strategy activation',{exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Preview customer')).toHaveCount(0);
  for(const failure of ['foreign','unavailable'] as const){
    role=failure;
    await page.goto('/admin/launch');
    // A 503 can be retried until the account service's eight-second abort deadline.
    await expect(page.getByRole('heading',{name:'Administrator access could not be verified'})).toBeVisible({timeout:12_000});
    await expect(page.locator('body')).not.toContainText('Foreign Owner');
    await expect(page.getByText('Setup and strategy activation',{exact:true})).toHaveCount(0);
  }
  role='user';
  await page.getByRole('button',{name:'Check access again'}).click();
  await expect(page).toHaveURL(/\/app\/dashboard$/);
  await expect(page.getByRole('heading',{name:'Welcome, Scoped'})).toBeVisible();
  expect(writes).toEqual([]);
});
