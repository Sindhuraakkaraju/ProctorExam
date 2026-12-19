// Subject catalogue (departments → specializations → subjects), management-only faculty
// subject assignments, and exam creation restricted to a faculty member's assigned subjects.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MANAGEMENT, facultyFields, startApp } from './helpers.js';
import { db } from '../src/db/index.js';
import { SUBJECT_CATALOGUE, nameKey } from '../src/config/subjectCatalogue.js';

let t, mg, ad, fac, facUser, cat;
const dep = (code) => cat.departments.find((d) => d.code === code);
const subj = (code, name) => dep(code).subjects.find((s) => s.name === name);
const Q = [{ questionText: 'Q1', options: ['a', 'b'], correctAnswer: 0, marks: 1, topic: 'T' }];

before(async () => {
  t = await startApp();
  mg = await t.login(MANAGEMENT.identifier, MANAGEMENT.password);
  ad = await t.login('admin', 'admin123');
  const S = (await t.api('GET', '/api/academic/structure')).body;
  const reg = await t.api('POST', '/api/auth/register', { body: { accountType: 'teacher', name: 'Ravi Kumar', email: 'ravi.kumar@college.edu', mobileCountry: 'IN', mobileNumber: '9123456781', password: 'Faculty#2026', confirmPassword: 'Faculty#2026', departmentId: S.departments.find((d) => d.code === 'ECE')._id, ...facultyFields() } });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.pending, true, 'registration still creates a PENDING account');
  facUser = reg.body.user;
  assert.equal((await t.api('PATCH', `/api/users/faculty/${facUser._id}`, { token: mg, body: { action: 'approve', accessScope: 'all' } })).status, 200);
  fac = await t.login('ravi.kumar@college.edu', 'Faculty#2026');
  cat = (await t.api('GET', '/api/subjects/catalogue', { token: mg })).body;
});
after(() => t.stop());

test('catalogue: 15 engineering departments with their subjects, no duplicates', () => {
  const codes = cat.departments.map((d) => d.code);
  for (const c of ['CSE', 'ECE', 'EEE', 'CIVIL', 'MECH', 'AIML', 'CYS', 'DSDA', 'IT', 'EIE', 'AUTO', 'MCT', 'BT', 'CHEM', 'AGRI']) assert.ok(codes.includes(c), c);
  assert.equal(dep('CSE').subjects.length, 40);
  for (const c of ['ECE', 'EEE', 'CIVIL', 'MECH']) assert.equal(dep(c).subjects.length, 35, c);
  for (const c of ['AIML', 'CYS', 'DSDA']) assert.equal(dep(c).subjects.length, 20, c);
  for (const c of ['IT', 'EIE', 'AUTO', 'MCT', 'BT', 'CHEM', 'AGRI']) assert.ok(dep(c).subjects.length >= 20, c);
  for (const d of cat.departments) {
    const keys = d.subjects.map((s) => nameKey(s.name));
    assert.equal(new Set(keys).size, keys.length, `${d.code}: duplicate subject`);
    assert.ok(d.specializations.length >= 3, `${d.code}: specializations`);
  }
  const allCodes = cat.departments.flatMap((d) => d.subjects.map((s) => s.code));
  assert.equal(new Set(allCodes).size, allCodes.length, 'subject codes are unique');
  assert.equal(cat.totals.subjects, SUBJECT_CATALOGUE.reduce((n, d) => n + d.subjects.length, 0));
  assert.ok(subj('CSE', 'Data Structures').specializationName, 'subjects mapped to specializations');
});

test('the catalogue migration is additive: running it again adds nothing and keeps edits', async () => {
  const { MIGRATIONS } = await import('../src/db/migrations.js');
  const m = MIGRATIONS.find((x) => x.id === '2026-11-28-01-subject-catalogue');
  const before = await db().count('subjects');
  const s = subj('CIVIL', 'Surveying');
  await db().update('subjects', s._id, { description: 'kept' });
  assert.match(await m.up(db()), /0 departments, 0 specializations, 0 subjects added/);
  assert.equal(await db().count('subjects'), before);
  assert.equal((await db().findOne('subjects', { _id: s._id })).description, 'kept');
});

test('only management manages the catalogue; duplicates (including spelling variants) are refused', async () => {
  const ece = dep('ECE');
  assert.equal((await t.api('POST', '/api/subjects/subjects', { token: fac, body: { departmentId: ece._id, name: 'X Subject' } })).status, 403);
  assert.equal((await t.api('POST', '/api/subjects/subjects', { token: ad, body: { departmentId: ece._id, name: 'X Subject' } })).status, 403, 'faculty with all-department access cannot either');
  const created = await t.api('POST', '/api/subjects/subjects', { token: mg, body: { departmentId: ece._id, name: 'Quantum Electronics' } });
  assert.equal(created.status, 201);
  assert.match(created.body.code, /^ECE-\d+$/);
  const dup = await t.api('POST', '/api/subjects/subjects', { token: mg, body: { departmentId: ece._id, name: 'quantum   electronics!' } });
  assert.equal(dup.status, 409);
  const dupCode = await t.api('POST', '/api/subjects/subjects', { token: mg, body: { departmentId: ece._id, name: 'Other', code: created.body.code } });
  assert.equal(dupCode.status, 409);
  // the same name in ANOTHER department is a different subject (e.g. Embedded Systems in CSE, ECE, EEE)
  assert.equal((await t.api('POST', '/api/subjects/subjects', { token: mg, body: { departmentId: dep('EEE')._id, name: 'Quantum Electronics' } })).status, 201);
  const spec = await t.api('POST', '/api/subjects/specializations', { token: mg, body: { departmentId: ece._id, name: 'Quantum Devices' } });
  assert.equal(spec.status, 201);
  assert.equal((await t.api('POST', '/api/subjects/specializations', { token: mg, body: { departmentId: ece._id, name: 'quantum devices' } })).status, 409);
  const edit = await t.api('PATCH', `/api/subjects/subjects/${created.body._id}`, { token: mg, body: { name: 'Quantum Electronic Devices', specializationId: spec.body._id } });
  assert.equal(edit.status, 200);
  assert.equal(edit.body.specializationName, 'Quantum Devices');
  const wrongSpec = await t.api('PATCH', `/api/subjects/subjects/${created.body._id}`, { token: mg, body: { specializationId: dep('CSE').specializations[0]._id } });
  assert.equal(wrongSpec.status, 400, 'specialization must belong to the subject\'s department');
  assert.equal((await t.api('PATCH', `/api/subjects/subjects/${created.body._id}`, { token: mg, body: { active: false } })).body.active, false);
  assert.ok(await db().findOne('auditLogs', { action: 'catalogue.subject.created' }));
});

test('management assigns department, specialization and several subjects; no duplicate assignments; faculty cannot assign', async () => {
  const ece = dep('ECE');
  const vlsiSpec = ece.specializations.find((x) => x.name === 'VLSI and Embedded Systems');
  const ids = ['VLSI Design', 'Embedded Systems', 'Verilog HDL'].map((n) => subj('ECE', n)._id);
  assert.equal((await t.api('PUT', `/api/subjects/faculty/${facUser._id}`, { token: fac, body: { subjectIds: ids } })).status, 403, 'faculty cannot assign subjects to themselves');
  const r = await t.api('PUT', `/api/subjects/faculty/${facUser._id}`, { token: mg, body: { departmentId: ece._id, specializationId: vlsiSpec._id, subjectIds: [...ids, ids[0]] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.departmentCode, 'ECE');
  assert.equal(r.body.specializationName, 'VLSI and Embedded Systems');
  assert.equal(r.body.subjects.length, 3);
  assert.equal(await db().count('facultySubjects', { facultyId: facUser._id }), 3, 'a repeated id is stored once');
  // concurrent identical requests never create duplicates
  await Promise.all([1, 2, 3].map(() => t.api('PUT', `/api/subjects/faculty/${facUser._id}`, { token: mg, body: { subjectIds: ids } })));
  assert.equal(await db().count('facultySubjects', { facultyId: facUser._id }), 3);
  // remove one; replace the list
  assert.equal((await t.api('DELETE', `/api/subjects/faculty/${facUser._id}/subjects/${ids[2]}`, { token: mg })).status, 200);
  assert.equal(await db().count('facultySubjects', { facultyId: facUser._id }), 2);
  // filters
  const byDep = (await t.api('GET', `/api/subjects/faculty?departmentId=${ece._id}`, { token: mg })).body.faculty;
  assert.ok(byDep.some((x) => x._id === facUser._id));
  const bySpec = (await t.api('GET', `/api/subjects/faculty?specializationId=${vlsiSpec._id}`, { token: mg })).body.faculty;
  assert.deepEqual(bySpec.map((x) => x._id), [facUser._id]);
  const bySub = (await t.api('GET', `/api/subjects/faculty?subjectId=${ids[0]}`, { token: mg })).body.faculty;
  assert.deepEqual(bySub.map((x) => x._id), [facUser._id]);
  assert.equal((await t.api('GET', '/api/subjects/faculty?q=ravi', { token: mg })).body.faculty.length, 1);
  assert.equal((await t.api('GET', `/api/subjects/faculty?q=${facUser.employeeId}`, { token: mg })).body.faculty.length, 1);
  assert.equal((await t.api('GET', '/api/subjects/faculty', { token: fac })).status, 403, 'only management sees the allocation');
  const who = await t.api('GET', `/api/subjects/${ids[0]}/faculty`, { token: mg });
  assert.deepEqual(who.body.faculty.map((x) => x._id), [facUser._id]);
  // students cannot hold assignments, and a deactivated subject cannot be newly assigned
  const student = await db().findOne('users', { role: 'student' });
  assert.equal((await t.api('PUT', `/api/subjects/faculty/${student._id}`, { token: mg, body: { subjectIds: ids } })).status, 404);
  const radar = subj('ECE', 'Radar Systems');
  await t.api('PATCH', `/api/subjects/subjects/${radar._id}`, { token: mg, body: { active: false } });
  assert.equal((await t.api('PUT', `/api/subjects/faculty/${facUser._id}`, { token: mg, body: { subjectIds: [...ids.slice(0, 2), radar._id] } })).status, 400);
  await t.api('PATCH', `/api/subjects/subjects/${radar._id}`, { token: mg, body: { active: true } });
  assert.ok(await db().findOne('auditLogs', { action: 'faculty.subjects.updated', targetId: facUser._id }));
});

test('faculty create exams only for their assigned subjects; the exam takes the subject and department', async () => {
  const mine = (await t.api('GET', '/api/subjects/mine', { token: fac })).body;
  assert.equal(mine.scope, 'assigned');
  assert.deepEqual(mine.subjects.map((s) => s.name).sort(), ['Embedded Systems', 'VLSI Design']);
  const none = await t.api('POST', '/api/exams', { token: fac, body: { title: 'No subject', duration: 10, subjectId: null, questions: Q } });
  assert.equal(none.status, 400);
  assert.equal(none.body.details?.fields?.subjectId !== undefined, true);
  const radar = subj('ECE', 'Radar Systems');
  const unauth = await t.api('POST', '/api/exams', { token: fac, body: { title: 'Radar quiz', duration: 10, subjectId: radar._id, questions: Q } });
  assert.equal(unauth.status, 403);
  assert.equal(unauth.body.details?.code, 'SUBJECT_NOT_ASSIGNED');
  // one exam per authorized subject
  const made = [];
  for (const s of mine.subjects) {
    const r = await t.api('POST', '/api/exams', { token: fac, body: { title: `${s.name} test`, subject: 'ignored free text', duration: 10, subjectId: s._id, questions: Q } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.subjectId, s._id);
    assert.equal(r.body.subject, s.name, 'subject name comes from the catalogue');
    assert.equal(r.body.departmentId, dep('ECE')._id);
    made.push(r.body);
  }
  // editing: keeping the subject is fine; switching to an unassigned one is refused
  const e = made[0];
  assert.equal((await t.api('PUT', `/api/exams/${e._id}`, { token: fac, body: { ...e, title: 'Renamed', questions: Q } })).status, 200);
  assert.equal((await t.api('PUT', `/api/exams/${e._id}`, { token: fac, body: { ...e, subjectId: radar._id, questions: Q } })).status, 403);
  // management may use any active subject
  assert.equal((await t.api('GET', '/api/subjects/mine', { token: mg })).body.scope, 'all');
  assert.equal((await t.api('POST', '/api/exams', { token: mg, body: { title: 'Mgmt exam', duration: 10, subjectId: radar._id, questions: Q } })).status, 201);
  // a removed assignment stops new exams for that subject
  await t.api('DELETE', `/api/subjects/faculty/${facUser._id}/subjects/${mine.subjects[0]._id}`, { token: mg });
  assert.equal((await t.api('POST', '/api/exams', { token: fac, body: { title: 'After removal', duration: 10, subjectId: mine.subjects[0]._id, questions: Q } })).status, 403);
  // students still see published exams under the existing rules
  await t.api('PATCH', `/api/exams/${made[1]._id}/status`, { token: fac, body: { status: 'published' } });
  const st = await t.login('student3', 'student123'); // an ECE student: the exams are ECE exams
  const list = (await t.api('GET', '/api/exams', { token: st })).body;
  assert.ok(list.some((x) => x._id === made[1]._id));
  const cseStudent = await t.login('student', 'student123');
  assert.ok(!(await t.api('GET', '/api/exams', { token: cseStudent })).body.some((x) => x._id === made[1]._id), 'a CSE student does not see the ECE exam');
  assert.ok(!list.some((x) => x._id === made[0]._id), 'drafts stay hidden');
});

test('exams created before the catalogue keep working and can be edited without choosing a subject', async () => {
  const now = new Date().toISOString();
  await db().insert('exams', { _id: 'legacy-exam', title: 'Legacy exam', subject: 'Old free text', duration: 10, passPercentage: 40, maxAttempts: 1, status: 'draft', totalMarks: 0, questionCount: 0, createdAt: now, updatedAt: now });
  const r = await t.api('PUT', '/api/exams/legacy-exam', { token: fac, body: { title: 'Legacy exam edited', subject: 'Old free text', duration: 10, subjectId: null, questions: Q } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.subject, 'Old free text');
  assert.equal(r.body.subjectId ?? null, null);
});

test('migration links existing exams to catalogue subjects only when unambiguous', async () => {
  const { MIGRATIONS } = await import('../src/db/migrations.js');
  const m = MIGRATIONS.find((x) => x.id === '2026-11-28-02-link-exam-subjects');
  const now = new Date().toISOString();
  await db().insert('exams', { _id: 'lk-1', title: 'a', subject: 'Surveying', createdAt: now }); // only in CIVIL
  await db().insert('exams', { _id: 'lk-2', title: 'b', subject: 'Data Structures', createdAt: now }); // CSE and IT
  await db().insert('exams', { _id: 'lk-3', title: 'c', subject: 'DBMS', createdBy: (await db().findOne('users', { username: 'demo_faculty' }))._id, createdAt: now }); // alias; creator's dept CSE
  await m.up(db());
  assert.equal((await db().findOne('exams', { _id: 'lk-1' })).departmentId, dep('CIVIL')._id);
  assert.equal((await db().findOne('exams', { _id: 'lk-2' })).subjectId ?? null, null, 'ambiguous: left unlinked');
  const l3 = await db().findOne('exams', { _id: 'lk-3' });
  assert.equal(l3.subjectId, subj('CSE', 'Database Management Systems')._id);
  assert.equal(l3.subject, 'DBMS', 'free-text subject is kept');
});
