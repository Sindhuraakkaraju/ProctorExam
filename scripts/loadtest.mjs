#!/usr/bin/env node
// Load test: N students (default 100) take the same exam AT THE SAME TIME against a running
// ProctorExam server, then the results are checked for correctness.
//
//   npm run loadtest -- --url http://localhost:5000 --students 100 [--spread 60]
//
// Run it against a TEST database (it creates student accounts LT00001… and an exam
// "Load test …"; nothing is deleted). Faculty credentials: --admin / --password, or the
// LOADTEST_ADMIN / LOADTEST_PASSWORD environment variables (default: the demo admin).
//
// Every student: signs in → passes the hall-ticket identity check (live face descriptors vs the
// saved profile photo; the descriptors are computed once from a test picture with the server's
// own face model) → starts the attempt with the ticket → saves every answer (with short random
// pauses) → sends heartbeats → logs proctoring events → submits. To exercise the
// concurrency rules: 30 % log one violation plus an immediate duplicate (must merge),
// 10 % log three qualifying violations (must be submitted automatically exactly once), and
// 20 % send two submit requests at the same moment (must be evaluated exactly once).
// Students get addresses at example.com (reserved, never a real mailbox) so the PDF report
// emails are exercised too when the server has SMTP configured (e.g. a local test sink).
// Afterwards the script checks, per student: status submitted, every answer saved, the
// score matches the answers, the expected violation counts, and a single result.
import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FACES = path.join(path.dirname(fileURLToPath(import.meta.url)), '../server/test/assets/faces');
const faceJpg = (f) => `data:image/jpeg;base64,${fs.readFileSync(path.join(FACES, f)).toString('base64')}`;

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const BASE = arg('url', process.env.LOADTEST_URL || 'http://localhost:5000').replace(/\/$/, '');
const N = Number(arg('students', 100));
const Q = Number(arg('questions', 10));
const ADMIN = arg('admin', process.env.LOADTEST_ADMIN || 'admin');
const ADMIN_PW = arg('password', process.env.LOADTEST_PASSWORD || 'admin123');
const PREFIX = arg('prefix', 'LT');
const PAUSE_MS = Number(arg('pause', 300)); // max random pause between a student's actions
const SPREAD_S = Number(arg('spread', 0)); // students sign in at random times within this many seconds (0 = all at once)
const STUDENT_PW = 'Load#Test2026';

const stats = {}; // endpoint -> [ms]
const errors = [];
let total = 0;
// names may contain letters only (validation rules), so number 1 → "Ab", 2 → "Ac"…
const letters = (n) => { let x = n, out = ''; do { out = String.fromCharCode(97 + (x % 26)) + out; x = Math.floor(x / 26); } while (x > 0); return `A${out}`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = () => sleep(Math.random() * PAUSE_MS);

async function call(name, method, path, { token, body } = {}) {
  const t0 = performance.now();
  let res, data;
  try {
    res = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    data = await res.json().catch(() => ({}));
  } catch (err) {
    errors.push({ name, error: err.message });
    throw err;
  } finally {
    (stats[name] ||= []).push(performance.now() - t0);
    total += 1;
  }
  if (res.status >= 500) errors.push({ name, status: res.status, error: data.error });
  return { status: res.status, body: data };
}

const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0; };

async function setup() {
  const h = await call('health', 'GET', '/api/health');
  if (h.status !== 200) throw new Error(`Server not healthy at ${BASE}: ${JSON.stringify(h.body).slice(0, 200)}`);
  console.log(`Server: ${h.body.db?.description || h.body.db?.mode} (${h.body.environment})`);
  const l = await call('setup', 'POST', '/api/auth/login', { body: { identifier: ADMIN, password: ADMIN_PW } });
  if (!l.body.token) throw new Error(`Faculty sign-in failed (${l.body.error}). Use --admin and --password.`);
  const admin = l.body.token;
  const s = await call('setup', 'GET', '/api/academic/structure');
  const dep = s.body.departments[0];
  const academic = { departmentId: dep._id, sectionId: dep.sections[0]._id, batchId: s.body.batches[0]._id };
  const questions = Array.from({ length: Q }, (_, i) => ({ questionText: `Load test question ${i + 1}`, options: ['A', 'B', 'C', 'D'], correctAnswer: i % 4, marks: 1, topic: `Topic ${(i % 3) + 1}` }));
  // Exams belong to one of the faculty member's assigned subjects (Management → Subjects & faculty).
  const mine = await call('setup', 'GET', '/api/subjects/mine', { token: admin });
  const subjectId = mine.body?.subjects?.[0]?._id;
  if (!subjectId) throw new Error('The faculty account has no assigned subject. Assign one in Management → Subjects & faculty, or use --admin with a faculty account that has subjects.');
  const exam = await call('setup', 'POST', '/api/exams', { token: admin, body: { title: `Load test ${new Date().toISOString().slice(0, 19)}`, subjectId, duration: 60, status: 'published', maxAttempts: 1, questions } });
  if (exam.status !== 201) throw new Error(`Could not create the exam: ${exam.body.error}`);
  console.log(`Exam created: ${exam.body.title} (${Q} questions)`);
  // Student accounts (created once, re-used on later runs).
  const ids = Array.from({ length: N }, (_, i) => `${PREFIX}${String(i + 1).padStart(5, '0')}`);
  let created = 0;
  for (let i = 0; i < ids.length; i += 10) {
    await Promise.all(ids.slice(i, i + 10).map(async (sid) => {
      const r = await call('setup', 'POST', '/api/users', { token: admin, body: { name: `Load Student ${letters(Number(sid.slice(-5)))}`, studentId: sid, email: `${sid.toLowerCase()}@loadtest.example.com`, password: STUDENT_PW, ...academic } });
      if (r.status === 201) created += 1;
      else if (r.status !== 409) throw new Error(`Could not create ${sid}: ${r.body.error}`);
    }));
  }
  console.log(`Students: ${N} (${created} created, ${N - created} existing)`);
  // Hall ticket: every student has a saved profile photo (test portrait) and presents "live"
  // frames of the same face. The live descriptors are computed once here with the server's
  // face model (the browser computes them in a real exam).
  const { analyzePhoto } = await import('../server/src/services/photoFace.js');
  const live = [];
  for (const f of ['p1-live1.jpg', 'p1-live2.jpg', 'p1-live3.jpg']) live.push({ descriptor: Array.from((await analyzePhoto(faceJpg(f))).descriptor, (x) => Math.round(x * 1e5) / 1e5), score: 0.97, real: 0.9, live: 0.92 });
  const photo = faceJpg('p1-profile.jpg');
  for (let i = 0; i < ids.length; i += 10) {
    await Promise.all(ids.slice(i, i + 10).map(async (sid) => {
      const l = await call('setup', 'POST', '/api/auth/login', { body: { identifier: sid, password: STUDENT_PW, portal: 'student' } });
      if (!l.body.token) throw new Error(`${sid} sign-in failed: ${l.body.error}`);
      const p = await call('setup', 'PUT', '/api/profile/photo', { token: l.body.token, body: { photo } });
      if (p.status !== 200) throw new Error(`${sid} photo upload failed: ${p.body.error}`);
    }));
  }
  console.log(`Profile photos saved (${N}); the server prepares each face reference in the background.`);
  const prep = await call('setup', 'GET', `/api/hall-tickets/prepare?examId=${exam.body._id}`, { token: (await call('setup', 'POST', '/api/auth/login', { body: { identifier: ids[0], password: STUDENT_PW, portal: 'student' } })).body.token });
  return { admin, examId: exam.body._id, ids, live, consentVersion: prep.body.consentVersion };
}

async function student(sid, examId, i, ht) {
  const role = i % 10 === 0 ? 'autosubmit' : i % 10 < 4 ? 'violations' : 'normal';
  const doubleSubmit = i % 5 === 1;
  const out = { sid, role, doubleSubmit };
  if (SPREAD_S > 0) await sleep(Math.random() * SPREAD_S * 1000);
  const l = await call('login', 'POST', '/api/auth/login', { body: { identifier: sid, password: STUDENT_PW, portal: 'student' } });
  if (!l.body.token) throw new Error(`${sid} sign-in failed: ${l.body.error}`);
  const token = l.body.token;
  const v = await call('hallticket', 'POST', '/api/hall-tickets/verify', { token, body: { examId, consent: true, consentVersion: ht.consentVersion, faces: ht.live } });
  if (v.body?.decision !== 'verified') throw new Error(`${sid} identity verification: ${v.body?.decision || v.body?.error}`);
  const a = await call('start', 'POST', '/api/attempts', { token, body: { examId, hallTicketId: v.body.ticket._id, media: { camera: true, microphone: true, vision: 'active' } } });
  if (a.status >= 300) throw new Error(`${sid} start failed: ${a.body.error}`);
  out.attemptId = a.body._id;
  const qs = a.body.questions;
  out.chosen = {};
  let auto = false;
  for (let k = 0; k < qs.length; k += 1) {
    await jitter();
    const selected = Math.floor(Math.random() * 4);
    out.chosen[qs[k]._id] = selected;
    const r = await call('answer', 'PUT', `/api/attempts/${out.attemptId}/answers/${qs[k]._id}`, { token, body: { selected } });
    if (r.status === 409) { auto = true; break; }
    if (k % 4 === 0) await call('heartbeat', 'POST', `/api/attempts/${out.attemptId}/heartbeat`, { token, body: {} });
    if (role === 'violations' && k === 3) {
      const at = new Date().toISOString();
      await Promise.all([ // the same continuing event reported twice at once → merged
        call('violation', 'POST', `/api/attempts/${out.attemptId}/violations`, { token, body: { type: 'TAB_SWITCH', occurredAt: at, questionNumber: 4 } }),
        call('violation', 'POST', `/api/attempts/${out.attemptId}/violations`, { token, body: { type: 'TAB_SWITCH', occurredAt: at, questionNumber: 4 } }),
      ]);
    }
    if (role === 'autosubmit' && k === 5) {
      for (const type of ['TAB_SWITCH', 'WINDOW_BLUR', 'PHONE_DETECTED']) {
        const v = await call('violation', 'POST', `/api/attempts/${out.attemptId}/violations`, { token, body: { type, occurredAt: new Date().toISOString(), questionNumber: 6 } });
        if (v.body.autoSubmitted) { auto = true; out.autoScore = v.body.score; }
      }
      if (auto) {
        // answers after an automatic submission must be refused
        const late = await call('answer', 'PUT', `/api/attempts/${out.attemptId}/answers/${qs[k + 1]._id}`, { token, body: { selected: 0 } });
        out.lateRefused = late.status === 409;
        break;
      }
    }
  }
  out.autoSubmitted = auto;
  if (!auto) {
    await jitter();
    const subs = await Promise.all((doubleSubmit ? [1, 2] : [1]).map(() => call('submit', 'POST', `/api/attempts/${out.attemptId}/submit`, { token, body: { reason: 'manual' } })));
    out.submitStatuses = subs.map((s) => s.status);
    out.submitBodies = subs.map((s) => ({ alreadySubmitted: s.body.alreadySubmitted, score: s.body.score, error: s.body.error }));
  }
  return out;
}

async function verify(admin, results, examId) {
  const problems = [];
  for (const r of results) {
    const a = await call('verify', 'GET', `/api/attempts/${r.attemptId}`, { token: admin });
    if (a.status !== 200) { problems.push(`${r.sid}: attempt not readable (${a.status})`); continue; }
    const at = a.body;
    if (at.status !== 'submitted') problems.push(`${r.sid}: status ${at.status}`);
    if (r.autoSubmitted && at.submitReason !== 'violation_threshold') problems.push(`${r.sid}: expected automatic submission, got ${at.submitReason}`);
    if (!r.autoSubmitted && at.submitReason !== 'manual') problems.push(`${r.sid}: expected manual submission, got ${at.submitReason}`);
    const q = at.violations.filter((v) => v.qualifying).length;
    const expectQ = r.role === 'autosubmit' ? 3 : r.role === 'violations' ? 1 : 0;
    if (q !== expectQ) problems.push(`${r.sid}: ${q} qualifying violations, expected ${expectQ}`);
    if (r.role === 'autosubmit' && !r.lateRefused) problems.push(`${r.sid}: an answer after automatic submission was not refused`);
    // every answer the student saved is in the evaluated result, and the score equals the
    // number of correct answers recomputed here from the answer key
    const qr = at.questionResults || [];
    const byId = Object.fromEntries(qr.map((x) => [x.questionId, x]));
    let expectScore = 0;
    for (const [qid, sel] of Object.entries(r.chosen)) {
      const res = byId[qid];
      if (!res) { problems.push(`${r.sid}: question ${qid} missing from the result`); continue; }
      if (res.selected !== sel) problems.push(`${r.sid}: answer saved as ${res.selected}, sent ${sel}`);
      if (sel === res.correctAnswer) expectScore += res.marks;
    }
    if (at.score !== expectScore) problems.push(`${r.sid}: score ${at.score}, expected ${expectScore}`);
    if (r.doubleSubmit && !r.autoSubmitted) {
      const ok = r.submitStatuses.filter((s) => s === 200 || s === 201).length;
      const already = r.submitBodies.filter((b) => b.alreadySubmitted).length;
      if (ok !== 2 || already !== 1) problems.push(`${r.sid}: double submit gave ${JSON.stringify(r.submitStatuses)} / alreadySubmitted ${already} (expected one evaluation)`);
    }
  }
  const rows = []; // the results list is paginated (100 per page)
  for (let page = 1; ; page += 1) {
    const list = await call('verify', 'GET', `/api/results?examId=${examId}&pageSize=100&page=${page}`, { token: admin });
    rows.push(...(list.body.rows || []));
    if (!list.body.pages || page >= list.body.pages) break;
  }
  const per = {};
  for (const row of rows) per[row.studentCode] = (per[row.studentCode] || 0) + 1;
  for (const r of results) if (per[r.sid] !== 1) problems.push(`${r.sid}: ${per[r.sid] || 0} results listed (expected exactly 1)`);
  return { problems, resultRows: rows.length };
}

const t0 = performance.now();
const { admin, examId, ids, live, consentVersion } = await setup();
console.log(`\nStarting ${N} students ${SPREAD_S > 0 ? `(signing in over ${SPREAD_S} s)` : 'at the same time'}…`);
const tRun = performance.now();
const settled = await Promise.allSettled(ids.map((sid, i) => student(sid, examId, i, { live, consentVersion })));
const runSec = (performance.now() - tRun) / 1000;
const ok = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
const failed = settled.filter((s) => s.status === 'rejected').map((s) => s.reason.message);
const measured = Object.entries(stats).filter(([k]) => !['setup', 'health', 'verify'].includes(k));
const reqs = measured.reduce((n, [, v]) => n + v.length, 0);
console.log(`\nAll students finished in ${runSec.toFixed(1)} s — ${reqs} requests, ${(reqs / runSec).toFixed(0)} requests/s`);
console.log('\nEndpoint      requests   p50 ms   p95 ms   p99 ms   max ms');
for (const [k, v] of measured) console.log(`${k.padEnd(12)} ${String(v.length).padStart(9)} ${pct(v, 50).toFixed(0).padStart(8)} ${pct(v, 95).toFixed(0).padStart(8)} ${pct(v, 99).toFixed(0).padStart(8)} ${Math.max(...v).toFixed(0).padStart(8)}`);
const { problems, resultRows } = await verify(admin, ok, examId);
console.log(`\nStudents completed: ${ok.length}/${N}${failed.length ? ` — failures: ${failed.slice(0, 5).join(' | ')}` : ''}`);
console.log(`Server errors (5xx / network): ${errors.length}${errors.length ? ` — ${JSON.stringify(errors.slice(0, 5))}` : ''}`);
console.log(`Auto-submitted (3 violations): ${ok.filter((r) => r.autoSubmitted).length} · double submits: ${ok.filter((r) => r.doubleSubmit && !r.autoSubmitted).length} · results listed: ${resultRows}`);
console.log(`Correctness checks: ${problems.length ? `${problems.length} PROBLEM(S)\n  ${problems.slice(0, 15).join('\n  ')}` : 'all passed (one result per student, statuses, violation counts, saved answers, exactly-once submission)'}`);
console.log(`Total time including setup and checks: ${((performance.now() - t0) / 1000).toFixed(1)} s`);
process.exit(failed.length || errors.length || problems.length ? 1 : 0);
