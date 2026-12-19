// Department-based subjects and exam access for students: each student sees only the subjects
// and exams of their registered department (enforced on the server), department changes by
// staff apply immediately, and students cannot change their own department.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MANAGEMENT, startApp } from './helpers.js';
import { db } from '../src/db/index.js';
import { sendExamReminders } from '../src/services/reminders.js';

const CODES = ['CSE', 'ECE', 'EEE', 'CIVIL', 'MECH', 'AIML', 'CYS', 'DSDA', 'IT', 'EIE', 'AUTO', 'MCT', 'BT', 'CHEM', 'AGRI'];
const Q = [{ questionText: 'Q1', options: ['a', 'b'], correctAnswer: 0, marks: 1, topic: 'T' }];
let t, mg, ad, S, cat;
const students = {}; // code -> { token, user }
const exams = {}; // code -> exam
let legacy;

before(async () => {
  t = await startApp();
  mg = await t.login(MANAGEMENT.identifier, MANAGEMENT.password);
  ad = await t.login('admin', 'admin123');
  S = (await t.api('GET', '/api/academic/structure')).body;
  cat = (await t.api('GET', '/api/subjects/catalogue', { token: mg })).body;
  let n = 0;
  for (const code of CODES) {
    n += 1;
    const d = S.departments.find((x) => x.code === code);
    const r = await t.api('POST', '/api/auth/register', { body: {
      accountType: 'student', name: `Dept Student ${String.fromCharCode(64 + n)}`, email: `dept.${code.toLowerCase()}@example.org`, studentId: `DPT${String(n).padStart(4, '0')}`,
      mobileCountry: 'IN', mobileNumber: `97${String(60000000 + n).padStart(8, '0')}`, password: 'Strong#2026', confirmPassword: 'Strong#2026',
      departmentId: d._id, sectionId: d.sections[0]._id, batchId: S.batches[0]._id,
    } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.user.academic?.departmentId ?? (await db().findOne('users', { _id: r.body.user._id })).departmentId, d._id, 'department saved on the account');
    students[code] = { token: r.body.token, user: r.body.user };
    // management creates one published exam per department (from that department's subjects)
    const sub = cat.departments.find((x) => x.code === code).subjects[0];
    const e = await t.api('POST', '/api/exams', { token: mg, body: { title: `${code} exam`, duration: 10, maxAttempts: 3, status: 'published', subjectId: sub._id, questions: Q } });
    assert.equal(e.status, 201, JSON.stringify(e.body));
    exams[code] = e.body;
  }
  // an exam created before the subject catalogue (no department): visible to everyone, as before
  const g = await t.api('POST', '/api/exams', { token: mg, body: { title: 'General aptitude (legacy)', duration: 10, maxAttempts: 1, status: 'published', subjectId: cat.departments[0].subjects[0]._id, questions: Q } });
  legacy = await db().update('exams', g.body._id, { subjectId: null, departmentId: null, subject: 'Aptitude' }); // as stored before the catalogue
});
after(() => t.stop());

test('each student sees only the subjects of their registered department', async () => {
  for (const code of CODES) {
    const r = await t.api('GET', '/api/subjects/student', { token: students[code].token });
    assert.equal(r.status, 200);
    assert.equal(r.body.department.code, code);
    const expected = cat.departments.find((x) => x.code === code).subjects.filter((s) => s.active).map((s) => s._id).sort();
    assert.deepEqual(r.body.subjects.map((s) => s._id).sort(), expected, `${code}: exactly its own subjects`);
    const first = r.body.subjects.find((s) => s._id === exams[code].subjectId);
    assert.ok(first.examCount >= 1, 'the exam is counted (CSE also has the sample exam)');
  }
  // CSE students do not get ECE subjects and vice versa
  const cse = (await t.api('GET', '/api/subjects/student', { token: students.CSE.token })).body.subjects.map((s) => s.name);
  assert.ok(cse.includes('Data Structures') && !cse.includes('VLSI Design'));
  const ece = (await t.api('GET', '/api/subjects/student', { token: students.ECE.token })).body.subjects.map((s) => s.name);
  assert.ok(ece.includes('VLSI Design') && !ece.includes('Data Structures'));
  // staff-only catalogue stays closed to students
  assert.equal((await t.api('GET', '/api/subjects/catalogue', { token: students.CSE.token })).status, 403);
});

test('each student sees only the exams of their department (plus exams not linked to any department)', async () => {
  for (const code of CODES) {
    const list = (await t.api('GET', '/api/exams', { token: students[code].token })).body;
    const mine = list.filter((e) => e.title.endsWith(' exam'));
    assert.deepEqual(mine.map((e) => e.title), [`${code} exam`], code);
    assert.equal(mine[0].subject, cat.departments.find((x) => x.code === code).subjects[0].name, 'correct subject name');
    assert.ok(list.some((e) => e._id === legacy._id), 'legacy exam still visible');
    assert.ok(list.every((e) => !e.departmentId || e.departmentId === students[code].user.academic?.departmentId || e.departmentId === S.departments.find((x) => x.code === code)._id));
  }
});

test('backend refuses another department\'s exam: details hidden (404), start refused (403)', async () => {
  const s = students.CSE;
  assert.equal((await t.api('GET', `/api/exams/${exams.ECE._id}`, { token: s.token })).status, 404);
  const start = await t.api('POST', '/api/attempts', { token: s.token, body: { examId: exams.ECE._id, media: { camera: true } } });
  assert.equal(start.status, 403);
  assert.equal(start.body.details?.code, 'EXAM_NOT_IN_DEPARTMENT');
  assert.equal((await t.api('POST', '/api/student-faces/verify', { token: s.token, body: { examId: exams.ECE._id, faces: [] } })).status, 404);
  // own department and the legacy exam work
  assert.equal((await t.api('GET', `/api/exams/${exams.CSE._id}`, { token: s.token })).status, 200);
  for (const code of CODES) {
    const r = await t.api('POST', '/api/attempts', { token: students[code].token, body: { examId: exams[code]._id, media: { camera: true } } });
    assert.equal(r.status, 201, `${code}: ${JSON.stringify(r.body)}`);
    const other = CODES[(CODES.indexOf(code) + 1) % CODES.length];
    assert.equal((await t.api('POST', '/api/attempts', { token: students[code].token, body: { examId: exams[other]._id } })).status, 403, `${code} → ${other}`);
  }
  assert.equal((await t.api('POST', '/api/attempts', { token: students.EEE.token, body: { examId: legacy._id, media: { camera: true } } })).status, 201);
});

test('a department change by staff applies immediately; an attempt in progress can still be finished; results stay visible', async () => {
  const s = students.CIVIL;
  const mech = S.departments.find((x) => x.code === 'MECH');
  // CIVIL student has an attempt in progress (started in the previous test): submit an answer later
  const civilAttempt = (await db().find('attempts', { studentId: s.user._id, examId: exams.CIVIL._id }))[0];
  assert.equal(civilAttempt.status, 'in_progress');
  // students cannot change their own department
  const self = await t.api('PUT', '/api/profile/academic', { token: s.token, body: { departmentId: mech._id, sectionId: mech.sections[0]._id, batchId: S.batches[0]._id } });
  assert.equal(self.status, 409);
  assert.equal(self.body.details?.code, 'PROFILE_LOCKED');
  // an administrator moves the student to Mechanical
  const moved = await t.api('PATCH', `/api/users/${s.user._id}/academic`, { token: ad, body: { departmentId: mech._id, sectionId: mech.sections[0]._id, batchId: S.batches[0]._id } });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const subj = (await t.api('GET', '/api/subjects/student', { token: s.token })).body;
  assert.equal(subj.department.code, 'MECH');
  assert.ok(subj.subjects.some((x) => x.name === 'Thermodynamics') && !subj.subjects.some((x) => x.name === 'Surveying'));
  const list = (await t.api('GET', '/api/exams', { token: s.token })).body.map((e) => e.title);
  assert.ok(list.includes('MECH exam'));
  assert.ok(list.includes('CIVIL exam'), 'the exam with an attempt in progress stays listed so it can be finished');
  // the open CIVIL attempt can be resumed and submitted, but no new CIVIL attempt can start
  assert.equal((await t.api('POST', '/api/attempts', { token: s.token, body: { examId: exams.CIVIL._id, media: { camera: true } } })).status, 200);
  const sub = await t.api('POST', `/api/attempts/${civilAttempt._id}/submit`, { token: s.token, body: {} });
  assert.equal(sub.status, 200, JSON.stringify(sub.body));
  assert.equal((await t.api('POST', '/api/attempts', { token: s.token, body: { examId: exams.CIVIL._id } })).status, 403);
  assert.ok(!(await t.api('GET', '/api/exams', { token: s.token })).body.some((e) => e.title === 'CIVIL exam'), 'once finished, the other department\'s exam disappears');
  assert.equal((await t.api('GET', `/api/attempts/${civilAttempt._id}`, { token: s.token })).status, 200, 'the result remains visible');
  assert.equal((await t.api('POST', '/api/attempts', { token: s.token, body: { examId: exams.MECH._id, media: { camera: true } } })).status, 201);
  assert.ok(await db().findOne('auditLogs', { action: 'student.academic-changed', targetId: s.user._id }));
});

test('faculty, management and existing exam rules are unchanged', async () => {
  // staff still see every exam
  const all = (await t.api('GET', '/api/exams', { token: mg })).body;
  for (const code of CODES) assert.ok(all.some((e) => e._id === exams[code]._id));
  // drafts and scheduled exams keep their rules inside the department
  const sub = cat.departments.find((x) => x.code === 'CSE').subjects[1];
  const draft = (await t.api('POST', '/api/exams', { token: mg, body: { title: 'CSE draft', duration: 10, subjectId: sub._id, questions: Q } })).body;
  assert.ok(!(await t.api('GET', '/api/exams', { token: students.CSE.token })).body.some((e) => e._id === draft._id), 'drafts stay hidden');
  const later = new Date(Date.now() + 30 * 60000).toISOString();
  const sched = (await t.api('POST', '/api/exams', { token: mg, body: { title: 'CSE scheduled', duration: 10, subjectId: sub._id, status: 'published', scheduledAt: later, questions: Q } })).body;
  const row = (await t.api('GET', '/api/exams', { token: students.CSE.token })).body.find((e) => e._id === sched._id);
  assert.equal(row.availability, 'upcoming');
  assert.equal((await t.api('POST', '/api/attempts', { token: students.CSE.token, body: { examId: sched._id } })).status, 400, 'not open yet');
  // reminders go only to students of the exam's department
  await sendExamReminders();
  const notes = await db().find('notifications', { type: 'exam-reminder' });
  const ids = new Set(notes.filter((x) => x.title.includes('CSE scheduled')).map((x) => x.userId));
  assert.ok(ids.has(students.CSE.user._id));
  assert.ok(!ids.has(students.ECE.user._id));
});

test('migration links the built-in sample exams to CSE (and nothing else)', async () => {
  const { MIGRATIONS } = await import('../src/db/migrations.js');
  const m = MIGRATIONS.find((x) => x.id === '2026-11-30-01-link-sample-exams');
  const now = new Date().toISOString();
  await db().insert('exams', { _id: 'sample-old', title: 'Computer Networks', subject: 'Computer Networks', status: 'published', createdAt: now });
  await db().insert('exams', { _id: 'own-old', title: 'Computer Networks', subject: 'Networks (my own)', status: 'published', createdAt: now });
  await db().insert('exams', { _id: 'quiz-old', title: 'Quick Demo Quiz (2 minutes)', subject: 'Mixed', status: 'published', createdAt: now });
  await m.up(db());
  const cse = S.departments.find((x) => x.code === 'CSE');
  assert.equal((await db().findOne('exams', { _id: 'sample-old' })).departmentId, cse._id);
  assert.equal((await db().findOne('exams', { _id: 'own-old' })).departmentId ?? null, null, 'a faculty member\'s own exam is not touched');
  assert.equal((await db().findOne('exams', { _id: 'quiz-old' })).departmentId ?? null, null, 'the mixed quick quiz stays general');
});
