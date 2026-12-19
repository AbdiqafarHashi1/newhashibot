#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Export a publishable snapshot without changing the source branch, index or files.
// Research archives remain available at the exact source commit in GitHub.
const args = process.argv.slice(2);
if (args.length !== 4 || args[0] !== '--source' || args[2] !== '--output') {
  throw new Error('Usage: node scripts/hosting/prepare-bolt-deployment.mjs --source <commit> --output <new-directory>');
}
const output = resolve(args[3]);
if (existsSync(output)) throw new Error(`Output already exists: ${output}`);
if (!/^[a-f0-9]{40}$/.test(args[1])) throw new Error('Source must be an exact reviewed 40-character Git commit.');
const git = (...values) => execFileSync('git', values, { maxBuffer: 16 * 1024 * 1024 });
const sourceCommit = git('rev-parse', '--verify', `${args[1]}^{commit}`).toString().trim();
const sourceTree = git('rev-parse', `${sourceCommit}^{tree}`).toString().trim();
const entries = git('ls-tree', '-r', '-l', '-z', sourceCommit).toString().split('\0').filter(Boolean).map((line) => {
  const match = line.match(/^(\d+) (\S+) ([a-f0-9]+)\s+(\d+|-)\t([\s\S]+)$/);
  if (!match || match[2] !== 'blob') throw new Error(`Unsupported Git tree entry: ${line.slice(0,180)}`);
  return { path: match[5], blob: match[3], bytes: Number(match[4]), mode: match[1] };
});
const isResearchArchive = (path) => path.startsWith('docs/research/') && /\.(?:json\.gz|tar\.gz|zip)$/.test(path);
const excluded = entries.filter((file) => isResearchArchive(file.path));
const retained = entries.filter((file) => !isResearchArchive(file.path));
const total = (files) => files.reduce((sum, file) => sum + file.bytes, 0);
const manifestPath = 'docs/operations/bolt-deployment-manifest.json';
const markerPath = 'public/hashibot-release.json';
if (entries.some((file) => file.path === manifestPath || file.path === markerPath)) {
  throw new Error('Source already contains a deployment manifest. Export canonical main, never a prior deployment branch.');
}

// Fail closed if an excluded archive becomes a direct runtime dependency.
// A build comparison is still required for dynamic references; see the runbook.
const runtimeFiles = retained.filter((file) =>
  (/^(?:src|server|supabase\/functions)\//.test(file.path) && /\.(?:[cm]?[jt]sx?|html)$/.test(file.path))
  || /^(?:server\.[cm]?[jt]s|(?:vite|esbuild|rollup|webpack)\.config\.[cm]?[jt]s|package\.json)$/.test(file.path));
const manifest = {
  schema: 'hashibot-bolt-deployment/v1',
  sourceCommit,
  sourceTree,
  purpose: 'Bolt hosting source snapshot; never merge archive omissions back into main.',
  archiveRecovery: `https://github.com/AbdiqafarHashi1/newhashibot/tree/${sourceCommit}/docs/research`,
  omissionRule: 'Only docs/research/**/*.json.gz, **/*.tar.gz and **/*.zip; summaries, CSVs, licenses and all public files retained.',
  sourceBytes: total(entries),
  retainedSourceBytes: total(retained),
  excludedBytes: total(excluded),
  retainedFileCount: retained.length,
  excluded,
};
const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
const marker = `${JSON.stringify({ schema: manifest.schema, sourceCommit, sourceTree,
  deploymentManifestSha256: createHash('sha256').update(serialized).digest('hex') }, null, 2)}\n`;
const stagedBytes = total(retained) + Buffer.byteLength(serialized) + Buffer.byteLength(marker);
if (stagedBytes >= 100_000_000) throw new Error(`Still above Bolt's 100 MB limit: ${stagedBytes} bytes. Review packaging; do not remove features.`);
mkdirSync(dirname(output), { recursive: true });
const temporary = mkdtempSync(join(dirname(output), '.bolt-export-'));
try {
  const archive = join(temporary, 'source.tar');
  const staged = join(temporary, 'project');
  mkdirSync(staged);
  execFileSync('git', ['archive', '--format=tar', '--output', archive, sourceCommit]);
  execFileSync('tar', ['-xf', archive, '-C', staged,
    '--exclude=docs/research/*.json.gz', '--exclude=docs/research/*.tar.gz', '--exclude=docs/research/*.zip']);
  // Verify actual files against their source blobs; no rewrites or placeholder data.
  for (const file of retained) {
    const target = resolve(staged, file.path);
    if (!target.startsWith(`${staged}/`)) throw new Error(`Unsafe path: ${file.path}`);
    const contents = file.mode === '120000' ? Buffer.from(readlinkSync(target)) : readFileSync(target);
    const actual = createHash('sha1').update(`blob ${contents.length}\0`).update(contents).digest('hex');
    if (actual !== file.blob) throw new Error(`Source parity failed: ${file.path}`);
  }
  for (const file of excluded) {
    if (existsSync(join(staged, file.path))) throw new Error(`Archive unexpectedly retained: ${file.path}`);
  }
  for (const file of runtimeFiles) {
    const text = readFileSync(join(staged, file.path), 'utf8');
    if (/(?:import|require|fetch|new\s+URL)[^;\n]*docs\/research\/[^;\n]*\.(?:json\.gz|tar\.gz|zip)/.test(text)) {
      throw new Error(`Review the research archive dependency in ${file.path} before packaging.`);
    }
  }
  mkdirSync(dirname(join(staged, manifestPath)), { recursive: true });
  mkdirSync(dirname(join(staged, markerPath)), { recursive: true });
  writeFileSync(join(staged, manifestPath), serialized);
  writeFileSync(join(staged, markerPath), marker);
  renameSync(staged, output);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
console.log(JSON.stringify({ output, sourceCommit, sourceTree, sourceBytes: total(entries), stagedBytes,
  excludedBytes: total(excluded), excludedFiles: excluded.length, retainedFiles: retained.length, manifestPath, markerPath }, null, 2));
