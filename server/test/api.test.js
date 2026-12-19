// Core API flow: authentication, authorization, exam CRUD, MCQ attempt, evaluation,
// violation logging, analytics and candidate management.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { examByTitle, startApp } from './helpers.js';

let t;
before(async () => { t = await startApp(); });
after(() => t.stop());

test('health reports the real storage mode and demo flag', async () => {
  const h = await t.api('GET', '/api/health');
  assert.equal(h.status, 200);
  assert.equal(h.body.db.connected, true);
  if (process.env.MYSQL_TEST_URL) {
    assert.equal(h.body.db.mode, 'mysql');
    assert.equal(h.body.db.warning, null, 'no demo warning when MySQL is connected');
    assert.match(h.body.db.description, /^MySQL .*database "proctor_test_/);
  } else {
    assert.equal(h.body.db.mode, 'json');
    assert.match(h.body.db.warning, /LOCAL DEMO MODE/);
  }
  assert.equal(h.body.demoAccounts, false, 'demo credentials are not advertised on the sign-in page unless SHOW_DEMO_CREDENTIALS=true');
  assert.equal(h.body.execution.enabled, false);
});

test('authentication, roles and logout', async () => {
  const { api, login } = t;
  assert.equal((await api('POST', '/api/auth/login', { body: { username: 'admin', password: 'wrong' } })).status, 401);
  assert.equal((await api('POST', '/api/auth/login', { body: {} })).status, 400);
  const st = await login('student', 'student123');
  const me = await api('GET', '/api/auth/me', { token: st });
  assert.equal(me.body.user.name, 'Demo Student');
  assert.equal(me.body.user.passwordHash, undefined, 'password hash never returned');
  assert.equal((await api('GET', '/api/users', { token: st })).status, 403, 'students cannot access faculty APIs');
  assert.equal((await api('POST', '/api/exams', { token: st, body: {} })).status, 403, 'students cannot create exams');
  assert.equal((await api('GET', '/api/violations', { token: st })).status, 403);
  assert.equal((await api('GET', '/api/exams')).status, 401, 'unauthenticated access blocked');
  assert.equal((await api('GET', '/api/exams', { token: 'garbage' })).status, 401);
  await api('POST', '/api/auth/logout', { token: st });
  assert.equal((await api('GET', '/api/auth/me', { token: st })).status, 401, 'token invalid after logout');
});

test('faculty exam CRUD with validation, difficulty and configurable options', async () => {
  const { api, login } = t;
  const ad = await login('admin', 'admin123');
  assert.equal((await api('POST', '/api/exams', { token: ad, body: { title: 'X', duration: 5, status: 'published', questions: [] } })).status, 400);
  const dup = await api('POST', '/api/exams', { token: ad, body: { title: 'X', duration: 5, questions: [{ questionText: 'q', options: ['a', 'a', 'b', 'c'], correctAnswer: 0, marks: 1, topic: 't' }] } });
  assert.equal(dup.status, 400);
  assert.match(dup.body.error, /different/);
  const noAns = await api('POST', '/api/exams', { token: ad, body: { title: 'X', duration: 5, questions: [{ questionText: 'q', options: ['a', 'b'], correctAnswer: null, marks: 1, topic: 't' }] } });
  assert.match(noAns.body.error, /correct answer/);
  const badPolicy = await api('POST', '/api/exams', { token: ad, body: { title: 'X', duration: 5, violationPolicy: { warnAt: 3, reminderAt: 2, strongWarningAt: 3, flagAt: 4 } } });
  assert.match(badPolicy.body.error, /increase/);

  const created = await api('POST', '/api/exams', { token: ad, body: {
    title: 'Test Exam', subject: 'Test', duration: 5, status: 'draft', aiAssistance: 'concepts',
    questions: [
      { questionText: 'Q1', options: ['a', 'b', 'c', 'd', 'e'], correctAnswer: 4, marks: 2, topic: 'T1', difficulty: 'hard' },
      { questionText: 'Q2', options: ['yes', 'no'], correctAnswer: 1, marks: 1, topic: 'T2' },
    ],
  } });
  assert.equal(created.status, 201);
  assert.equal(created.body.totalMarks, 3);
  assert.equal(created.body.questions[0].options.length, 5);
  assert.equal(created.body.questions[0].difficulty, 'hard');
  assert.equal(created.body.questions[1].difficulty, 'medium');
  assert.equal(created.body.aiAssistance, 'concepts');
  const id = created.body._id;
  const upd = await api('PUT', `/api/exams/${id}`, { token: ad, body: { ...created.body, title: 'Test Exam v2', questions: [created.body.questions[1], created.body.questions[0]] } });
  assert.equal(upd.body.title, 'Test Exam v2');
  assert.equal(upd.body.questions[0].questionText, 'Q2', 'questions reordered');
  assert.equal((await api('PATCH', `/api/exams/${id}/status`, { token: ad, body: { status: 'published' } })).body.status, 'published');
  assert.equal((await api('DELETE', `/api/exams/${id}`, { token: ad })).status, 200);
  assert.equal((await api('GET', `/api/exams/${id}`, { token: ad })).status, 404);
});

test('student MCQ flow: start, save, resume, violations, submit, results, analytics', async () => {
  const { api, login } = t;
  const st = await login('student', 'student123');
  const ad = await login('admin', 'admin123');
  const dsa = await examByTitle(api, st, 'Data Structures');
  assert.equal(dsa.availability, 'available');
  assert.equal((await api('GET', `/api/exams/${dsa._id}`, { token: st })).body.questions, undefined, 'questions not exposed before start');

  const start = await api('POST', '/api/attempts', { token: st, body: { examId: dsa._id, media: { camera: true, microphone: true } } });
  assert.equal(start.status, 201);
  const attempt = start.body;
  assert.equal(attempt.questions.length, 10);
  assert.ok(attempt.questions.every((q) => q.correctAnswer === undefined && q.explanation === undefined), 'answer key hidden during exam');
  assert.equal(attempt.settings.aiAssistance, 'disabled', 'AI assistance disabled by default');
  assert.equal(attempt.escalation.level, 0);

  const resume = await api('POST', '/api/attempts', { token: st, body: { examId: dsa._id } });
  assert.equal(resume.body._id, attempt._id, 'resume returns the same attempt');

  const key = (await api('GET', `/api/exams/${dsa._id}`, { token: ad })).body.questions;
  for (const [i, q] of attempt.questions.entries()) {
    if (i >= 8) continue;
    const correct = key.find((k) => k._id === q._id).correctAnswer;
    const r = await api('PUT', `/api/attempts/${attempt._id}/answers/${q._id}`, { token: st, body: { selected: i < 6 ? correct : (correct + 1) % 4, markedForReview: i === 7 } });
    assert.equal(r.status, 200);
  }
  assert.equal((await api('PUT', `/api/attempts/${attempt._id}/answers/${attempt.questions[0]._id}`, { token: st, body: { selected: 9 } })).status, 400);
  const resumed = await api('GET', `/api/attempts/${attempt._id}`, { token: st });
  assert.equal(Object.keys(resumed.body.answers).length, 8, 'answers persisted on server');

  assert.equal((await api('POST', `/api/attempts/${attempt._id}/violations`, { token: st, body: { type: 'FAKE' } })).status, 400);
  const v1 = await api('POST', `/api/attempts/${attempt._id}/violations`, { token: st, body: { type: 'TAB_SWITCH', questionNumber: 3, occurredAt: new Date().toISOString() } });
  assert.equal(v1.status, 201);
  assert.equal(v1.body.violation.severity, 'high', 'severity assigned server-side');
  assert.ok(v1.body.violation.timestamp);
  assert.equal(v1.body.escalation.level, 1);
  await api('POST', `/api/attempts/${attempt._id}/violations`, { token: st, body: { type: 'WINDOW_BLUR', questionNumber: 4 } });

  const sub = await api('POST', `/api/attempts/${attempt._id}/submit`, { token: st, body: { reason: 'manual' } });
  assert.equal(sub.status, 200);
  assert.equal(sub.body.status, 'submitted');
  assert.equal(sub.body.correctCount, 6);
  assert.equal(sub.body.incorrectCount, 2);
  assert.equal(sub.body.unansweredCount, 2);
  assert.equal(sub.body.score, 6);
  assert.equal(sub.body.percentage, 60);
  assert.equal(sub.body.accuracy, 75);
  assert.equal(sub.body.violationCount, 2, 'informational entries are not counted');
  assert.equal(sub.body.qualifyingViolationCount, 2);
  assert.equal(sub.body.violations.length, 3, 'timeline: 2 violations + the resume (informational)');
  assert.ok(sub.body.violations.some((v) => v.type === 'SESSION_RESUMED' && v.qualifying === false && v.counted === false));
  assert.equal(sub.body.flagged, false);
  assert.ok(sub.body.questionResults[0].explanation);

  assert.equal((await api('PUT', `/api/attempts/${attempt._id}/answers/${attempt.questions[9]._id}`, { token: st, body: { selected: 0 } })).status, 409);
  assert.equal((await api('POST', '/api/attempts', { token: st, body: { examId: dsa._id } })).status, 409, 'attempt limit enforced');

  const an = (await api('GET', '/api/analytics/me', { token: st })).body;
  assert.equal(an.completedExams, 1);
  assert.equal(an.averageScore, 60);
  assert.equal(an.accuracy, 75);
  assert.ok(an.weaknesses.length > 0);
  assert.ok(an.recommendations.some((r) => r.type === 'topic'));
  assert.equal(an.history[0].violationCount, 2);

  const other = await login('student2', 'student123');
  assert.equal((await api('GET', `/api/attempts/${attempt._id}`, { token: other })).status, 403, 'other students cannot read the attempt');

  const ov = (await api('GET', '/api/analytics/overview', { token: ad })).body;
  assert.equal(ov.totals.completedAttempts, 1);
  assert.equal(ov.totals.violations, 2);
  const pv = (await api('GET', '/api/violations?type=TAB_SWITCH&q=demo student', { token: ad })).body;
  assert.equal(pv.violations.length, 1);
  assert.equal(pv.violations[0].questionNumber, 3);
  const report = (await api('GET', `/api/analytics/exams/${dsa._id}`, { token: ad })).body;
  assert.equal(report.summary.attempts, 1);
  assert.equal(report.questionStats.length, 10);
  assert.equal((await api('DELETE', `/api/exams/${dsa._id}`, { token: ad })).status, 409, 'exam with attempts protected');
  assert.equal((await api('GET', '/api/users', { token: ad })).body.find((c) => c.username === 'student').completedExams, 1);
});

test('questions cannot change while an attempt is live', async () => {
  const { api, login } = t;
  const st = await login('student3', 'student123');
  const ad = await login('admin', 'admin123');
  const quiz = await examByTitle(api, st, 'Quick Demo');
  await api('POST', '/api/attempts', { token: st, body: { examId: quiz._id } });
  const full = (await api('GET', `/api/exams/${quiz._id}`, { token: ad })).body;
  const changed = await api('PUT', `/api/exams/${quiz._id}`, { token: ad, body: { ...full, questions: full.questions.slice(1) } });
  assert.equal(changed.status, 409);
  const metaOnly = await api('PUT', `/api/exams/${quiz._id}`, { token: ad, body: { ...full, description: 'Updated description' } });
  assert.equal(metaOnly.status, 200, 'details can still be edited');
});

test('faculty can add a candidate who can then log in', async () => {
  const { api, login } = t;
  const ad = await login('admin', 'admin123');
  const r = await api('POST', '/api/users', { token: ad, body: { name: 'New Student', studentId: 'stu099', password: 'Secret123' } });
  assert.equal(r.status, 201);
  assert.ok(await login('STU099', 'Secret123'));
  assert.equal((await api('POST', '/api/users', { token: ad, body: { name: 'Dup', studentId: 'STU099', password: 'Secret123' } })).status, 409);
});
