// Department-wise examination availability: every supported department has at least 5
// published examinations of its own catalogue subjects, stored in the database with questions;
// students see (and can start) only their department's exams; restarting does not duplicate them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MANAGEMENT, startApp } from './helpers.js';
import { db } from '../src/db/index.js';
import { MIGRATIONS, runMigrations } from '../src/db/migrations.js';
import { DEPARTMENT_EXAMS } from '../src/config/departmentExams.js';

const CODES = ['CSE', 'ECE', 'EEE', 'CIVIL', 'MECH', 'AIML', 'CYS', 'DSDA', 'IT', 'EIE', 'AUTO', 'MCT', 'BT', 'CHEM', 'AGRI'];
let t, S, cat;
const students = {};

before(async () => {
  t = await startApp();
  const mg = await t.login(MANAGEMENT.identifier, MANAGEMENT.password);
  S = (await t.api('GET', '/api/academic/structure')).body;
  cat = (await t.api('GET', '/api/subjects/catalogue', { token: mg })).body;
  let n = 0;
  for (const code of CODES) {
    n += 1;
    const d = S.departments.find((x) => x.code === code);
    const r = await t.api('POST', '/api/auth/register', { body: {
      accountType: 'student', name: `Exam Student ${String.fromCharCode(64 + n)}`, email: `exams.${code.toLowerCase()}@example.org`, studentId: `EXM${String(n).padStart(4, '0')}`,
      mobileCountry: 'IN', mobileNumber: `96${String(50000000 + n).padStart(8, '0')}`, password: 'Strong#2026', confirmPassword: 'Strong#2026',
      departmentId: d._id, sectionId: d.sections[0]._id, batchId: S.batches[0]._id,
    } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    students[code] = { token: r.body.token, deptId: d._id };
  }
});
after(() => t.stop());

test('the sample catalogue covers every department with 5 exams on its own subjects', () => {
  assert.deepEqual(Object.keys(DEPARTMENT_EXAMS).sort(), [...CODES].sort());
  for (const code of CODES) {
    const names = new Set(cat.departments.find((x) => x.code === code).subjects.map((s) => s.name));
    assert.ok(DEPARTMENT_EXAMS[code].length >= 5, code);
    for (const e of DEPARTMENT_EXAMS[code]) {
      assert.ok(names.has(e.subject), `${code}: "${e.subject}" is a ${code} catalogue subject`);
      for (const q of e.questions) {
        assert.equal(q.options.length, 4);
        assert.ok(q.correctAnswer >= 0 && q.correctAnswer < 4);
        assert.ok(q.explanation);
      }
    }
  }
});

test('every department has at least 5 published exams with questions, stored in the database', async () => {
  for (const code of CODES) {
    const d = S.departments.find((x) => x.code === code);
    const exams = (await db().find('exams', { departmentId: d._id })).filter((e) => e.status === 'published' && e.questionCount >= 5);
    assert.ok(exams.length >= 5, `${code}: ${exams.length} published exams`);
    const subjects = new Map((await db().find('subjects', { departmentId: d._id })).map((s) => [s._id, s]));
    for (const e of exams) {
      const s = subjects.get(e.subjectId);
      assert.ok(s, `${code}: "${e.title}" is linked to a ${code} subject`);
      const qs = await db().find('questions', { examId: e._id });
      assert.ok(qs.length >= 1 && qs.length === e.questionCount, `${e.title}: questions stored`);
      assert.equal(e.totalMarks, qs.reduce((a, q) => a + q.marks, 0));
      assert.ok(e.duration > 0 && e.title && e.description);
      const original = ['Data Structures and Algorithms', 'Database Management Systems', 'Computer Networks', 'Programming Fundamentals (MCQ + Coding)'].includes(e.title); // demo samples keep their original subject text
      if (!original) assert.equal(e.subject, s.name);
      if (!['Data Structures and Algorithms', 'Database Management Systems', 'Computer Networks', 'Programming Fundamentals (MCQ + Coding)'].includes(e.title)) assert.ok(e.instructions, `${e.title}: instructions`);
    }
  }
  // the original demo samples are still created on a fresh database
  assert.ok(await db().findOne('exams', { title: 'Quick Demo Quiz (2 minutes)' }));
});

test('each student sees at least 5 exams of their own department and none of another department', async () => {
  for (const code of CODES) {
    const list = (await t.api('GET', '/api/exams', { token: students[code].token })).body;
    const own = list.filter((e) => e.departmentId === students[code].deptId && e.questionCount >= 5);
    assert.ok(own.length >= 5, `${code}: ${own.length} exams visible`);
    assert.ok(list.every((e) => !e.departmentId || e.departmentId === students[code].deptId), `${code}: no other department's exam`);
    // subject cards count the exams
    const subj = (await t.api('GET', '/api/subjects/student', { token: students[code].token })).body;
    assert.ok(subj.subjects.reduce((a, s) => a + s.examCount, 0) >= 5, `${code}: examCount`);
    // exam details include questions without answers; another department's exam is hidden
    const one = (await t.api('GET', `/api/exams/${own[0]._id}`, { token: students[code].token }));
    assert.equal(one.status, 200);
    const other = CODES[(CODES.indexOf(code) + 1) % CODES.length];
    const theirs = (await db().find('exams', { departmentId: students[other].deptId }))[0];
    assert.equal((await t.api('GET', `/api/exams/${theirs._id}`, { token: students[code].token })).status, 404);
    assert.equal((await t.api('POST', '/api/attempts', { token: students[code].token, body: { examId: theirs._id } })).status, 403);
  }
  // a student can start one of their department's sample exams
  const ece = (await t.api('GET', '/api/exams', { token: students.ECE.token })).body.find((e) => e.title.startsWith('Digital Electronics'));
  const start = await t.api('POST', '/api/attempts', { token: students.ECE.token, body: { examId: ece._id, media: { camera: true } } });
  assert.equal(start.status, 201, JSON.stringify(start.body));
  assert.ok(!JSON.stringify(start.body).includes('"correctAnswer"'), 'answers are not sent to students');
});

test('no duplicates: restart and re-running the migration add nothing; existing exams are respected', async () => {
  const before = (await db().find('exams')).length;
  assert.deepEqual(await runMigrations(db(), { log: () => {} }), [], 'already recorded');
  const m = MIGRATIONS.find((x) => x.id === '2026-11-30-02-department-sample-exams');
  assert.match(await m.up(db()), /^0 department sample exams added/, 'departments already have 5');
  assert.equal((await db().find('exams')).length, before);
  // titles are unique within each department
  for (const code of CODES) {
    const titles = (await db().find('exams', { departmentId: students[code].deptId })).map((e) => e.title);
    assert.equal(new Set(titles).size, titles.length, code);
  }
});
