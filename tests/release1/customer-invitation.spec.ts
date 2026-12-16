import {test,expect,type Page} from '@playwright/test';
import {EXPECTED_SUPABASE_PROJECT_REF} from '../../src/lib/supabaseEnv';

const user={id:'77777777-7777-4777-8777-777777777777',aud:'authenticated',role:'authenticated',email:'invited@example.test',app_metadata:{},user_metadata:{full_name:'Invited Customer'},created_at:'2026-01-01T00:00:00Z',invited_at:'2026-12-01T00:00:00Z',email_confirmed_at:'2026-12-01T00:01:00Z'};
function session(){const expires_at=Math.floor(Date.now()/1000)+3600;return{access_token:`e30.${Buffer.from(JSON.stringify({sub:user.id,role:'authenticated',exp:expires_at})).toString('base64url')}.fixture`,refresh_token:'invitation-fixture',token_type:'bearer',expires_in:3600,expires_at,user};}
function link(){const s=session();return'/accept-invitation#'+new URLSearchParams({access_token:s.access_token,refresh_token:s.refresh_token,token_type:s.token_type,expires_in:String(s.expires_in),expires_at:String(s.expires_at),type:'invite'});}
async function mock(page:Page){
 const state={updates:[] as Record<string,unknown>[],updateError:false,logouts:0};
 await page.route('**/*.supabase.co/**',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.pathname.endsWith('/auth/v1/user')&&req.method()==='PUT'){state.updates.push(req.postDataJSON());return route.fulfill(state.updateError?{status:422,json:{code:'weak_password',msg:'private provider detail'}}:{json:user});}
  if(url.pathname.endsWith('/auth/v1/user'))return route.fulfill({json:user});
  if(url.pathname.endsWith('/auth/v1/logout')){state.logouts++;return route.fulfill({status:204});}
  if(url.pathname.endsWith('/hashibot_profiles'))return route.fulfill({json:{id:user.id,email:user.email,role:'user',full_name:'Invited Customer'}});
  return route.fulfill({json:[]});
 });return state;
}

test('missing and expired invitation links cannot set a customer password',async({page})=>{
 const state=await mock(page);
 for(const path of ['/accept-invitation','/accept-invitation#error=access_denied&error_code=otp_expired']){
  await page.goto(path);await expect(page.getByRole('alert')).toContainText('This invitation is missing, invalid or expired.');
  await expect(page.getByRole('button',{name:'Set my password'})).toHaveCount(0);
  await expect(page).toHaveURL(url=>url.pathname==='/accept-invitation'&&url.search===''&&url.hash==='');
 }
 expect(state.updates).toEqual([]);
});

test('an ordinary cached account and invitation URL flag do not authorize the invitation form',async({page})=>{
 const state=await mock(page);await page.addInitScript(({ref,value})=>localStorage.setItem(`sb-${ref}-auth-token`,JSON.stringify(value)),{ref:EXPECTED_SUPABASE_PROJECT_REF,value:session()});
 await page.goto('/accept-invitation#type=invite');await expect(page.getByRole('alert')).toContainText('This invitation is missing, invalid or expired.');expect(state.updates).toEqual([]);
});

test('invited customer chooses their own password without changing roles or payment authority',async({page})=>{
 const state=await mock(page);await page.goto(link());await expect(page.getByRole('button',{name:'Set my password'})).toBeVisible();
 await expect(page).toHaveURL(url=>url.pathname==='/accept-invitation'&&url.search===''&&url.hash==='');
 await page.getByLabel('Choose your password',{exact:true}).fill('Invitation-example-2');await page.getByLabel('Confirm your password',{exact:true}).fill('Invitation-example-2');
 await page.getByRole('button',{name:'Set my password'}).click();await expect(page.getByRole('heading',{name:'Your password is ready'})).toBeVisible();
 expect(state.updates).toHaveLength(1);expect(state.updates[0]).toEqual({password:'Invitation-example-2',code_challenge:null,code_challenge_method:null});
 expect(state.logouts).toBe(1);await expect(page.getByRole('link',{name:'Sign in to your account',exact:true})).toHaveAttribute('href','/login?returnTo=%2Fapp%2Fbilling');
});

test('a rejected password stays visible as an error and can be corrected without a new invitation',async({page})=>{
 const state=await mock(page);state.updateError=true;await page.goto(link());
 await page.getByLabel('Choose your password',{exact:true}).fill('Invitation-example-2');await page.getByLabel('Confirm your password',{exact:true}).fill('Invitation-example-2');
 await page.getByRole('button',{name:'Set my password'}).click();await expect(page.getByRole('alert')).toContainText('Your password could not be saved.');
 await expect(page.getByRole('heading',{name:'Your password is ready'})).toHaveCount(0);await expect(page.locator('body')).not.toContainText('private provider detail');expect(state.logouts).toBe(0);
 state.updateError=false;await page.getByRole('button',{name:'Set my password'}).click();await expect(page.getByRole('heading',{name:'Your password is ready'})).toBeVisible();expect(state.updates).toHaveLength(2);
});
