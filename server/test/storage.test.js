// Storage: production fail-fast rules, accurate mode reporting, and persistence across
// restarts. The MySQL tests run when MYSQL_TEST_URL points at a MySQL server, e.g.
//   MYSQL_TEST_URL=mysql://user:password@127.0.0.1:3306 npm run test:mysql
// (the user needs permission to create/drop databases named proctor_test_*); they are
// skipped otherwise and say so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dropTestDatabase, facultyFields, mysqlTestConfig, testDatabaseName } from './helpers.js';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEED_MYSQL = !process.env.MYSQL_TEST_URL && 'set MYSQL_TEST_URL to run against a MySQL server';

// Starts the real server entry point (src/index.js) as a child process.
function runServer(env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['src/index.js'], { cwd: SERVER_DIR, env: { ...process.env, PORT: '0', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const onData = (d) => {
      out += d;
      const m = out.match(/running on http:\/\/localhost:(\d+)/);
      if (m) resolve({ child, out: () => out, port: Number(m[1]), exited: false });
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (d) => { out += d; });
    child.on('exit', (code) => resolve({ child, out: () => out, code, exited: true }));
  });
}
const stop = (s) => new Promise((r) => { if (s.exited) return r(); s.child.on('exit', r); s.child.kill('SIGTERM'); });

const baseEnv = (dir) => ({
  DATA_DIR: dir, MYSQL_HOST: '', MYSQL_PORT: '', MYSQL_USER: '', MYSQL_PASSWORD: '', MYSQL_DATABASE: '',
  GEMINI_API_KEY: '', CODE_EXECUTION_PROVIDER: '', NODE_ENV: '', REQUIRE_MYSQL: '', ALLOW_DEMO_FALLBACK: '', DATA_ENCRYPTION_KEY: '',
});
const PROD_KEY = 'ab'.repeat(32);
const mysqlEnv = (cfg) => ({ MYSQL_HOST: cfg.host, MYSQL_PORT: String(cfg.port), MYSQL_USER: cfg.user, MYSQL_PASSWORD: cfg.password, MYSQL_DATABASE: cfg.database });
const unreachable = { MYSQL_HOST: '127.0.0.1', MYSQL_PORT: '1', MYSQL_USER: 'root', MYSQL_PASSWORD: 'x', MYSQL_DATABASE: 'proctorexam' };

async function sqlConnection(cfg) {
  const mysql = (await import('mysql2/promise')).default;
  return mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database, timezone: 'Z' });
}

test('production refuses to start without MySQL, JWT_SECRET or DATA_ENCRYPTION_KEY', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proctor-st-'));
  const noDb = await runServer({ ...baseEnv(dir), NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), DATA_ENCRYPTION_KEY: PROD_KEY });
  assert.equal(noDb.exited, true);
  assert.equal(noDb.code, 1);
  assert.match(noDb.out(), /MYSQL_DATABASE is not set/);
  const bad = await runServer({ ...baseEnv(dir), NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), DATA_ENCRYPTION_KEY: PROD_KEY, ...unreachable });
  assert.equal(bad.code, 1);
  assert.match(bad.out(), /will not start without the configured database/);
  assert.doesNotMatch(bad.out(), /LOCAL DEMO MODE/, 'no silent fallback in production');
  const noSecret = await runServer({ ...baseEnv(dir), NODE_ENV: 'production', ...unreachable });
  assert.match(noSecret.out(), /JWT_SECRET must be set/);
  const cfg = mysqlTestConfig(testDatabaseName());
  if (cfg) {
    const { createDatabaseIfMissing } = await import('../src/db/mysqlStore.js');
    await createDatabaseIfMissing(cfg);
    const noKey = await runServer({ ...baseEnv(dir), NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), ...mysqlEnv(cfg) });
    assert.equal(noKey.code, 1);
    assert.match(noKey.out(), /Connected: MySQL/);
    assert.match(noKey.out(), /DATA_ENCRYPTION_KEY must be set in production/);
    await dropTestDatabase(cfg);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a configured but unreachable MySQL is never silently replaced by local storage', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proctor-st-'));
  const s = await runServer({ ...baseEnv(dir), ...unreachable });
  assert.equal(s.exited, true);
  assert.equal(s.code, 1);
  assert.match(s.out(), /Could not connect to MySQL/);
  assert.match(s.out(), /nothing is listening at that address: is the MySQL server running/, 'diagnosis included');
  assert.doesNotMatch(s.out(), /LOCAL DEMO MODE/);
  const placeholder = await runServer({ ...baseEnv(dir), ...unreachable, MYSQL_PASSWORD: '<your-password>' });
  assert.equal(placeholder.code, 1);
  assert.match(placeholder.out(), /placeholder/);
  const badName = await runServer({ ...baseEnv(dir), ...unreachable, MYSQL_DATABASE: 'proctor-exam; DROP' });
  assert.equal(badName.code, 1);
  assert.match(badName.out(), /only letters, digits and underscores/);
  // Explicit opt-in (development only) falls back AND says so everywhere.
  const fb = await runServer({ ...baseEnv(dir), ...unreachable, ALLOW_DEMO_FALLBACK: 'true' });
  assert.equal(fb.exited, false);
  const health = await (await fetch(`http://127.0.0.1:${fb.port}/api/health`)).json();
  assert.equal(health.db.mode, 'json');
  assert.match(health.db.warning, /MySQL connection failed .* LOCAL DEMO MODE/);
  await stop(fb);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('wrong MySQL password and missing database give specific, actionable errors', { skip: NEED_MYSQL }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proctor-st-'));
  const cfg = mysqlTestConfig(testDatabaseName());
  const wrongPw = await runServer({ ...baseEnv(dir), ...mysqlEnv(cfg), MYSQL_PASSWORD: 'definitely-wrong' });
  assert.equal(wrongPw.code, 1);
  assert.match(wrongPw.out(), /access denied: check MYSQL_USER and MYSQL_PASSWORD/);
  assert.doesNotMatch(wrongPw.out(), /definitely-wrong/, 'password never printed');
  const missing = await runServer({ ...baseEnv(dir), ...mysqlEnv(cfg) });
  assert.equal(missing.code, 1);
  assert.match(missing.out(), /the database does not exist yet: run "npm run db:init"/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('development without MYSQL_DATABASE uses clearly labelled demo storage and data survives a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proctor-st-'));
  const env = { ...baseEnv(dir) };
  const s1 = await runServer(env);
  assert.match(s1.out(), /LOCAL DEMO MODE/);
  const base = `http://127.0.0.1:${s1.port}`;
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.db.mode, 'json');
  assert.match(health.db.warning, /MYSQL_DATABASE is not set/);
  const { token } = await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123' }) })).json();
  // exams belong to one of the faculty member's assigned catalogue subjects
  const { subjects } = await (await fetch(`${base}/api/subjects/mine`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const created = await (await fetch(`${base}/api/exams`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ title: 'Persisted exam', duration: 5, subjectId: subjects[0]._id }) })).json();
  await stop(s1);
  const s2 = await runServer(env);
  const exams = await (await fetch(`http://127.0.0.1:${s2.port}/api/exams`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.ok(exams.some((e) => e._id === created._id), 'exam and session survived restart');
  assert.doesNotMatch(s2.out(), /\[seed\] Inserted/, 'existing data is not re-seeded');
  await stop(s2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('MySQL mode: tables, registration, exams, attempts and violations persist across server restarts', { skip: NEED_MYSQL }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proctor-st-'));
  const cfg = mysqlTestConfig(testDatabaseName());
  const { createDatabaseIfMissing, createMysqlStore } = await import('../src/db/mysqlStore.js');
  await createDatabaseIfMissing(cfg);
  // An account in the format written by an earlier version (no normalised keys).
  const bcrypt = (await import('bcryptjs')).default;
  const pre = await createMysqlStore(cfg);
  await pre.insert('users', { _id: 'legacy-1', name: 'Legacy Student', username: 'OLD0001', studentId: 'OLD0001', role: 'student', passwordHash: bcrypt.hashSync('legacyPass1', 10), createdAt: new Date().toISOString() });
  await pre.close();

  const env = { ...baseEnv(dir), ...mysqlEnv(cfg), NODE_ENV: 'production', JWT_SECRET: 'test-secret-'.repeat(4), DATA_ENCRYPTION_KEY: PROD_KEY, SEED_DEMO_DATA: 'true', ALLOW_DEMO_ACCOUNTS: 'true' };
  const s1 = await runServer(env);
  assert.match(s1.out(), /Connected: MySQL .*database "proctor_test_/);
  assert.doesNotMatch(s1.out(), /LOCAL DEMO MODE/);
  assert.match(s1.out(), /Migration 2026-10-22-01-academic-structure-defaults applied/);
  const base1 = `http://127.0.0.1:${s1.port}`;
  const j = async (base, url, { token, method = 'GET', body } = {}) => (await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) })).json();
  const health = await j(base1, '/api/health');
  assert.equal(health.db.mode, 'mysql');
  assert.equal(health.db.connected, true);
  assert.equal(health.db.warning, null);
  const st = (await j(base1, '/api/auth/login', { method: 'POST', body: { identifier: 'student', password: 'student123' } })).token;
  assert.ok(st, 'demo account created alongside the existing legacy account');
  assert.ok((await j(base1, '/api/auth/login', { method: 'POST', body: { identifier: 'old0001', password: 'legacyPass1' } })).token, 'legacy account migrated: case-insensitive login');
  const struct = await j(base1, '/api/academic/structure');
  const acad = { departmentId: struct.departments[0]._id, sectionId: struct.departments[0].sections[0]._id, batchId: struct.batches[0]._id };
  const regd = await j(base1, '/api/auth/register', { method: 'POST', body: { ...acad, accountType: 'student', name: 'Sql Student', email: 'Sql.Student@Example.org', studentId: 'sq2024', mobileCountry: 'IN', mobileNumber: '9876501234', password: 'Sql#12345', confirmPassword: 'Sql#12345' } });
  assert.equal(regd.user.role, 'student');
  const dupe = await j(base1, '/api/auth/register', { method: 'POST', body: { ...acad, accountType: 'student', name: 'Dupe', email: 'sql.student@example.org', studentId: 'SQ2025', mobileCountry: 'IN', mobileNumber: '9876501235', password: 'Sql#12345', confirmPassword: 'Sql#12345' } });
  assert.match(dupe.error, /email/);
  const teacherReg = await j(base1, '/api/auth/register', { method: 'POST', body: { departmentId: acad.departmentId, accountType: 'teacher', name: 'Sql Teacher', email: 'teacher@college.edu', mobileCountry: 'IN', mobileNumber: '9876501236', password: 'Teach#2026', confirmPassword: 'Teach#2026', ...facultyFields() } });
  assert.equal(teacherReg.pending, true, JSON.stringify(teacherReg));
  const exams = await j(base1, '/api/exams', { token: st });
  const quiz = exams.find((e) => e.title.startsWith('Quick Demo'));
  const a = await j(base1, '/api/attempts', { token: st, method: 'POST', body: { examId: quiz._id } });
  await j(base1, `/api/attempts/${a._id}/answers/${a.questions[0]._id}`, { token: st, method: 'PUT', body: { selected: 1 } });
  await j(base1, `/api/attempts/${a._id}/violations`, { token: st, method: 'POST', body: { type: 'TAB_SWITCH', questionNumber: 1 } });
  // Two simultaneous submissions (e.g. a click and the auto-submit timer): evaluated once.
  const [r1, r2] = await Promise.all([1, 2].map(() => j(base1, `/api/attempts/${a._id}/submit`, { token: st, method: 'POST', body: {} })));
  const result = r1.status === 'submitted' ? r1 : r2;
  assert.equal(result.correctCount, 1);
  await stop(s1);

  // The data is really in MySQL tables (checked with plain SQL).
  const conn = await sqlConnection(cfg);
  const [[u]] = await conn.query('SELECT * FROM users WHERE email = ?', ['sql.student@example.org']);
  assert.equal(u.student_code_key, 'SQ2024');
  assert.match(u.password_hash, /^\$2[aby]\$12\$/, 'bcrypt cost 12 for new accounts');
  assert.match(u.mobile_enc, /^v1:/, 'mobile stored encrypted in MySQL');
  assert.ok(!JSON.stringify(u).includes('9876501234'), 'no plaintext mobile in MySQL');
  const [[t2]] = await conn.query('SELECT status FROM users WHERE email = ?', ['teacher@college.edu']);
  assert.equal(t2.status, 'pending', 'pending teacher persisted');
  const [[{ n: legacy }]] = await conn.query('SELECT COUNT(*) AS n FROM users WHERE username_key = ?', ['old0001']);
  assert.equal(legacy, 1, 'legacy account normalised in place, not duplicated');
  const [[att]] = await conn.query('SELECT status, score, violation_count, JSON_LENGTH(question_results) AS qr FROM attempts WHERE id = ?', [a._id]);
  assert.equal(att.status, 'submitted');
  assert.equal(att.violation_count, 1);
  assert.ok(att.qr > 0);
  const [[{ n: perf }]] = await conn.query('SELECT COUNT(*) AS n FROM performance WHERE attempt_id = ?', [a._id]);
  assert.equal(perf, 1, 'double submit evaluated exactly once (row lock)');
  const [[v]] = await conn.query('SELECT type, occurred_at FROM violations WHERE attempt_id = ?', [a._id]);
  assert.equal(v.type, 'TAB_SWITCH');
  assert.ok(v.occurred_at instanceof Date);
  const [[{ n: qn }]] = await conn.query('SELECT COUNT(*) AS n FROM questions q JOIN exams e ON e.id = q.exam_id');
  assert.ok(qn >= 10, 'questions joined to their exams');
  await conn.end();

  // Restart: same database, nothing re-seeded, records intact, session still valid.
  const s2 = await runServer(env);
  assert.doesNotMatch(s2.out(), /\[seed\] (Inserted|Created)/);
  const base2 = `http://127.0.0.1:${s2.port}`;
  assert.ok((await j(base2, '/api/auth/login', { method: 'POST', body: { identifier: 'SQL.STUDENT@example.org', password: 'Sql#12345' } })).token, 'registered account persisted in MySQL');
  assert.equal((await j(base2, '/api/auth/login', { method: 'POST', body: { identifier: 'teacher@college.edu', password: 'Teach#2026' } })).details.code, 'ACCOUNT_PENDING', 'still pending after restart');
  const again = await j(base2, `/api/attempts/${a._id}`, { token: st });
  assert.equal(again.status, 'submitted');
  assert.equal(again.score, result.score);
  assert.equal(again.violations.length, 1);
  assert.equal(again.violations[0].type, 'TAB_SWITCH');
  const an = await j(base2, '/api/analytics/me', { token: st });
  assert.equal(an.completedExams, 1);
  await stop(s2);
  // The same production server WITHOUT ALLOW_DEMO_ACCOUNTS refuses the demo accounts
  // (public passwords), including the existing session; real accounts are unaffected.
  const { ALLOW_DEMO_ACCOUNTS, ...prodEnv } = env; // eslint-disable-line no-unused-vars
  const s3 = await runServer(prodEnv);
  const base3 = `http://127.0.0.1:${s3.port}`;
  assert.equal((await j(base3, '/api/auth/login', { method: 'POST', body: { identifier: 'student', password: 'student123' } })).details.code, 'DEMO_DISABLED');
  assert.equal((await j(base3, '/api/auth/me', { token: st })).details.code, 'DEMO_DISABLED');
  assert.ok((await j(base3, '/api/auth/login', { method: 'POST', body: { identifier: 'SQL.STUDENT@example.org', password: 'Sql#12345' } })).token, 'real accounts still sign in');
  await stop(s3);
  await dropTestDatabase(cfg);
  fs.rmSync(dir, { recursive: true, force: true });
});
