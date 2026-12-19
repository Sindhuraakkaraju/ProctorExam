// Regression test: work scheduled from INSIDE a transaction (e.g. the report-email timer
// started when an exam is submitted) runs after that transaction has ended. It must not run
// inside whichever transaction now owns the pooled connection — that gave another request a
// stale view and allowed a double evaluation of simultaneous submits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dropTestDatabase, mysqlTestConfig, testDatabaseName } from './helpers.js';
import { createJsonStore } from '../src/db/jsonStore.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const doc = (id) => ({ _id: id, label: id, startYear: 2000, endYear: 2004, active: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });

async function scenario(store, { rollback }) {
  let late;
  await store.transaction(async () => {
    await store.insert('batches', doc('b1'));
    // started inside the transaction, runs after it has committed
    late = new Promise((resolve) => setTimeout(() => store.transaction(() => store.insert('batches', doc('b2'))).then(resolve, resolve), 50));
  });
  // A second transaction holds the (only) connection while the timer fires.
  let seenInside;
  await store.transaction(async () => {
    await store.insert('batches', doc('b3'));
    await sleep(150);
    seenInside = (await store.find('batches')).map((b) => b._id);
    if (rollback) throw new Error('rollback');
  }).catch(() => {});
  await late;
  assert.ok(!seenInside.includes('b2'), 'the late write did not run inside the other transaction');
  const ids = (await store.find('batches')).map((b) => b._id).sort();
  assert.deepEqual(ids, rollback ? ['b1', 'b2'] : ['b1', 'b2', 'b3'], 'the late insert is its own write');
}

test('JSON store: work started inside a finished transaction does not join a later one', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tx-'));
  try { await scenario(createJsonStore(path.join(dir, 'db.json')), { rollback: false }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('MySQL store: work started inside a finished transaction does not use the connection of another transaction', { skip: !process.env.MYSQL_TEST_URL && 'MYSQL_TEST_URL not set' }, async () => {
  const cfg = { ...mysqlTestConfig(testDatabaseName()), connectionLimit: 1 };
  const { createDatabaseIfMissing, createMysqlStore } = await import('../src/db/mysqlStore.js');
  await createDatabaseIfMissing(cfg);
  const store = await createMysqlStore(cfg);
  try { await scenario(store, { rollback: true }); } finally { await store.close(); await dropTestDatabase(cfg); }
});
