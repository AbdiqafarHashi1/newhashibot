import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const exporter = resolve('scripts/hosting/prepare-bolt-deployment.mjs');
const sync = resolve('scripts/hosting/sync-bolt-release.mjs');
const env = { ...process.env, GIT_AUTHOR_NAME: 'Release test', GIT_AUTHOR_EMAIL: 'release@example.invalid',
  GIT_COMMITTER_NAME: 'Release test', GIT_COMMITTER_EMAIL: 'release@example.invalid' };
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'hashibot-bolt-test-'));
  const repo = join(root, 'repo');
  const remote = join(root, 'remote.git');
  mkdirSync(repo);
  const git = (...args) => execFileSync('git', args, { cwd: repo, env, stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();
  git('init', '--bare', remote);
  git('init', '-b', 'main');
  git('remote', 'add', 'origin', remote);
  mkdirSync(join(repo, 'src'));
  mkdirSync(join(repo, 'docs/research'), { recursive: true });
  writeFileSync(join(repo, 'src/app.ts'), 'export const version = 1;\n');
  writeFileSync(join(repo, 'docs/research/ledger.json.gz'), 'original research bytes');
  writeFileSync(join(repo, 'docs/research/summary.json'), '{"preserved":true}\n');
  git('add', '.'); git('commit', '-m', 'canonical source'); git('push', 'origin', 'main');
  const exportAt = (sha, name) => {
    const output = join(root, name);
    execFileSync(process.execPath, [exporter, '--source', sha, '--output', output], { cwd: repo, env });
    return output;
  };
  const run = (sha, output) => JSON.parse(execFileSync(process.execPath,
    [sync, '--source', sha, '--snapshot', output, '--push'], { cwd: repo, env, stdio: ['pipe', 'pipe', 'pipe'] }).toString());
  return { root, repo, git, exportAt, run };
}

test('stable deployment branch advances with exact app parity and retains research on canonical main', () => {
  const f = fixture();
  try {
    const firstSource = f.git('rev-parse', 'HEAD');
    const first = f.run(firstSource, f.exportAt(firstSource, 'first'));
    assert.equal(first.published, false);
    assert.equal(first.status, 'SOURCE_SYNCED_PUBLISH_REQUIRED');
    assert.equal(f.git('show', `${first.commit}:src/app.ts`), f.git('show', `${firstSource}:src/app.ts`));
    assert.throws(() => f.git('show', `${first.commit}:docs/research/ledger.json.gz`));
    assert.equal(f.git('show', 'main:docs/research/ledger.json.gz'), 'original research bytes');
    assert.equal(f.git('show', `${first.commit}:docs/research/summary.json`), '{"preserved":true}');
    writeFileSync(join(f.repo, 'src/app.ts'), 'export const version = 2;\n');
    f.git('add', '.'); f.git('commit', '-m', 'reviewed update'); f.git('push', 'origin', 'main');
    const source = f.git('rev-parse', 'HEAD');
    const output = f.exportAt(source, 'second');
    const second = f.run(source, output);
    f.git('merge-base', '--is-ancestor', first.commit, second.commit);
    assert.equal(f.git('show', `${second.commit}:src/app.ts`), 'export const version = 2;');
    assert.equal(f.run(source, output).status, 'SOURCE_ALREADY_CURRENT');
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('refuses to overwrite an intervening Bolt project edit', () => {
  const f = fixture();
  try {
    const source = f.git('rev-parse', 'HEAD');
    const output = f.exportAt(source, 'source');
    const deployment = f.run(source, output);
    f.git('switch', '--detach', deployment.commit);
    writeFileSync(join(f.repo, 'src/app.ts'), 'export const ownerEdit = true;\n');
    f.git('add', '.'); f.git('commit', '-m', 'owner edit in Bolt');
    const ownerEdit = f.git('rev-parse', 'HEAD');
    f.git('push', 'origin', `${ownerEdit}:refs/heads/deploy/bolt-current`);
    f.git('switch', 'main');
    assert.throws(() => f.run(source, output), /Bolt branch has source edits/);
    assert.equal(f.git('ls-remote', 'origin', 'refs/heads/deploy/bolt-current').split(/\s+/)[0], ownerEdit);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test('refuses an obsolete release when canonical main advances and rejects tampered provenance', () => {
  const f = fixture();
  try {
    const source = f.git('rev-parse', 'HEAD');
    const output = f.exportAt(source, 'source');
    const prior = f.run(source, output);
    writeFileSync(join(f.repo, 'src/app.ts'), 'export const version = 3;\n');
    f.git('add', '.'); f.git('commit', '-m', 'newer canonical update'); f.git('push', 'origin', 'main');
    assert.throws(() => f.run(source, output), /Main advanced/);
    assert.equal(f.git('ls-remote', 'origin', 'refs/heads/deploy/bolt-current').split(/\s+/)[0], prior.commit);
    const markerPath = join(output, 'public/hashibot-release.json');
    const marker = JSON.parse(readFileSync(markerPath, 'utf8'));
    marker.sourceCommit = f.git('rev-parse', 'HEAD');
    writeFileSync(markerPath, JSON.stringify(marker));
    assert.throws(() => f.run(source, output), /Deployment provenance does not match/);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
