export const EDUCATION_VERSION = 'academy/2026-12-13';
export const SIGNAL_LESSONS = [
 ['position-risk', 'Why oversized risk damages an account', 'A high win rate does not protect an oversized position. In a hypothetical sequence of ten losses, risking 10% of the remaining balance each time leaves about 34.9%; risking 1% leaves about 90.4%, before costs. Decide your loss budget before entering. These are teaching examples, not HashiBot results.'],
 ['recovery', 'Recovery mathematics', 'A 20% account loss needs a 25% gain to recover. A 50% loss needs a 100% gain. Increasing size because you want to recover quickly also increases what the next mistake can cost. Review your plan before placing the next trade.'],
 ['margin', 'Margin is not a risk budget', 'The margin needed to open a position differs from the loss you plan to accept. Start with your chosen loss budget, entry and invalidation, then calculate size using the instrument’s actual contract rules. Leave room for trading costs and execution differences.'],
 ['correlation', 'Several trades can express one view', 'Three positions each carrying 0.5% planned stop risk total 1.5% before costs and gaps. Different symbols do not guarantee independent exposure. Check whether the positions all depend on the same broad market move.'],
 ['watch', 'Watch does not mean enter', 'A watchlist highlights a condition worth monitoring. A conditional setup still needs its stated confirmation. Check the message state and expiry before acting. An old watch should not become an entry simply because the market is moving quickly.'],
 ['chasing', 'Missing a move is allowed', 'If price has already left the published entry area, your risk-to-target relationship has changed. Recheck the conditions instead of treating the old plan as current. Every alert does not require a position.'],
 ['invalidation', 'Protect the original invalidation', 'Invalidation explains when the original idea no longer applies. Moving a stop farther away after entry changes the risk you accepted. Check the strategy’s published management plan before making any adjustment.'],
 ['tp1', 'Understand TP1', '“TP1 reached” reports an observed reference price. Check your own fill and the original partial-close or management instructions. It does not prove that your broker executed a partial close or moved your stop.'],
 ['news', 'News and execution', 'Around an important scheduled release, review its verified time and your plan before entering. Reference prices and executable broker prices can differ. Use the provider’s actual order and protection rules; a planned stop price does not promise a particular fill.'],
 ['after-loss', 'After a loss', 'Before the next entry, check whether the last loss came from a valid setup, an execution mistake or a broken rule. Changing size in anger does not improve the next setup’s evidence. Return to the plan you chose while calm.'],
 ['waiting', 'Useful analysis can end with waiting', 'No confirmed setup is a valid observation. A professional process can explain the structure and what confirmation is missing without manufacturing a trade. An active channel does not require keeping an account continuously invested.'],
 ['journal', 'Review the whole record', 'Keep entries, stops, targets, expired ideas and skipped opportunities in your journal. A collection of successful screenshots cannot explain the full result. Review the decisions and costs as well as the attractive outcomes.'],
 ['management', 'Management depends on the strategy', 'A two-target setup and a trailing-exit setup have different management rules. Do not assume every TP1 message means the same stop adjustment or remaining target. Follow the plan attached to that original reference.'],
 ['confidence', 'Confidence needs a definition', 'A model’s confident language is not a measured probability of profit. Look for evidence, conditions that would support the view and what would invalidate it. Any published win statistic needs a defined sample and complete outcome records.'],
] as const;

export const CHANNEL_WELCOME = [
 'Welcome to HashiBot',
 'Watch: a condition to monitor. Confirmed setup: follow the original entry conditions and deadline. TP/stop update: a recorded price observation linked to its original plan.',
 'Choose your own position size and loss limit. Reference prices are not customer fills. Two-target and trailing strategies have different management rules.',
 'Market analysis explains evidence and scenarios; it can conclude that waiting is appropriate. Education examples are hypothetical.',
 'Account, plan and Telegram access: https://hashibot.app/app/dashboard',
].join('\n\n');
