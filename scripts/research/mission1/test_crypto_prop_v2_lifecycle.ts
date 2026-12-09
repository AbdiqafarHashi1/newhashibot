import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {
  additionalStopBudget,
  mayRequestModeledReward,
  modeledRewardDebit,
} from './cell47-funded-lifecycle-preview.ts';

interface Expected<Arguments extends number[]> {
  arguments: Arguments;
  expected: number;
}

const fixtures = JSON.parse(readFileSync(new URL(
  '../../../docs/research/crypto-prop-v2-lifecycle-20261209/FUNDED_PARITY.json', import.meta.url,
), 'utf8')) as {
  eligibility: {now: number; anchor: number; entryDays: number[]; expected: boolean}[];
  debit: Expected<[number, number, number, number, number, number]>[];
  stopBudget: Expected<[number, number, number]>[];
};

test('eligibility uses distinct entry days or elapsed calendar days', () => {
  for (const row of fixtures.eligibility) {
    assert.equal(mayRequestModeledReward(row.now, row.anchor, row.entryDays), row.expected);
  }
});

test('modeled debit requires booked and liquidatable net returns and keeps the reserve', () => {
  for (const row of fixtures.debit) {
    assert.ok(Math.abs(modeledRewardDebit(...row.arguments) - row.expected) < 1e-7);
  }
});

test('committed stop liability cannot increase incremental risk', () => {
  for (const row of fixtures.stopBudget) {
    assert.ok(Math.abs(additionalStopBudget(...row.arguments) - row.expected) < 1e-7);
  }
});
