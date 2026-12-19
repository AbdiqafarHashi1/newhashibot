# Mission 1 continuation

For HashiBot Mission 1 strategy work, read these before research or edits:

1. `docs/missions/MISSION-1-STATUS.md`
2. `docs/research/EXPERIMENT-REGISTRY.md`
3. The relevant experiment's protocol, findings and results linked there.

Continue on the consolidated Mission 1 branch and PR named in the checkpoint.
Do not regenerate the saved 1,159-trade ledger, repeat unchanged experiments,
download data that can be restored, or tune against a final holdout. Record any
necessary repeat and its reason. Research account simulations are not provider
execution, production Account Brain parity, or commercial qualification.

Before stopping a worker, save code and reproducible evidence, update both files,
commit and push, and write exact next-worker instructions. Use targeted tests;
do not run unrelated/full-repository suites. No paid/live activation is authorized
by strategy research. Prefer fewer qualified strategies to preserving a count.

These instructions concern Mission 1 and do not restart older missions or
override the owner's latest instructions.

## Production releases

The owner's production domain is `https://hashibot.app`, hosted by the existing
Bolt project. A release is complete only after the affected Supabase functions
and migrations, the Netlify mirror, and that Bolt domain have been verified.
Publishing only GitHub or `hashibot.netlify.app` is incomplete.

Use the canonical `main` release. The `Synchronize Bolt production source`
workflow generates the bounded source snapshot on `deploy/bolt-production`
after each main update; keep the existing Bolt project on that branch. Follow
`docs/operations/BOLT-DEPLOYMENT-PACKAGING.md`, publish the Bolt update, and
verify `/hashibot-release.json` identifies the exact canonical release commit.
GitHub synchronization alone does not publish the live Bolt website. Never merge
the deployment snapshot branch into main, and never remove research archives
from canonical main to meet the hosting size limit.
