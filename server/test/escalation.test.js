// Proctoring escalation and AUTOMATIC SUBMISSION after 3 qualifying violations:
// server-side counting, the qualifying/informational policy, de-duplication of continuing
// events, simultaneous events, idempotent finalisation (manual, exit, timer, threshold),
// finalized attempts cannot be continued, faculty flag/review with audit history.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { escalationView } from '../src/services/escalation.js';
import { QUALIFYING_TYPES, VIOLATION_TYPES } from '../src/constants.js';
import { db } from '../src/db/index.js';

let t;
let ad;
before(async () => {
  t = await startApp();
  ad = await t.login('admin', 'admin123');
});
after(() => t.stop());

// A fresh published exam with two MCQs (answer index 0 is correct).
async function makeExam(policy = {}, extra = {}) {
  const r = await t.api('POST', '/api/exams', { token: ad, body: {
    title: `Exam ${Math.random().toString(36).slice(2, 8)}`, duration: 10, status: 'published', maxAttempts: 1, violationPolicy: policy, ...extra,
    questions: [
      { questionText: 'Q1', options: ['right', 'wrong'], correctAnswer: 0, marks: 2, topic: 'T' },
      { questionText: 'Q2', options: ['right', 'wrong'], correctAnswer: 0, marks: 3, topic: 'T' },
    ],
  } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const start = async (token, examId) => (await t.api('POST', '/api/attempts', { token, body: { examId } })).body;
const log = (token, a, type, at = new Date()) => t.api('POST', `/api/attempts/${a._id}/violations`, { token, body: { type, questionNumber: 1, occurredAt: at.toISOString() } });

test('the qualifying policy is one explicit list, and informational types are never qualifying', () => {
  for (const ty of ['TAB_SWITCH', 'WINDOW_BLUR', 'CAMERA_DISABLED', 'NO_FACE', 'MULTIPLE_FACES', 'LOOKING_AWAY', 'GAZE_AWAY', 'REPEATED_LOOKING_AWAY', 'PHONE_DETECTED']) assert.ok(QUALIFYING_TYPES.has(ty), ty);
  for (const ty of ['MICROPHONE_DISABLED', 'AUDIO_ACTIVITY', 'TRACKING_DEGRADED', 'NAVIGATION_ATTEMPT', 'CONNECTION_LOST', 'SESSION_RESUMED', 'MEDIA_UNAVAILABLE_AT_START']) assert.ok(!QUALIFYING_TYPES.has(ty), ty);
  for (const ty of QUALIFYING_TYPES) assert.ok(VIOLATION_TYPES[ty], `${ty} is a known type`);
});

test('escalation levels for a limit of 3, and for automatic submission turned off', () => {
  assert.deepEqual([0, 1, 2, 3, 5].map((c) => escalationView(c, 3).key), ['none', 'warning', 'final_warning', 'auto_submitted', 'auto_submitted']);
  assert.equal(escalationView(1, 3).remaining, 2);
  assert.match(escalationView(2, 3).message, /One more qualifying proctoring violation will submit your exam/);
  assert.deepEqual([0, 1, 4, 5].map((c) => escalationView(c, 0, { flagAt: 4 }).key), ['none', 'warning', 'flagged', 'flagged']);
  assert.equal(escalationView(9, 0, { flagAt: 4 }).autoSubmitted, false);
});

test('1st and 2nd qualifying violations warn; duplicates merge; informational events never count; the 3rd submits automatically', async () => {
  const st = await t.login('student', 'student123');
  const exam = await makeExam();
  const a = await start(st, exam._id);
  assert.equal(a.autoSubmitAt, 3);
  assert.equal(a.qualifyingViolationCount, 0);
  assert.equal((await t.api('PUT', `/api/attempts/${a._id}/answers/${a.questions[0]._id}`, { token: st, body: { selected: 0 } })).status, 200);

  const e1 = await log(st, a, 'TAB_SWITCH');
  assert.equal(e1.status, 201);
  assert.equal(e1.body.qualifying, true);
  assert.equal(e1.body.qualifyingCount, 1);
  assert.equal(e1.body.escalation.key, 'warning');
  assert.equal(e1.body.escalation.remaining, 2);
  const dup = await log(st, a, 'TAB_SWITCH', new Date(Date.now() + 2000));
  assert.equal(dup.body.merged, true, 'same continuing event within the 10 s window');
  assert.equal(dup.body.qualifyingCount, 1);
  for (const info of ['MICROPHONE_DISABLED', 'AUDIO_ACTIVITY', 'NAVIGATION_ATTEMPT', 'CONNECTION_LOST', 'TRACKING_DEGRADED']) {
    const r = await log(st, a, info);
    assert.equal(r.body.qualifying, false, info);
    assert.equal(r.body.qualifyingCount, 1, `${info} does not count`);
  }
  const e2 = await log(st, a, 'GAZE_AWAY');
  assert.equal(e2.body.escalation.key, 'final_warning');
  assert.equal(e2.body.escalation.remaining, 1);
  assert.equal(e2.body.autoSubmitted, undefined);
  // Answers can still be saved before the 3rd violation.
  await t.api('PUT', `/api/attempts/${a._id}/answers/${a.questions[1]._id}`, { token: st, body: { selected: 1 } });

  const e3 = await log(st, a, 'PHONE_DETECTED');
  assert.equal(e3.status, 201);
  assert.equal(e3.body.autoSubmitted, true);
  assert.equal(e3.body.submitReason, 'violation_threshold');
  assert.equal(e3.body.escalation.key, 'auto_submitted');
  assert.equal(e3.body.score, 2, 'saved answers evaluated: Q1 right (2 marks), Q2 wrong');

  const result = (await t.api('GET', `/api/attempts/${a._id}`, { token: st })).body;
  assert.equal(result.status, 'submitted');
  assert.equal(result.submitReason, 'violation_threshold');
  assert.equal(result.qualifyingViolationCount, 3);
  assert.equal(result.flagged, true);
  assert.equal(result.review.status, 'pending');
  assert.ok(result.startedAt && result.submittedAt);
  assert.deepEqual(result.escalationHistory.map((h) => h.key), ['warning', 'final_warning', 'auto_submitted']);
  const timeline = result.violations.map((v) => v.type);
  assert.ok(timeline.includes('NAVIGATION_ATTEMPT') && timeline.includes('PHONE_DETECTED'), 'full timeline kept');

  // The finalized attempt cannot be continued in any way.
  const save = await t.api('PUT', `/api/attempts/${a._id}/answers/${a.questions[1]._id}`, { token: st, body: { selected: 0 } });
  assert.equal(save.status, 409);
  assert.equal(save.body.details.code, 'ATTEMPT_FINALIZED');
  assert.equal(save.body.details.submitReason, 'violation_threshold');
  assert.equal((await log(st, a, 'TAB_SWITCH', new Date(Date.now() + 60000))).status, 409);
  const resume = await t.api('POST', '/api/attempts', { token: st, body: { examId: exam._id } });
  assert.equal(resume.status, 409, 'no new attempt (1 allowed) and no resume');
  const again = await t.api('POST', `/api/attempts/${a._id}/submit`, { token: st, body: { reason: 'manual' } });
  assert.equal(again.status, 200);
  assert.equal(again.body.alreadySubmitted, true);
  assert.equal(again.body.submitReason, 'violation_threshold', 'a later submit does not change the reason or score');
  assert.equal(again.body.score, 2);
  assert.equal(await db().count('performance', { attemptId: a._id }), 1, 'evaluated exactly once');

  // Faculty see it flagged and can review it (audit history; notes hidden from students).
  const pv = (await t.api('GET', '/api/violations?flagged=true', { token: ad })).body;
  assert.ok(pv.attempts.some((x) => x.attemptId === a._id && x.flagged));
  assert.equal((await t.api('PATCH', `/api/attempts/${a._id}/review`, { token: st, body: { status: 'no_concern' } })).status, 403);
  assert.equal((await t.api('PATCH', `/api/attempts/${a._id}/review`, { token: ad, body: { status: 'guilty' } })).status, 400);
  await t.api('PATCH', `/api/attempts/${a._id}/review`, { token: ad, body: { status: 'concern_noted', note: 'Discuss with student' } });
  const rv = await t.api('PATCH', `/api/attempts/${a._id}/review`, { token: ad, body: { status: 'no_concern', note: 'Phone was a calculator' } });
  assert.equal(rv.body.review.history.length, 2);
  assert.equal((await t.api('GET', `/api/attempts/${a._id}`, { token: st })).body.review.note, undefined);
});

test('simultaneous violation events: counted one at a time, finalized exactly once', async () => {
  const st = await t.login('student2', 'student123');
  const exam = await makeExam({ dedupeSeconds: 0 });
  const a = await start(st, exam._id);
  await t.api('PUT', `/api/attempts/${a._id}/answers/${a.questions[0]._id}`, { token: st, body: { selected: 0 } });
  const types = ['TAB_SWITCH', 'WINDOW_BLUR', 'NO_FACE', 'MULTIPLE_FACES', 'LOOKING_AWAY', 'GAZE_AWAY', 'PHONE_DETECTED', 'CAMERA_DISABLED'];
  const rs = await Promise.all(types.map((ty) => log(st, a, ty)));
  const auto = rs.filter((r) => r.body.autoSubmitted);
  assert.equal(auto.length, 1, 'exactly one request triggers the submission');
  assert.equal(rs.filter((r) => r.status === 201).length, 3, 'exactly three violations recorded');
  assert.equal(rs.filter((r) => r.status === 409).length, types.length - 3, 'the rest arrive after finalisation');
  assert.equal(await db().count('violations', { attemptId: a._id, qualifying: true }), 3);
  assert.equal(await db().count('performance', { attemptId: a._id }), 1);
  const done = await db().findOne('attempts', { _id: a._id });
  assert.equal(done.score, 2);
});

test('duplicate / simultaneous submit requests and the explicit-exit reason', async () => {
  const st = await t.login('student3', 'student123');
  const exam = await makeExam();
  const a = await start(st, exam._id);
  await t.api('PUT', `/api/attempts/${a._id}/answers/${a.questions[1]._id}`, { token: st, body: { selected: 0 } });
  const rs = await Promise.all([1, 2, 3].map(() => t.api('POST', `/api/attempts/${a._id}/submit`, { token: st, body: { reason: 'exit' } })));
  assert.ok(rs.every((r) => r.status === 200));
  assert.equal(rs.filter((r) => r.body.alreadySubmitted).length, 2);
  assert.ok(rs.every((r) => r.body.score === 3 && r.body.submitReason === 'exit'));
  assert.equal(await db().count('performance', { attemptId: a._id }), 1);
});

test('clients cannot choose the submit reason: early "timeout" becomes manual, "violation_threshold" is ignored', async () => {
  const st = await t.login('student', 'student123');
  for (const asked of ['timeout', 'violation_threshold']) {
    const exam = await makeExam();
    const a = await start(st, exam._id);
    const r = await t.api('POST', `/api/attempts/${a._id}/submit`, { token: st, body: { reason: asked } });
    assert.equal(r.body.submitReason, 'manual');
  }
});

test('timer expiry: the deadline finalizes the attempt (reason timeout) and blocks further events and saves', async () => {
  const st = await t.login('student2', 'student123');
  const exam = await makeExam();
  const a = await start(st, exam._id);
  await t.api('PUT', `/api/attempts/${a._id}/answers/${a.questions[0]._id}`, { token: st, body: { selected: 0 } });
  await db().update('attempts', a._id, { expiresAt: new Date(Date.now() - 120000).toISOString() });
  const v = await log(st, a, 'TAB_SWITCH');
  assert.equal(v.status, 409);
  assert.equal(v.body.details.submitReason, 'timeout');
  const r = (await t.api('GET', `/api/attempts/${a._id}`, { token: st })).body;
  assert.equal(r.status, 'submitted');
  assert.equal(r.score, 2, 'answers saved before the deadline count');
});

test('per-exam limits: 2 violations, or automatic submission turned off (flag only)', async () => {
  const st = await t.login('student3', 'student123');
  const strict = await makeExam({ autoSubmitAt: 2 });
  const a = await start(st, strict._id);
  assert.equal((await log(st, a, 'TAB_SWITCH')).body.escalation.key, 'final_warning');
  assert.equal((await log(st, a, 'NO_FACE')).body.autoSubmitted, true);

  const off = await makeExam({ autoSubmitAt: 0, flagAt: 3 });
  const b = await start(st, off._id);
  for (const ty of ['TAB_SWITCH', 'WINDOW_BLUR', 'NO_FACE', 'MULTIPLE_FACES']) await log(st, b, ty);
  const live = (await t.api('GET', `/api/attempts/${b._id}`, { token: st })).body;
  assert.equal(live.status, 'in_progress', 'never auto-submitted when turned off');
  assert.equal(live.escalation.flagged, true);
  const bad = await t.api('POST', '/api/exams', { token: ad, body: { title: 'x', duration: 5, violationPolicy: { autoSubmitAt: 1 } } });
  assert.equal(bad.status, 400, 'a limit of 1 is rejected (a single event never ends an exam)');
});

test('attempts already in progress before the upgrade keep the old rule (no automatic submission)', async () => {
  const st = await t.login('student', 'student123');
  const exam = await makeExam();
  const a = await start(st, exam._id);
  await db().update('attempts', a._id, { autoSubmitAt: 0 }); // what migration 03 sets for legacy in-progress attempts
  for (const ty of ['TAB_SWITCH', 'WINDOW_BLUR', 'NO_FACE', 'PHONE_DETECTED']) await log(st, a, ty);
  assert.equal((await db().findOne('attempts', { _id: a._id })).status, 'in_progress');
});

test('a student cannot log events on someone else\'s attempt, and unknown types are rejected', async () => {
  const st = await t.login('student', 'student123');
  const other = await t.login('student2', 'student123');
  const exam = await makeExam();
  const a = await start(st, exam._id);
  assert.equal((await log(other, a, 'TAB_SWITCH')).status, 403);
  assert.equal((await log(st, a, 'NOT_A_TYPE')).status, 400);
  assert.equal((await log(st, a, 'TAB_SWITCH')).status, 201);
});
