// MySQL schema and data-access layer.
//  - database/schema.sql must match the schema definition (always checked).
//  - With MYSQL_TEST_URL: the store is exercised against a real MySQL server
//    (filters, types, JSON, keys, foreign keys, transactions).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schemaSql, TABLES } from '../src/db/mysqlSchema.js';
import { dropTestDatabase, mysqlTestConfig, testDatabaseName } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('database/schema.sql is up to date (regenerate with npm run db:schema)', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'database/schema.sql'), 'utf8'), schemaSql());
});

test('every table has a primary key, and relationships point at existing tables', () => {
  for (const d of Object.values(TABLES)) {
    for (const fk of d.foreignKeys || []) {
      assert.ok(TABLES[fk.ref], `${d.table} -> ${fk.ref}`);
      assert.ok(d.byField[fk.field], `${d.table}.${fk.field} declared`);
    }
    assert.ok(!d.byField._id && !d.byField.id, 'id is the primary key, not a regular column');
  }
});

test('MySQL store against a real server', { skip: !process.env.MYSQL_TEST_URL && 'set MYSQL_TEST_URL to run against a MySQL server' }, async (t) => {
  const cfg = mysqlTestConfig(testDatabaseName());
  const { createDatabaseIfMissing, createMysqlStore } = await import('../src/db/mysqlStore.js');
  assert.equal(await createDatabaseIfMissing(cfg), true);
  assert.equal(await createDatabaseIfMissing(cfg), false, 'second call keeps the existing database');
  const s = await createMysqlStore(cfg);
  const again = await createMysqlStore(cfg); // creating tables twice is harmless
  await again.close();
  const now = new Date().toISOString();

  await t.test('insert / find / types round-trip', async () => {
    await s.insert('users', { _id: 'u1', name: 'Asha', username: 'asha', usernameKey: 'asha', role: 'student', passwordHash: 'h', createdAt: now, studentId: null, custom: { deep: [1, 'x'] } });
    await s.insert('users', { _id: 'u2', name: 'Bala', username: 'bala', usernameKey: 'bala', role: 'admin', passwordHash: 'h', createdAt: now, status: 'pending', statusHistory: [{ status: 'pending', at: now }] });
    const u1 = await s.findOne('users', { _id: 'u1' });
    assert.deepEqual(u1, { _id: 'u1', name: 'Asha', username: 'asha', usernameKey: 'asha', role: 'student', passwordHash: 'h', createdAt: now, custom: { deep: [1, 'x'] } });
    assert.deepEqual((await s.findOne('users', { _id: 'u2' })).statusHistory, [{ status: 'pending', at: now }]);
    assert.equal(await s.findOne('users', { _id: 'missing' }), null);
  });

  await t.test('filters: equality, null, $in, $ne, extra fields', async () => {
    assert.equal(await s.count('users', { role: 'admin', status: 'pending' }), 1);
    assert.deepEqual((await s.find('users', { status: { $ne: 'pending' } })).map((u) => u._id), ['u1'], '$ne includes NULL');
    assert.deepEqual((await s.find('users', { status: null })).map((u) => u._id), ['u1']);
    assert.deepEqual((await s.find('users', { _id: { $in: ['u2', 'nope'] } })).map((u) => u._id), ['u2']);
    assert.deepEqual(await s.find('users', { _id: { $in: [] } }), []);
    assert.equal((await s.find('users', { custom: { $ne: null } })).length, 1);
    assert.equal(await s.count('users', { usernameKey: 'ASHA' }), 0, 'binary collation: exact match like MongoDB');
    assert.equal(await s.count('users', { name: "x' OR '1'='1" }), 0, 'values are bound parameters');
  });

  await t.test('update ($set semantics), booleans and JSON', async () => {
    const u = await s.update('users', 'u1', { name: 'Asha K', custom: undefined, extraFlag: true });
    assert.equal(u.name, 'Asha K');
    assert.equal(u.custom, undefined);
    assert.equal(u.extraFlag, true);
    assert.ok(await s.update('users', 'u1', { name: 'Asha K' }), 'unchanged values still return the document');
    assert.equal(await s.update('users', 'missing', { name: 'x' }), null);
    await s.insert('exams', { _id: 'e1', title: 'DBMS', createdBy: 'u2', createdAt: now, requireMedia: true, aiCodeFeedback: false, vision: { enabled: true, minPhoneConfidence: 0.45 }, scheduledAt: null });
    const e = await s.findOne('exams', { _id: 'e1' });
    assert.equal(e.requireMedia, true);
    assert.equal(e.aiCodeFeedback, false);
    assert.deepEqual(e.vision, { enabled: true, minPhoneConfidence: 0.45 });
    assert.equal(e.scheduledAt, undefined);
  });

  await t.test('sorting, limits and insertion order', async () => {
    await s.insertMany('questions', [
      { _id: 'q2', examId: 'e1', order: 1, type: 'mcq', options: ['a', 'b'], correctAnswer: 1, marks: 2 },
      { _id: 'q1', examId: 'e1', order: 0, type: 'coding', hiddenTests: [{ input: '1', output: '2' }], timeLimitSec: 2.5 },
    ]);
    assert.deepEqual((await s.find('questions', { examId: 'e1' }, { sort: { order: 1 } })).map((q) => q._id), ['q1', 'q2']);
    assert.deepEqual((await s.find('questions', { examId: 'e1' }, { sort: { order: -1 }, limit: 1 })).map((q) => q._id), ['q2']);
    assert.deepEqual((await s.find('questions', { examId: 'e1' })).map((q) => q._id), ['q2', 'q1'], 'unsorted = insertion order');
    assert.equal((await s.findOne('questions', { _id: 'q1' })).timeLimitSec, 2.5);
  });

  await t.test('unique keys, foreign keys and cascades', async () => {
    await assert.rejects(s.insert('users', { _id: 'u3', name: 'C', username: 'c', usernameKey: 'asha', role: 'student', passwordHash: 'h' }), (err) => err.duplicateKey === true);
    await assert.rejects(s.insert('questions', { _id: 'q9', examId: 'no-such-exam' }), /foreign key constraint fails/);
    await s.insert('attempts', { _id: 'a1', studentId: 'u1', examId: 'e1', status: 'in_progress', answers: {}, startedAt: now });
    await assert.rejects(s.remove('exams', 'e1'), /foreign key constraint fails/, 'an exam with attempts cannot be deleted');
    await s.insert('violations', { _id: 'v1', attemptId: 'a1', studentId: 'u1', examId: 'e1', type: 'TAB_SWITCH', timestamp: now, counted: true });
    assert.equal(await s.count('violations', { attemptId: 'a1', counted: { $ne: false } }), 1);
    await s.remove('attempts', 'a1');
    assert.equal(await s.count('violations'), 0, 'violations cascade with their attempt');
    await s.remove('exams', 'e1');
    assert.equal(await s.count('questions'), 0, 'questions cascade with their exam');
  });

  await t.test('transactions roll back on error and lock rows', async () => {
    await assert.rejects(s.transaction(async () => {
      await s.insert('meta', { _id: 'm1', note: 'x' });
      throw new Error('boom');
    }), /boom/);
    assert.equal(await s.findOne('meta', { _id: 'm1' }), null, 'rolled back');
    await s.transaction(async () => {
      await s.insert('meta', { _id: 'm2', note: 'kept' });
      await s.lock('meta', 'm2');
    });
    assert.equal((await s.findOne('meta', { _id: 'm2' })).note, 'kept');
    await assert.rejects(s.lock('meta', 'm2'), /inside db\(\)\.transaction/);
  });

  await t.test('invalid dates are rejected instead of stored as garbage', async () => {
    await assert.rejects(s.insert('meta', { _id: 'm3' }).then(() => s.insert('sessions', { _id: 's1', userId: 'u1', expiresAt: 'not a date' })), /Invalid date/);
  });

  await s.close();
  await dropTestDatabase(cfg);
});
