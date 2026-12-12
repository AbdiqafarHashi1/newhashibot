import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(path, 'utf8');
const app = read('src/App.tsx');
const vip = read('src/pages/public/Vip.tsx');
const free = read('src/pages/public/Free.tsx');
const pricing = read('src/pages/public/Pricing.tsx');
const manual = read('src/lib/manualMpesa.ts');
const manualUi = read('src/components/commerce/ManualMpesaCheckout.tsx');
const configured = read('src/components/commerce/ConfiguredCheckoutOptions.tsx');
const env = read('.env.example');

assert.match(app, /path="\/pricing"[^\n]*<Pricing/);
assert.match(app, /path="\/vip"/); assert.match(app, /path="\/free"/);
assert.match(vip, /ManualMpesaCheckout/);
assert.match(pricing, /ManualMpesaCheckout/);
assert.doesNotMatch(pricing, /8500|12500|submitManualMpesaRequest|VITE_MPESA_MERCHANT_NUMBER/);
assert.match(manual, /rpc\('submit_manual_mpesa_payment'/);
assert.doesNotMatch(manual, /from\('access_requests'\)\.insert/);
assert.match(manualUi, /Awaiting owner verification; no access has been granted/);
assert.match(configured, /\.eq\('configured',true\)/);
assert.match(configured, /MpesaCheckout/); assert.match(configured, /WhopCheckout/);
assert.match(free, /Permanent free community/i);
assert.match(free, /functions\.invoke\('free-enrollment'/);
assert.doesNotMatch(free, /functions\.invoke\('commerce-checkout'|submitManualPayment/);
assert.doesNotMatch(env, /VITE_WHOP_(API|WEBHOOK)/);
console.log('commerce foundation checks passed');
