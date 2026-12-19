// Student academic details, one-time profile completion for existing accounts, the
// academic-structure API, faculty access scope (all vs assigned departments/sections) on
// every faculty endpoint, and the Results dashboard API (combined filters, pagination,
// class summaries, CSV export, historical class snapshots).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { MANAGEMENT, facultyFields, startApp } from './helpers.js';
import { db } from '../src/db/index.js';

let t;
let admin;
let mgmt;
let S; // academic structure
const dep = (code) => S.departments.find((d) => d.code === code);
const sec = (code, name) => dep(code).sections.find((s) => s.name === name);

// A student created by an earlier version: no department/section/batch.
const legacy = { users: [{ _id: 'legacy-stu', name: 'Old Student', username: 'old2023', usernameKey: 'old2023', studentId: 'OLD2023', studentIdKey: 'OLD2023', role: 'student', passwordHash: bcrypt.hashSync('Legacy#2023', 4), createdAt: '2025-01-01T00:00:00.000Z' }] };

before(async () => {
  t = await startApp({ preload: legacy });
  admin = await t.login('admin', 'admin123');
  mgmt = await t.login(MANAGEMENT.identifier, MANAGEMENT.password);
  S = (await t.api('GET', '/api/academic/structure')).body;
});
after(() => t.stop());

const register = (body) => t.api('POST', '/api/auth/register', { body: { accountType: 'student', mobileCountry: 'IN', password: 'Strong#2026', confirmPassword: 'Strong#2026', ...body } });
let n = 0;
async function newStudent(code, section, batchIdx = 0) {
  n += 1;
  const r = await register({ name: `Student ${String.fromCharCode(64 + n)} ${code}`, email: `s${n}@example.org`, studentId: `${code}${String(n).padStart(4, '0')}`, mobileNumber: `98765${String(10000 + n).slice(-5)}`, departmentId: dep(code)._id, sectionId: sec(code, section)._id, batchId: S.batches[batchIdx]._id });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
async function examWithOneMcq(title) {
  const r = await t.api('POST', '/api/exams', { token: admin, body: { title, duration: 10, status: 'published', maxAttempts: 3, questions: [{ questionText: 'Q', options: ['right', 'wrong'], correctAnswer: 0, marks: 4, topic: 'T' }] } });
  return r.body;
}
async function takeExam(token, exam, correct) {
  const a = (await t.api('POST', '/api/attempts', { token, body: { examId: exam._id } })).body;
  await t.api('PUT', `/api/attempts/${a._id}/answers/${a.questions[0]._id}`, { token, body: { selected: correct ? 0 : 1 } });
  return (await t.api('POST', `/api/attempts/${a._id}/submit`, { token, body: {} })).body;
}

test('the academic structure comes from the database (defaults inserted by migration)', () => {
  // the six original defaults first, then the departments added with the subject catalogue
  assert.deepEqual(S.departments.map((d) => d.code).slice(0, 6), ['CSE', 'IT', 'ECE', 'EEE', 'MECH', 'CIVIL']);
  assert.deepEqual(S.departments.map((d) => d.code).slice(6), ['AIML', 'CYS', 'DSDA', 'EIE', 'AUTO', 'MCT', 'BT', 'CHEM', 'AGRI']);
  assert.ok(S.departments.every((d) => d.sections.length === 3));
  assert.deepEqual(dep('CSE').sections.map((s) => s.name), ['A', 'B', 'C']);
  assert.equal(S.batches.length, 4);
  assert.match(S.batches[0].label, /^\d{4}-\d{4}$/);
});

test('registration validates department, section (must belong to the department) and batch on the server', async () => {
  const base = { name: 'Valid Name', email: 'acad@example.org', studentId: 'ACAD0001', mobileNumber: '9876500001' };
  const none = await register(base);
  assert.equal(none.status, 400);
  assert.deepEqual(Object.keys(none.body.details.fields).sort(), ['batchId', 'departmentId', 'sectionId']);
  const wrongSection = await register({ ...base, departmentId: dep('CSE')._id, sectionId: sec('ECE', 'A')._id, batchId: S.batches[0]._id });
  assert.equal(wrongSection.body.details.fields.sectionId, 'Select a section of the chosen department');
  const bogus = await register({ ...base, departmentId: 'x" OR 1=1 --', sectionId: 'nope', batchId: 'nope' });
  assert.equal(bogus.status, 400);
  const both = await register({ ...base, email: 'bad', departmentId: '' });
  assert.ok(both.body.details.fields.email && both.body.details.fields.departmentId, 'account and academic errors reported together');
  const ok = await register({ ...base, departmentId: dep('CSE')._id, sectionId: sec('CSE', 'A')._id, batchId: S.batches[0]._id });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.user.profileComplete, true);
  assert.equal(ok.body.user.academic.departmentCode, 'CSE');
  assert.equal(ok.body.user.academic.sectionName, 'A');
  const dupRoll = await register({ ...base, email: 'other@example.org', studentId: 'acad0001', mobileNumber: '9876500002', departmentId: dep('IT')._id, sectionId: sec('IT', 'A')._id, batchId: S.batches[0]._id });
  assert.equal(dupRoll.status, 409, 'duplicate roll number rejected regardless of case');
  const role = await register({ ...base, email: 'r@example.org', studentId: 'ROLE0001', mobileNumber: '9876500003', role: 'admin', accessScope: 'all', departmentId: dep('CSE')._id, sectionId: sec('CSE', 'A')._id, batchId: S.batches[0]._id });
  assert.equal(role.body.user.role, 'student', 'role/scope in the body are ignored');
});

test('existing accounts are not re-registered: they complete the academic profile once, then it is locked', async () => {
  const login = await t.api('POST', '/api/auth/login', { body: { identifier: 'OLD2023', password: 'Legacy#2023' } });
  assert.equal(login.status, 200, 'existing account still signs in');
  assert.equal(login.body.user.profileComplete, false);
  const tok = login.body.token;
  const exam = await examWithOneMcq('Profile gate');
  const blocked = await t.api('POST', '/api/attempts', { token: tok, body: { examId: exam._id } });
  assert.equal(blocked.body.details.code, 'PROFILE_INCOMPLETE');
  const badSave = await t.api('PUT', '/api/profile/academic', { token: tok, body: { departmentId: dep('CSE')._id } });
  assert.equal(badSave.status, 400);
  const save = await t.api('PUT', '/api/profile/academic', { token: tok, body: { departmentId: dep('ECE')._id, sectionId: sec('ECE', 'B')._id, batchId: S.batches[1]._id } });
  assert.equal(save.status, 200);
  assert.equal(save.body.user.profileComplete, true);
  assert.equal((await t.api('GET', '/api/auth/me', { token: tok })).body.user.profileComplete, true, 'not asked again');
  const again = await t.api('PUT', '/api/profile/academic', { token: tok, body: { departmentId: dep('CSE')._id, sectionId: sec('CSE', 'A')._id, batchId: S.batches[0]._id } });
  assert.equal(again.body.details.code, 'PROFILE_LOCKED', 'students cannot move themselves between classes');
  assert.equal((await t.api('POST', '/api/attempts', { token: tok, body: { examId: exam._id } })).status, 201);
  assert.equal((await t.api('PUT', '/api/profile/academic', { token: admin, body: {} })).status, 403, 'faculty use the candidate page instead');
});

test('attempts keep a snapshot of the class: moving a student later does not move their past results', async () => {
  const s = await newStudent('CSE', 'B');
  const exam = await examWithOneMcq('Snapshot exam');
  const r1 = await takeExam(s.token, exam, true);
  assert.equal(r1.academicSnapshot.section, 'B');
  const moved = await t.api('PATCH', `/api/users/${s.user._id}/academic`, { token: admin, body: { departmentId: dep('CSE')._id, sectionId: sec('CSE', 'C')._id, batchId: S.batches[0]._id } });
  assert.equal(moved.status, 200);
  const r2 = await takeExam(s.token, exam, false);
  assert.equal(r2.academicSnapshot.section, 'C');
  const inB = (await t.api('GET', `/api/results?sectionId=${sec('CSE', 'B')._id}&examId=${exam._id}`, { token: admin })).body;
  assert.deepEqual(inB.rows.map((r) => r._id), [r1._id], 'section B keeps the first result');
  const detail = (await t.api('GET', `/api/users/${s.user._id}`, { token: admin })).body;
  assert.equal(detail.academic.sectionName, 'C');
  assert.equal(detail.academicHistory.length, 1);
  assert.equal(detail.academicHistory[0].section, 'B');
  assert.equal(detail.analytics.completedExams, 2, 'historical records preserved');
});

test('results API: combined filters, search, status, dates, pagination, summaries and CSV', async () => {
  const exam = await examWithOneMcq('Filter exam');
  const people = [];
  for (const [code, section, ok] of [['IT', 'A', true], ['IT', 'A', false], ['IT', 'B', true], ['EEE', 'A', true], ['EEE', 'A', true]]) {
    const s = await newStudent(code, section);
    people.push(s);
    await takeExam(s.token, exam, ok);
  }
  const inProgress = await newStudent('IT', 'A');
  await t.api('POST', '/api/attempts', { token: inProgress.token, body: { examId: exam._id } });
  const q = async (qs) => (await t.api('GET', `/api/results?examId=${exam._id}&${qs}`, { token: admin })).body;

  const all = await q('');
  assert.equal(all.total, 6);
  assert.equal(all.summary.attempts, 5, 'summary covers submitted attempts');
  assert.equal(all.summary.inProgress, 1);
  assert.equal(all.summary.passRate, 80);
  const it = await q(`departmentId=${dep('IT')._id}`);
  assert.equal(it.total, 4);
  const itA = await q(`departmentId=${dep('IT')._id}&sectionId=${sec('IT', 'A')._id}&status=submitted`);
  assert.equal(itA.total, 2, 'department + section + status combined');
  assert.equal(itA.summary.averagePercentage, 50);
  assert.equal((await q(`departmentId=${dep('IT')._id}&status=in_progress`)).total, 1);
  assert.equal((await q('status=failed')).total, 1);
  const search = await q(`q=${encodeURIComponent(people[3].user.studentId.toLowerCase())}`);
  assert.deepEqual(search.rows.map((r) => r.studentCode), [people[3].user.studentId], 'roll-number search, case-insensitive');
  assert.equal((await q('q=%25')).total, 0, 'search wildcards are literal');
  assert.equal((await q(`batchId=${S.batches[1]._id}`)).total, 0);
  const tomorrow = new Date(Date.now() + 86400e3).toISOString().slice(0, 10);
  assert.equal((await q(`from=${tomorrow}`)).total, 0);
  assert.equal((await q(`to=${tomorrow}`)).total, 6);
  const p1 = await q('pageSize=5&page=1&sort=name_asc');
  const p2 = await q('pageSize=5&page=2&sort=name_asc');
  assert.equal(p1.rows.length, 5);
  assert.equal(p2.rows.length, 1);
  assert.equal(p1.pages, 2);
  assert.equal(new Set([...p1.rows, ...p2.rows].map((r) => r._id)).size, 6, 'pages do not overlap');
  const byClass = Object.fromEntries(all.byClass.map((c) => [`${c.department}/${c.section}`, c]));
  assert.equal(byClass['Information Technology/A'].attempts, 2);
  assert.equal(byClass['Electrical and Electronics Engineering/A'].passRate, 100);
  assert.equal((await t.api('GET', '/api/results?status=nonsense', { token: admin })).status, 400);
  assert.equal((await t.api('GET', '/api/results?departmentId=bad%20id', { token: admin })).status, 400);

  const csv = await fetch(`${t.base}/api/results/export.csv?examId=${exam._id}&departmentId=${dep('EEE')._id}`, { headers: { Authorization: `Bearer ${admin}` } });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const text = await csv.text();
  const lines = text.trim().split('\r\n');
  assert.equal(lines.length, 3, 'header + 2 EEE rows');
  assert.match(lines[0], /Roll number,Name,Department,Section,Batch,Exam/);
});

test('faculty access scope: assigned faculty see only their department/section on every endpoint', async () => {
  // A teacher registers, is approved with access to IT section A only.
  const reg = await t.api('POST', '/api/auth/register', { body: { accountType: 'teacher', name: 'Ravi Teacher', email: 'ravi.t@college.edu', mobileCountry: 'IN', mobileNumber: '9123450000', password: 'Teach#2026x', confirmPassword: 'Teach#2026x', departmentId: dep('IT')._id, ...facultyFields() } });
  assert.equal(reg.status, 201);
  const fac = (await t.api('GET', '/api/users/faculty', { token: mgmt })).body.find((f) => f.email === 'ravi.t@college.edu');
  assert.equal(fac.access.accessScope, 'assigned', 'self-registered faculty start with no data access');
  assert.equal(fac.homeDepartment, 'Information Technology');
  const noScope = await t.api('PATCH', `/api/users/faculty/${fac._id}`, { token: mgmt, body: { action: 'approve' } });
  assert.equal(noScope.status, 400, 'approval must state the access level');
  const ok = await t.api('PATCH', `/api/users/faculty/${fac._id}`, { token: mgmt, body: { action: 'approve', accessScope: 'assigned', assignments: [{ departmentId: dep('IT')._id, sectionId: sec('IT', 'A')._id }] } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.access.assignments[0].sectionName, 'A');
  const ravi = await t.login('ravi.t@college.edu', 'Teach#2026x');
  const me = (await t.api('GET', '/api/auth/me', { token: ravi })).body.user;
  assert.equal(me.access.accessScope, 'assigned');

  const results = (await t.api('GET', '/api/results?pageSize=100', { token: ravi })).body;
  assert.ok(results.total > 0);
  assert.ok(results.rows.every((r) => r.department === 'Information Technology' && r.section === 'A'), 'only IT-A results');
  const asked = (await t.api('GET', `/api/results?departmentId=${dep('EEE')._id}`, { token: ravi })).body;
  assert.equal(asked.total, 0, 'asking for another department returns nothing');
  const opts = (await t.api('GET', '/api/results/options', { token: ravi })).body;
  assert.equal(opts.allDepartments, false);
  assert.deepEqual(opts.departments.map((d) => d.code), ['IT']);
  assert.deepEqual(opts.departments[0].sections.map((s) => s.name), ['A']);

  const all = (await t.api('GET', '/api/results?pageSize=100', { token: admin })).body;
  const other = all.rows.find((r) => r.department !== 'Information Technology');
  assert.equal((await t.api('GET', `/api/attempts/${other._id}`, { token: ravi })).status, 404, 'other classes\' attempts are invisible');
  assert.equal((await t.api('PATCH', `/api/attempts/${other._id}/review`, { token: ravi, body: { status: 'no_concern' } })).status, 404);
  assert.equal((await t.api('GET', `/api/users/${other.studentId}`, { token: ravi })).status, 404);
  const cands = (await t.api('GET', '/api/users', { token: ravi })).body;
  assert.ok(cands.length > 0 && cands.every((c) => c.department === 'IT' && c.section === 'A'));
  const viol = (await t.api('GET', '/api/violations', { token: ravi })).body;
  assert.ok(viol.violations.every((v) => results.rows.some((r) => r._id === v.attemptId)));
  const ov = (await t.api('GET', '/api/analytics/overview', { token: ravi })).body;
  assert.equal(ov.totals.completedAttempts, results.rows.filter((r) => r.status === 'submitted').length);
  assert.equal(ov.totals.pendingFaculty, 0);

  // Only management manages faculty; only all-access administrators the academic structure.
  assert.equal((await t.api('GET', '/api/users/faculty', { token: ravi })).status, 403);
  assert.equal((await t.api('PATCH', `/api/users/faculty/${fac._id}`, { token: ravi, body: { action: 'set-access', accessScope: 'all' } })).status, 403, 'cannot widen own access');
  assert.equal((await t.api('POST', '/api/academic/departments', { token: ravi, body: { code: 'AIML', name: 'AI and ML' } })).status, 403);
  // Scoped faculty may only create students in their own class.
  const outside = await t.api('POST', '/api/users', { token: ravi, body: { name: 'New One', studentId: 'NEW00001', password: 'Strong#2026', departmentId: dep('EEE')._id, sectionId: sec('EEE', 'A')._id, batchId: S.batches[0]._id } });
  assert.equal(outside.status, 403);
  const inside = await t.api('POST', '/api/users', { token: ravi, body: { name: 'New One', studentId: 'NEW00001', password: 'Strong#2026', departmentId: dep('IT')._id, sectionId: sec('IT', 'A')._id, batchId: S.batches[0]._id } });
  assert.equal(inside.status, 201);
  // Students never reach faculty endpoints.
  const st = await t.login('student', 'student123');
  for (const url of ['/api/results', '/api/results/options', '/api/results/export.csv', '/api/users', '/api/violations', '/api/users/faculty']) {
    assert.equal((await t.api('GET', url, { token: st })).status, 403, url);
  }
  assert.equal((await t.api('GET', '/api/results')).status, 401);
  // Management can widen access later.
  const widened = await t.api('PATCH', `/api/users/faculty/${fac._id}`, { token: mgmt, body: { action: 'set-access', accessScope: 'all' } });
  assert.equal(widened.body.access.accessScope, 'all');
});

test('administrators manage the academic structure; entries in use are deactivated, not deleted', async () => {
  // (AIML now comes with the subject catalogue, so a new department is used here)
  const d = await t.api('POST', '/api/academic/departments', { token: admin, body: { code: 'nano', name: 'Nanotechnology' } });
  assert.equal(d.status, 201);
  assert.equal(d.body.code, 'NANO');
  assert.equal((await t.api('POST', '/api/academic/departments', { token: admin, body: { code: 'NANO', name: 'dup' } })).status, 409);
  assert.equal((await t.api('POST', '/api/academic/sections', { token: admin, body: { departmentId: d.body._id, name: 'a' } })).body.name, 'A');
  assert.equal((await t.api('POST', '/api/academic/batches', { token: admin, body: { startYear: 2027, endYear: 2031 } })).body.label, '2027-2031');
  assert.equal((await t.api('POST', '/api/academic/batches', { token: admin, body: { startYear: 2027, endYear: 2020 } })).status, 400);
  await t.api('PATCH', `/api/academic/departments/${dep('CIVIL')._id}`, { token: admin, body: { active: false } });
  const pub = (await t.api('GET', '/api/academic/structure')).body;
  assert.ok(!pub.departments.some((x) => x.code === 'CIVIL'), 'inactive entries hidden from registration');
  const manage = (await t.api('GET', '/api/academic/structure/manage', { token: admin })).body;
  assert.ok(manage.departments.some((x) => x.code === 'CIVIL' && x.active === false));
  assert.ok(manage.departments.find((x) => x.code === 'IT').inUse > 0);
  assert.equal(await db().count('departments', { code: 'CIVIL' }), 1, 'not deleted');
});
