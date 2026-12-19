#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Refresh one stable Bolt source branch. This does NOT publish the hosted site.
// Never force-push: an intervening Bolt edit must be reconciled on main first.
const args = process.argv.slice(2);
if (args.length < 4 || args.length > 5 || args[0] !== '--source' || args[2] !== '--snapshot'
  || (args[4] && args[4] !== '--push') || !/^[a-f0-9]{40}$/.test(args[1])) {
  throw new Error('Usage: node scripts/hosting/sync-bolt-release.mjs --source <40-character-commit> --snapshot <export-directory> [--push]');
}
const shouldPush = args[4] === '--push';
const source = args[1];
const snapshot = resolve(args[3]);
const remote = 'origin';
const branch = 'deploy/bolt-current';
const manifestPath = 'docs/operations/bolt-deployment-manifest.json';
const markerPath = 'public/hashibot-release.json';
const git = (...values) => execFileSync('git', values, { maxBuffer: 16 * 1024 * 1024 }).toString();
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const isArchive = (path) => path.startsWith('docs/research/') && /\.(?:json\.gz|tar\.gz|zip)$/.test(path);
const canonical = (value) => {
  if (!/^[a-f0-9]{40}$/.test(value) || git('rev-parse', '--verify', `${value}^{commit}`).trim() !== value) {
    throw new Error('Invalid canonical source commit.');
  }
  return git('ls-tree', '-r', '-l', '-z', value).split('\0').filter(Boolean).map((line) => {
    const match = line.match(/^(\d+) (\S+) ([a-f0-9]+)\s+(\d+|-)\t([\s\S]+)$/);
    if (!match || match[2] !== 'blob') throw new Error('Unsupported canonical source entry.');
    return { path: match[5], blob: match[3], bytes: Number(match[4]), mode: match[1] };
  });
};

function expectedTree(commit, manifestText, markerText) {
  const manifest = JSON.parse(manifestText);
  const marker = JSON.parse(markerText);
  const entries = canonical(commit);
  if (entries.some(({ path }) => path === manifestPath || path === markerPath)) {
    throw new Error('Canonical source cannot itself be a deployment snapshot.');
  }
  const excluded = entries.filter(({ path }) => isArchive(path));
  const sourceTree = git('rev-parse', `${commit}^{tree}`).trim();
  if (manifest.schema !== 'hashibot-bolt-deployment/v1' || marker.schema !== manifest.schema
    || manifest.sourceCommit !== commit || marker.sourceCommit !== commit
    || manifest.sourceTree !== sourceTree || marker.sourceTree !== sourceTree
    || marker.deploymentManifestSha256 !== sha256(manifestText)
    || JSON.stringify(manifest.excluded) !== JSON.stringify(excluded)) {
    throw new Error('Deployment provenance does not match canonical source.');
  }
  const temporary = mkdtempSync(join(tmpdir(), 'hashibot-bolt-index-'));
  const env = { ...process.env, GIT_INDEX_FILE: join(temporary, 'index') };
  const indexed = (...values) => execFileSync('git', values, { env, maxBuffer: 16 * 1024 * 1024 }).toString();
  try {
    indexed('read-tree', commit);
    if (excluded.length) {
      execFileSync('git', ['update-index', '--force-remove', '-z', '--stdin'], {
        env, input: `${excluded.map(({ path }) => path).join('\0')}\0`,
      });
    }
    for (const [path, contents] of [[manifestPath, manifestText], [markerPath, markerText]]) {
      const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { input: contents }).toString().trim();
      indexed('update-index', '--add', '--cacheinfo', '100644', blob, path);
    }
    return indexed('write-tree').trim();
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

const manifestText = readFileSync(join(snapshot, manifestPath), 'utf8');
const markerText = readFileSync(join(snapshot, markerPath), 'utf8');
const tree = expectedTree(source, manifestText, markerText);
const assertCurrentMain = () => {
  const currentMain = git('ls-remote', remote, 'refs/heads/main').trim().split(/\s+/)[0];
  if (currentMain !== source) throw new Error('Main advanced while preparing this release. A newer workflow must publish its source.');
};
if (shouldPush) assertCurrentMain();
const remoteLine = git('ls-remote', remote, `refs/heads/${branch}`).trim();
const prior = remoteLine ? remoteLine.split(/\s+/)[0] : null;
if (prior) {
  git('fetch', '--quiet', '--no-tags', remote, prior);
  const priorManifest = git('show', `${prior}:${manifestPath}`);
  const priorMarker = git('show', `${prior}:${markerPath}`);
  const priorSource = JSON.parse(priorMarker).sourceCommit;
  if (expectedTree(priorSource, priorManifest, priorMarker) !== git('rev-parse', `${prior}^{tree}`).trim()) {
    throw new Error('Bolt branch has source edits. Reconcile them on main before the next release; nothing was overwritten.');
  }
  git('merge-base', '--is-ancestor', priorSource, source);
  if (tree === git('rev-parse', `${prior}^{tree}`).trim()) {
    console.log(JSON.stringify({ status: 'SOURCE_ALREADY_CURRENT', source, branch, commit: prior, published: false }));
    process.exit(0);
  }
}
const parents = ['-p', source, ...(prior && prior !== source ? ['-p', prior] : [])];
const commit = git('commit-tree', tree, ...parents, '-m', `Prepare Bolt source for ${source}\n\nCanonical source: ${source}\nPublish and verify hashibot.app before marking the release complete.`).trim();
if (shouldPush) {
  assertCurrentMain();
  const current = git('ls-remote', remote, `refs/heads/${branch}`).trim();
  if (current !== remoteLine) throw new Error('Bolt branch changed while preparing this release. Nothing was overwritten.');
  // The prior deployment is a parent, so a normal push is sufficient. A race
  // after the check is rejected by Git; do not add --force or --force-with-lease.
  git('push', remote, `${commit}:refs/heads/${branch}`);
}
console.log(JSON.stringify({ status: shouldPush ? 'SOURCE_SYNCED_PUBLISH_REQUIRED' : 'PREPARED_ONLY',
  source, sourceTree: git('rev-parse', `${source}^{tree}`).trim(), branch, commit, tree, published: false }));
