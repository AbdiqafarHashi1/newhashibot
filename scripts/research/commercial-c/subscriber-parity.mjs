import { createInterface } from 'node:readline';
import { forexConfirmationPlan, runForexVipSubscriber } from '../../../supabase/functions/_shared/vip-forex-subscriber.ts';

const input = createInterface({input:process.stdin, crlfDelay:Infinity});
for await (const line of input) {
  const {plan: existing, confirmation, ticks, asOf} = JSON.parse(line);
  const plan = confirmation ? forexConfirmationPlan(confirmation, 'exness_raw_spread', 'Exness Raw Spread') : existing;
  const feed = {symbol:plan.symbol, source:plan.source, feed_id:plan.feed_id, from_ms:plan.confirmed_ms,
    ticks:ticks.map(([at,bid,ask]) => ({at,bid,ask}))};
  const arms = {};
  for (const [name,delay,costs] of [['0',0,'base'],['5',5,'base'],['15',15,'base'],['5_stress',5,'stress'],['15_stress',15,'stress']]) {
    arms[name] = runForexVipSubscriber(plan, {receipt_ms:plan.confirmed_ms,delay_minutes:delay,costs}, feed, asOf);
  }
  console.log(JSON.stringify(arms));
}
