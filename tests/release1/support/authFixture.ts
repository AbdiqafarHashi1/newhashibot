import type {Page,Route} from '@playwright/test';
import {EXPECTED_SUPABASE_PROJECT_REF} from '../../../src/lib/supabaseEnv';
export const administratorFixture={id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',aud:'authenticated',role:'authenticated',email:'owner@example.test',app_metadata:{},user_metadata:{},created_at:'2026-01-01T00:00:00Z'};
/** Browser fixtures authenticate through the real auth/profile gate; there is no production bypass. */
export async function authenticateAdministrator(page:Page){
 await page.addInitScript(({ref,user})=>{
  const expires_at=Math.floor(Date.now()/1000)+3600;
  const payload=btoa(JSON.stringify({sub:user.id,role:'authenticated',exp:expires_at}));
  localStorage.setItem(`sb-${ref}-auth-token`,JSON.stringify({access_token:`e30.${payload}.fixture`,refresh_token:'browser-fixture',token_type:'bearer',expires_in:3600,expires_at,user}));
 },{ref:EXPECTED_SUPABASE_PROJECT_REF,user:administratorFixture});
}
/** Call before feature-specific mocks so an unavailable feature doesn't fabricate unavailable authentication. */
export async function fulfillAdministratorIdentity(route:Route){
 const url=new URL(route.request().url());
 let actor='';try{actor=JSON.parse(Buffer.from((route.request().headers().authorization??'').split('.')[1]??'','base64url').toString()).sub;}catch{/* Anonymous or a different fixture. */}
 if(actor!==administratorFixture.id)return false;
 if(url.pathname.endsWith('/auth/v1/user')){await route.fulfill({json:administratorFixture});return true;}
 if(url.pathname.endsWith('/hashibot_profiles')&&url.searchParams.get('id')===`eq.${administratorFixture.id}`){await route.fulfill({json:{...administratorFixture,role:'admin',full_name:'Owner fixture'}});return true;}
 return false;
}
