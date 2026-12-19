// `npm run demo:data`: adds demo teachers/students whose results come from real attempts,
// skips existing accounts, runs once, and --remove deletes exactly what it added.
// Runs the real script as a child process against a temporary database file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/scripts/demoData.js');

test('demo data: real attempts, never overwrites, idempotent, exact removal', { timeout: 180000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proctor-demo-'));
  const env = { ...process.env, PROCTOR_SKIP_ENV_FILE: '1', DATA_DIR: dir, NODE_ENV: 'development' };
  for (const k of ['MYSQL_DATABASE', 'MYSQL_HOST', 'MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_PORT', 'GEMINI_API_KEY', 'SEED_DEMO_DATA']) delete env[k];
  const run = (...args) => execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
  const file = path.join(dir, 'demo-db.json');

  // An existing account that uses one of the demo registration numbers must be left alone.
  run('--remove'); // creates the database file with the default academic structure
  const before = JSON.parse(fs.readFileSync(file, 'utf8'));
  const existing = { _id: 'real-user-1', name: 'Real Student', username: 'real1', usernameKey: 'real1', email: 'real1@college.edu', studentId: '22CSA01', studentIdKey: '22CSA01', role: 'student', passwordHash: 'x', createdAt: new Date().toISOString() };
  before.users = [...(before.users || []), existing];
  before.exams = [...(before.exams || []), { _id: 'real-exam-1', title: 'Real Exam', status: 'draft', duration: 30 }];
  fs.writeFileSync(file, JSON.stringify(before));

  const out = run();
  assert.match(out, /Demo data loaded: 14 accounts, 2 exams, 22 exam attempts taken through the app \(1 submitted automatically/);
  assert.match(out, /Skipped \(already exist, left unchanged\): 22CSA01/);
  let data = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(data.users.find((u) => u._id === 'real-user-1'), existing);
  const demoIds = new Set(data.users.filter((u) => u.email?.endsWith('@demo.college.edu')).map((u) => u._id));
  const attempts = data.attempts.filter((a) => demoIds.has(a.studentId));
  assert.equal(attempts.length, 22);
  assert.ok(attempts.every((a) => a.status === 'submitted' && Number.isFinite(a.percentage)), 'every attempt was evaluated by the app');
  assert.equal(attempts.filter((a) => a.submitReason === 'violation_threshold').length, 1);
  const scoped = data.facultyAssignments.filter((f) => demoIds.has(f.facultyId));
  assert.equal(scoped.length, 2, 'the two department teachers have assigned classes');

  assert.match(run(), /already loaded/);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).attempts.length, data.attempts.length, 'a second run adds nothing');

  assert.match(run('--remove'), /Removed demo data: 14 accounts, 2 exams, 22 attempts/);
  data = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(data.users.filter((u) => demoIds.has(u._id)).length, 0);
  assert.deepEqual(data.users.find((u) => u._id === 'real-user-1'), existing);
  assert.equal(data.exams.filter((e) => /\(demo\)$/.test(e.title)).length, 0);
  const deptSamples = new Set((data.meta || []).find((m) => m._id === 'department-sample-exams')?.examIds || []);
  assert.deepEqual(data.exams.filter((e) => !deptSamples.has(e._id)).map((e) => e._id), ['real-exam-1'], 'existing exams are kept');
  assert.ok(deptSamples.size > 0 && data.exams.filter((e) => deptSamples.has(e._id)).length === deptSamples.size, 'department sample exams are kept');
  fs.rmSync(dir, { recursive: true, force: true });
});
