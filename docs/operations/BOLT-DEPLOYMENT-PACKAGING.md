# Bolt deployment packaging

Bolt limits the combined project files to 100 MB. HashiBot keeps reproducible
research archives in GitHub, so the complete research repository exceeds that
hosting limit. The browser application does not import these compressed archives;
its research JSON summaries and generated data remain part of the application.

Official documentation:

- https://support.bolt.new/troubleshooting/publish-issues
- https://support.bolt.new/integrations/git

`.bolt/ignore` is not a documented deployment exclusion. Do not remove files in
Bolt while its selected branch is `main`: Bolt automatically commits working
changes to the selected GitHub branch.

## Prepare an exact release snapshot

Start from the reviewed canonical release commit. Run:

```bash
node scripts/hosting/prepare-bolt-deployment.mjs --source FULL_RELEASE_SHA --output .tmp/bolt-release
```

The output directory must not exist. The exporter reads Git objects, omits only
compressed research archives (`docs/research/**/*.json.gz`, `**/*.tar.gz`, and
`**/*.zip`), and verifies every retained file against its original Git blob.
It retains all code, tests, migrations, CSVs, JSON summaries, licenses, and public
assets. It never changes the source working tree, Git index, or branch.

The generated `docs/operations/bolt-deployment-manifest.json` records the source
commit, tree, excluded paths and blob identities, sizes, and the GitHub recovery
location. Failures leave the requested output directory absent. An export from a
previous deployment snapshot is rejected, preventing research omissions from
silently becoming the canonical source.
The generated `public/hashibot-release.json` exposes only the reviewed source
commit/tree and manifest checksum. It provides an exact release receipt at
`/hashibot-release.json` without adding controls or text to product screens.

## Validate and publish

1. Build canonical source and the staged directory with the same dependencies and
   public frontend environment values using `npm run build:web`.
2. Compare the built files by relative path and SHA-256. They must be identical
   except for the expected additional `hashibot-release.json` source receipt.
   If an archive is needed by a new runtime feature, retain it and adjust the
   narrow packaging rule rather than remove that feature.
3. The `Synchronize Bolt production source` workflow runs on each `main` push.
   It builds and compares both source forms, then advances the stable
   `deploy/bolt-production` branch with the staged snapshot. Its commit retains
   both the previous deployment and canonical release as parents, so updates
   preserve history and require no force push. Only archive omissions and the
   two generated provenance files differ from canonical source. A superseded
   main event cannot replace a newer queued release.
4. Switch the existing Bolt project to this deployment branch, verify the source
   version and environment, then publish. This preserves the existing project,
   domain, and hosting settings.
5. Verify the published domain's release assets and essential routes. Leave the
   deployment branch identifiable in Bolt so the next worker can reproduce it.

**Never merge a `deploy/bolt-*` branch into `main`.** Research work and application
changes continue on canonical `main`; each release gets a fresh deployment
snapshot. The omitted files remain in `main` and in the deployment commit's
parent history. To restore an archive, use its source commit and path from the
manifest, not a placeholder or a rerun of the research.

## Source synchronization and live publication

Keep the existing Bolt project on `deploy/bolt-production`. The workflow above
updates that branch automatically; Bolt checks its selected GitHub branch for
changes. Bolt still requires publishing from its Publish menu before those
changes appear on the live site. Do that during every authorized release and
verify the source marker on `hashibot.app`. A green source-sync workflow alone
is not a production publication receipt. The release checklist in `AGENTS.md`
also requires the affected backend and existing Netlify mirror to be verified.

Treat this branch as generated deployment source. Make application edits in a
branch from canonical main. If someone edits code in Bolt on the generated
branch, the next synchronization detects the independent edits and stops before
replacing them. Preserve and merge those changes into main, then regenerate the
deployment snapshot; do not discard a user's Bolt edits to clear that check.

Official distinction between project updates and live-site publication:
https://support.bolt.new/collaboration/collaborate

Local validation builds may use fixture environment values. Such builds are
verification evidence only and must never be uploaded to production. Let Bolt
build the reviewed source with its existing production frontend configuration.
