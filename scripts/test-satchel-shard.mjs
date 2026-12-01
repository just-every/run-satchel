// Explicit file groups avoid filename-order drift in Node's round-robin shards.
// Run --check after regrouping; every Satchel test file must occur exactly once.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {run} from 'node:test';
import {tap} from 'node:test/reporters';

const shards = JSON.parse(readFileSync('.github/satchel-shards.json', 'utf8'));
assert.equal(shards.length, 8, 'Verify must retain eight shard jobs');
assert.ok(shards.every(files => Array.isArray(files) && files.length > 0), 'Every shard needs files');
const assigned = shards.flat();
assert.ok(assigned.every(file => typeof file === 'string' && /^[a-z0-9-]+\.test\.mjs$/.test(file)), 'Invalid test filename');
assert.equal(new Set(assigned).size, assigned.length, 'A test file appears in more than one shard');
const discovered = readdirSync('tests/satchel').filter(file => file.endsWith('.test.mjs')).sort();
assert.deepEqual([...assigned].sort(), discovered, 'Update satchel-shards.json to cover every test file exactly once');

const budget = JSON.parse(readFileSync('test-budget.json', 'utf8'));
assert.ok(Array.isArray(budget.shards) && budget.shards.length === shards.length &&
  budget.shards.every(count => Number.isInteger(count) && count > 0), 'Record a positive test count for each shard');
const total = budget.shards.reduce((sum, count) => sum + count, 0);
assert.equal(total, budget.count, 'Record the sum of all shard counts in test-budget.json');
assert.ok(Number.isInteger(budget.cap) && total <= budget.cap,
  `Satchel records ${total} tests against a cap of ${budget.cap}`);

const [argument, ...extra] = process.argv.slice(2);
assert.equal(extra.length, 0, 'Usage: node scripts/test-satchel-shard.mjs <1-8|--check>');
if (argument === '--check') {
  console.log(`Satchel shards: ${assigned.length} files, eight groups, no omissions or duplicates`);
  console.log(`Satchel test budget: ${total} recorded tests, cap ${budget.cap}`);
} else {
  assert.match(argument ?? '', /^[1-8]$/, 'Choose a shard from 1 to 8');
  const index = Number(argument) - 1;
  const files = shards[index].map(file => `tests/satchel/${file}`);
  console.log(`Satchel shard ${argument}/8: ${files.length} files, two file workers`);
  const results = run({files, concurrency: 2});
  results.on('test:summary', ({file, counts, success}) => {
    if (file) return;
    if (!success) process.exitCode = 1;
    if (counts.tests !== budget.shards[index]) {
      console.error(`Shard ${argument} ran ${counts.tests} tests. Update its recorded count (${budget.shards[index]}) in test-budget.json.`);
      process.exitCode = 1;
    }
  });
  results.compose(tap).pipe(process.stdout);
}
