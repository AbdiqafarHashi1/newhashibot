#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

const snapshot = resolve(process.argv[2] ?? '');
if (!process.argv[2] || !existsSync(join(snapshot, 'public/hashibot-release.json'))) {
  throw new Error('Supply an exported Bolt snapshot directory.');
}
if (!existsSync(join(snapshot, 'node_modules'))) symlinkSync(resolve('node_modules'), join(snapshot, 'node_modules'), 'dir');
for (const cwd of [process.cwd(), snapshot]) execFileSync('npm', ['run', 'build:web'], { cwd, stdio: 'inherit' });
const hashes = (directory, prefix = '') => Object.fromEntries(readdirSync(join(directory, prefix), { withFileTypes: true })
  .flatMap((entry) => {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? Object.entries(hashes(directory, path))
      : [[path, createHash('sha256').update(readFileSync(join(directory, path))).digest('hex')]];
  }));
const canonical = hashes(resolve('dist'));
const packaged = hashes(join(snapshot, 'dist'));
if (canonical['hashibot-release.json']) throw new Error('Canonical build unexpectedly contains deployment provenance.');
delete packaged['hashibot-release.json'];
const keys = [...new Set([...Object.keys(canonical), ...Object.keys(packaged)])].sort();
const differences = keys.filter((key) => canonical[key] !== packaged[key]);
if (differences.length) throw new Error(`Bolt application assets differ: ${differences.join(', ')}`);
console.log(JSON.stringify({ status: 'BUILD_PARITY_VERIFIED', identicalAssets: keys.length, productionArtifact: false }));
