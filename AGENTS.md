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

## HashiBot production releases

The owner uses `https://hashibot.app`, hosted in the existing Bolt project
`https://bolt.new/~/sb1-dmpz5iwa`. Every authorized production update includes
that actual domain. Follow `docs/operations/BOLT-DEPLOYMENT-PACKAGING.md`: keep
Bolt on `deploy/bolt-current`, publish the reviewed release, then verify the
domain's release receipt and changed routes. A merged PR, backend deployment,
Netlify mirror or Bolt GitHub sync alone is not a completed website release.
Never merge a generated `deploy/bolt-*` branch into canonical `main`.
