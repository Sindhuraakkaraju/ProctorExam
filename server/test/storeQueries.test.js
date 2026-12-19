// Contract test: the demo (JSON) store and the MySQL store must answer the same queries
// identically: $or, ranges, case-insensitive $like (with wildcards escaped), offset paging
// and grouped summaries. The MySQL half runs when MYSQL_TEST_URL is set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dropTestDatabase, mysqlTestConfig, testDatabaseName } from './helpers.js';

const now = Date.parse('2026-10-01T10:00:00.000Z');
const at = (h) => new Date(now + h * 3600e3).toISOString();

async function seed(s) {
  await s.insert('users', { _id: 'u1', name: 'Asha Kumar', username: 'asha', usernameKey: 'asha', role: 'student', passwordHash: 'h' });
  await s.insert('users', { _id: 'u2', name: 'Bala 50%_off', username: 'bala', usernameKey: 'bala', role: 'student', passwordHash: 'h' });
  await s.insert('exams', { _id: 'e1', title: 'DBMS' });
  await s.insert('departments', { _id: 'd1', code: 'CSE', name: 'Computer Science' });
  await s.insert('departments', { _id: 'd2', code: 'ECE', name: 'Electronics' });
  for (const [id, dep, name] of [['s1', 'd1', 'A'], ['s2', 'd1', 'B'], ['s3', 'd2', 'A']]) await s.insert('sections', { _id: id, departmentId: dep, name });
  const rows = [
    ['a1', 'u1', 'Asha Kumar', 'CS001', 'd1', 's1', 'submitted', 'manual', 80, true, 0],
    ['a2', 'u1', 'Asha Kumar', 'CS001', 'd1', 's2', 'submitted', 'timeout', 40, false, 1],
    ['a3', 'u2', 'Bala 50%_off', 'EC002', 'd2', 's3', 'submitted', 'violation_threshold', 20, false, 2],
    ['a4', 'u2', 'Bala 50%_off', 'EC002', 'd2', 's3', 'in_progress', null, null, null, 3],
    ['a5', 'u1', 'Asha Kumar', 'CS001', null, null, 'submitted', 'manual', 60, true, 4],
  ];
  for (const [id, sid, name, code, dep, sec, status, reason, pct, passed, h] of rows) {
    await s.insert('attempts', { _id: id, studentId: sid, examId: 'e1', studentName: name, studentCode: code, departmentId: dep, sectionId: sec, status, submitReason: reason, percentage: pct, passed, startedAt: at(h), qualifyingViolationCount: h });
  }
}

async function contract(s) {
  const ids = async (f, o) => (await s.find('attempts', f, o)).map((a) => a._id);
  assert.deepEqual(await ids({ $or: [{ departmentId: 'd1' }, { departmentId: 'd2', sectionId: 's3' }] }, { sort: { startedAt: 1 } }), ['a1', 'a2', 'a3', 'a4']);
  assert.deepEqual(await ids({ startedAt: { $gte: at(1), $lt: at(3) } }, { sort: { startedAt: 1 } }), ['a2', 'a3']);
  assert.deepEqual(await ids({ studentName: { $like: 'ASHA' } }, { sort: { startedAt: 1 } }), ['a1', 'a2', 'a5'], 'case-insensitive');
  assert.deepEqual(await ids({ studentName: { $like: '50%_' } }), ['a3', 'a4'], 'wildcards are literal');
  assert.deepEqual(await ids({ studentName: { $like: '%' } }), ['a3', 'a4'], '% alone is literal, not "everything"');
  assert.deepEqual(await ids({ $or: [{ studentName: { $like: 'ec0' } }, { studentCode: { $like: 'ec0' } }], status: 'submitted' }), ['a3']);
  assert.deepEqual(await ids({}, { sort: { startedAt: -1 }, limit: 2, offset: 1 }), ['a4', 'a3']);
  assert.deepEqual(await ids({ departmentId: null }), ['a5']);
  assert.deepEqual(await ids({ $or: [] }), []);
  assert.equal(await s.count('attempts', { status: 'submitted', submitReason: { $in: ['timeout', 'violation_threshold'] } }), 2);
  const overall = await s.summarize('attempts', { status: 'submitted' }, { metrics: { n: { op: 'count' }, avg: { op: 'avg', field: 'percentage' }, passed: { op: 'countIf', field: 'passed', eq: true }, maxV: { op: 'max', field: 'qualifyingViolationCount' } } });
  assert.deepEqual(overall, [{ n: 4, avg: 50, passed: 2, maxV: 4 }]);
  const byClass = (await s.summarize('attempts', {}, { groupBy: ['departmentId', 'sectionId'], metrics: { n: { op: 'count' }, avg: { op: 'avg', field: 'percentage' } } }))
    .sort((a, b) => String(a.departmentId) + a.sectionId > String(b.departmentId) + b.sectionId ? 1 : -1);
  assert.deepEqual(byClass, [
    { departmentId: 'd1', sectionId: 's1', n: 1, avg: 80 },
    { departmentId: 'd1', sectionId: 's2', n: 1, avg: 40 },
    { departmentId: 'd2', sectionId: 's3', n: 2, avg: 20 },
    { departmentId: null, sectionId: null, n: 1, avg: 60 },
  ]);
  assert.deepEqual(await s.summarize('attempts', { status: 'nothing' }, { metrics: { n: { op: 'count' }, avg: { op: 'avg', field: 'percentage' } } }), [{ n: 0, avg: null }]);
}

test('demo (JSON) store query contract', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proctor-q-'));
  const { createJsonStore } = await import('../src/db/jsonStore.js');
  const s = createJsonStore(path.join(dir, 'db.json'));
  await seed(s);
  await contract(s);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('MySQL store query contract', { skip: !process.env.MYSQL_TEST_URL && 'set MYSQL_TEST_URL' }, async () => {
  const cfg = mysqlTestConfig(testDatabaseName());
  const { createDatabaseIfMissing, createMysqlStore } = await import('../src/db/mysqlStore.js');
  await createDatabaseIfMissing(cfg);
  const s = await createMysqlStore(cfg);
  try {
    await seed(s);
    await contract(s);
  } finally {
    await s.close();
    await dropTestDatabase(cfg);
  }
});
