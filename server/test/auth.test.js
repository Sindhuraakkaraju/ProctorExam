// Authentication and registration: identifier normalisation, password verification,
// student and teacher registration (mobile validation, encryption, strength rules),
// faculty approval workflow, duplicates, role authorization and the legacy-database upgrade.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { MANAGEMENT, facultyFields, startApp } from './helpers.js';

const login = (t, body) => t.api('POST', '/api/auth/login', { body });
// Registration needs a department/section/batch from the database's academic structure;
// tests that check those fields pass their own values (or null) explicitly.
const structureCache = new WeakMap();
async function academicFor(t, body) {
  if (!structureCache.has(t)) structureCache.set(t, (await t.api('GET', '/api/academic/structure')).body);
  const s = structureCache.get(t);
  const dep = s.departments[0];
  return body.accountType === 'teacher' ? { departmentId: dep._id } : { departmentId: dep._id, sectionId: dep.sections[0]._id, batchId: s.batches[0]._id };
}
const reg = async (t, body) => t.api('POST', '/api/auth/register', { body: { ...(await academicFor(t, body)), ...(body.accountType === 'teacher' ? facultyFields() : {}), ...body } });
const student = { accountType: 'student', name: 'Asha Kumar', email: 'Asha.Kumar@Example.org ', studentId: 'cs2024001', mobileCountry: 'IN', mobileNumber: '98765 43210', password: 'Secur3pass', confirmPassword: 'Secur3pass' };
const teacher = { accountType: 'teacher', name: 'Dr Meera Rao', email: 'Meera.Rao@College.edu', mobileCountry: 'IN', mobileNumber: '+91 91234 56789', password: 'Faculty#2026', confirmPassword: 'Faculty#2026' };
const uniq = (() => { let n = 0; return (b) => { n += 1; return { ...b, email: `u${n}.${b.email.trim()}`, ...(b.studentId ? { studentId: `${b.studentId}${n}`.slice(0, 20) } : {}) }; }; })();

describe('fresh database', () => {
  let t;
  let admin;
  let mgmt;
  before(async () => {
    t = await startApp();
    admin = (await login(t, { identifier: 'admin', password: 'admin123' })).body.token;
    mgmt = (await login(t, MANAGEMENT)).body.token;
  });
  after(() => t.stop());

  test('valid login with username, email and student ID — any letter case, surrounding spaces', async () => {
    for (const identifier of ['student', '  STUDENT ', 'student@example.com', 'Student@Example.COM', 'STU001', 'stu001']) {
      const r = await login(t, { identifier, password: 'student123' });
      assert.equal(r.status, 200, `login with "${identifier}" should succeed`);
      assert.equal(r.body.user.role, 'student');
    }
    assert.equal((await login(t, { identifier: 'Faculty@example.com', password: 'admin123' })).body.user.role, 'admin');
    assert.equal((await login(t, { username: 'admin', password: 'admin123' })).status, 200, 'older { username } clients still work');
  });

  test('invalid login: generic, non-revealing errors', async () => {
    const wrong = await login(t, { identifier: 'student', password: 'Student123' });
    const unknown = await login(t, { identifier: 'nobody@example.com', password: 'student123' });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(wrong.body.error, unknown.body.error);
    assert.doesNotMatch(JSON.stringify(wrong.body), /student123|passwordHash|\$2[aby]\$/);
    assert.equal((await login(t, { identifier: 'student' })).status, 400);
  });

  test('separate student and faculty sign-in: the chosen side must match the account (checked after the password)', async () => {
    const s1 = await login(t, { identifier: 'student', password: 'student123', portal: 'student' });
    assert.equal(s1.status, 200);
    const s2 = await login(t, { identifier: 'student', password: 'student123', portal: 'faculty' });
    assert.equal(s2.status, 403);
    assert.equal(s2.body.details.code, 'WRONG_PORTAL');
    assert.equal(s2.body.token, undefined, 'no session for the wrong side');
    const f1 = await login(t, { identifier: 'admin', password: 'admin123', portal: 'student' });
    assert.equal(f1.status, 403);
    assert.equal(f1.body.details.code, 'WRONG_PORTAL');
    assert.equal((await login(t, { identifier: 'admin', password: 'admin123', portal: 'faculty' })).status, 200);
    const wrong = await login(t, { identifier: 'admin', password: 'not-the-password', portal: 'student' });
    assert.equal(wrong.status, 401, 'a wrong password never reveals the account type');
  });

  test('student registration: normalised, hashed, mobile encrypted and never exposed, signed in', async () => {
    const r = await reg(t, student);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.user.role, 'student');
    assert.equal(r.body.user.status, 'active');
    assert.equal(r.body.user.email, 'asha.kumar@example.org');
    assert.equal(r.body.user.studentId, 'CS2024001');
    assert.ok(r.body.token, 'students are signed in immediately');
    const body = JSON.stringify(r.body);
    assert.ok(!body.includes('9876543210') && !body.includes('mobileEnc') && !body.includes('passwordHash'), 'no mobile or hash in response');
    const me = (await t.api('GET', '/api/auth/me', { token: r.body.token })).body.user;
    assert.equal(me.mobileMasked, '+91 ••••••3210', 'owner sees a masked number only');
    const { db } = await import('../src/db/index.js');
    const stored = await db().findOne('users', { email: 'asha.kumar@example.org' });
    assert.ok(!JSON.stringify(stored).includes('9876543210'), 'mobile number is not stored in plaintext');
    assert.match(stored.mobileEnc, /^v1:/);
    const { decryptField } = await import('../src/services/fieldCrypto.js');
    assert.equal(decryptField(stored.mobileEnc), '+919876543210', 'stored as encrypted E.164');
    assert.match(stored.passwordHash, /^\$2[aby]\$12\$/);
    assert.ok(!JSON.stringify(stored).includes('Secur3pass'), 'no plaintext password');
    for (const identifier of ['ASHA.KUMAR@example.org', 'cs2024001']) assert.equal((await login(t, { identifier, password: 'Secur3pass' })).status, 200);
    // other users (including faculty listings) never see the number
    const cands = await t.api('GET', '/api/users', { token: admin });
    assert.ok(!JSON.stringify(cands.body).includes('3210'));
  });

  test('registration validation: email, mobile + country code, password strength and confirmation', async () => {
    const cases = [
      [{ email: 'not-an-email' }, 'email'],
      [{ email: 'a@b' }, 'email'],
      [{ mobileCountry: 'XX' }, 'mobileCountry'],
      [{ mobileCountry: '' }, 'mobileCountry'],
      [{ mobileNumber: '' }, 'mobileNumber'],
      [{ mobileNumber: '12345' }, 'mobileNumber'],
      [{ mobileNumber: '98765abc10' }, 'mobileNumber'],
      [{ mobileCountry: 'US', mobileNumber: '555-0100' }, 'mobileNumber'],
      [{ password: 'short1A', confirmPassword: 'short1A' }, 'password'],
      [{ password: 'alllowercase1', confirmPassword: 'alllowercase1' }, 'password'],
      [{ password: 'Password123', confirmPassword: 'Password123' }, 'password'], // on the common-password list
      [{ password: 'Tr1cky-Pass', confirmPassword: 'Tr1cky-Pass' }, null],
      [{ mobileCountry: 'US', mobileNumber: '+91 98765 43210' }, 'mobileNumber'], // number's calling code differs from the selected one
      [{ password: 'Password@123', confirmPassword: 'Password@123' }, 'password'],
      [{ confirmPassword: 'Different1' }, 'confirmPassword'],
      [{ name: 'A' }, 'name'],
      [{ name: 'Robert<script>' }, 'name'],
      [{ name: 'Dr. Meera Rao' }, null], // a dot after a title or initial is a legitimate name
      [{ name: 'Meera..Rao' }, 'name'],
      [{ name: 'Meera Rao 2' }, 'name'],
      [{ studentId: 'x!' }, 'studentId'],
      [{ accountType: 'admin' }, 'accountType'],
    ];
    for (const [patch, field] of cases) {
      const r = await reg(t, { ...uniq(student), ...patch });
      if (field === null) { assert.equal(r.status, 201, `${JSON.stringify(patch)} should be accepted`); continue; }
      assert.equal(r.status, 400, `expected 400 for ${JSON.stringify(patch)}`);
      assert.ok(r.body.details.fields[field], `field error for ${field}: ${JSON.stringify(r.body.details)}`);
    }
    assert.equal((await reg(t, { ...uniq(student), mobileCountry: 'GB', mobileNumber: '07911 123456' })).status, 201, 'national format with country code accepted');
  });

  test('duplicate accounts are rejected regardless of letter case', async () => {
    const dupEmail = await reg(t, { ...student, studentId: 'OTHER001', email: 'ASHA.KUMAR@EXAMPLE.ORG' });
    assert.equal(dupEmail.status, 409);
    assert.equal(dupEmail.body.details.field, 'email');
    const dupId = await reg(t, { ...student, email: 'someone.else@example.org', studentId: 'Cs2024001' });
    assert.equal(dupId.status, 409);
    assert.equal(dupId.body.details.field, 'studentId');
    assert.equal((await reg(t, { ...teacher, email: 'student@example.com' })).status, 409, 'teacher cannot reuse a student email');
  });

  test('teacher registration creates a PENDING faculty account that cannot sign in or call APIs', async () => {
    const r = await reg(t, { ...teacher, role: 'admin', status: 'active' });
    assert.equal(r.status, 201);
    assert.equal(r.body.pending, true);
    assert.equal(r.body.token, undefined, 'no session for pending accounts');
    assert.equal(r.body.user.status, 'pending', 'status in body ignored');
    const l = await login(t, { identifier: 'meera.rao@college.edu', password: 'Faculty#2026' });
    assert.equal(l.status, 403);
    assert.equal(l.body.details.code, 'ACCOUNT_PENDING');
    assert.equal(l.body.token, undefined);
    const wrongPw = await login(t, { identifier: 'meera.rao@college.edu', password: 'Wrong#Pass1' });
    assert.equal(wrongPw.status, 401, 'pending status is not revealed without the correct password');
    assert.equal((await reg(t, { ...teacher, email: 'MEERA.RAO@college.edu' })).status, 409, 'duplicate teacher email');
  });

  test('only management can approve; approval enables sign-in; rejection and disabling block it', async () => {
    const list = (await t.api('GET', '/api/users/faculty', { token: mgmt })).body;
    const pending = list.find((f) => f.email === 'meera.rao@college.edu');
    assert.equal(pending.status, 'pending');
    assert.equal(pending.mobileMasked, '+91 ••••••6789', 'approvers see a masked mobile only');
    assert.ok(!JSON.stringify(list).includes('9123456789'));
    const st = (await login(t, { identifier: 'student', password: 'student123' })).body.token;
    assert.equal((await t.api('GET', '/api/users/faculty', { token: st })).status, 403, 'students cannot list faculty');
    assert.equal((await t.api('PATCH', `/api/users/faculty/${pending._id}`, { token: st, body: { action: 'approve', accessScope: 'all' } })).status, 403, 'students cannot approve');
    assert.equal((await t.api('GET', '/api/users/faculty', { token: admin })).status, 403, 'faculty (even all-department administrators) cannot list registrations');
    assert.equal((await t.api('PATCH', `/api/users/faculty/${pending._id}`, { token: admin, body: { action: 'approve', accessScope: 'all' } })).status, 403, 'faculty cannot approve faculty');
    assert.equal((await t.api('PATCH', `/api/management/faculty/${pending._id}`, { token: admin, body: { action: 'approve', accessScope: 'all' } })).status, 403);
    assert.equal((await t.api('PATCH', `/api/users/faculty/${pending._id}`, { token: mgmt, body: { action: 'promote' } })).status, 400);

    const ok = await t.api('PATCH', `/api/users/faculty/${pending._id}`, { token: mgmt, body: { action: 'approve', accessScope: 'all', note: 'Verified with HOD' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.status, 'active');
    assert.equal(ok.body.approvedBy, 'Demo Management Account');
    assert.equal(ok.body.statusHistory.at(-1).note, 'Verified with HOD');
    const l = await login(t, { identifier: 'Meera.Rao@College.edu', password: 'Faculty#2026' });
    assert.equal(l.status, 200);
    assert.equal(l.body.user.role, 'admin');
    const teacherTok = l.body.token;
    assert.equal((await t.api('GET', '/api/analytics/overview', { token: teacherTok })).status, 200, 'approved faculty can use faculty APIs');

    // disabling signs the account out everywhere
    assert.equal((await t.api('PATCH', `/api/users/faculty/${pending._id}`, { token: mgmt, body: { action: 'disable' } })).status, 200);
    assert.equal((await t.api('GET', '/api/auth/me', { token: teacherTok })).status, 401);
    assert.equal((await login(t, { identifier: 'meera.rao@college.edu', password: 'Faculty#2026' })).body.details.code, 'ACCOUNT_DISABLED');

    // rejection of another applicant
    await reg(t, { ...teacher, email: 'second.teacher@college.edu', mobileNumber: '9988776655' });
    const second = (await t.api('GET', '/api/users/faculty', { token: mgmt })).body.find((f) => f.email === 'second.teacher@college.edu');
    assert.equal((await t.api('PATCH', `/api/users/faculty/${second._id}`, { token: mgmt, body: { action: 'reject' } })).status, 400, 'a rejection needs a reason');
    assert.equal((await t.api('PATCH', `/api/users/faculty/${second._id}`, { token: mgmt, body: { action: 'reject', note: 'Employee ID not found' } })).body.status, 'rejected');
    assert.equal((await login(t, { identifier: 'second.teacher@college.edu', password: 'Faculty#2026' })).body.details.code, 'ACCOUNT_REJECTED');
    // management cannot act on its own account through faculty administration
    const me = (await t.api('GET', '/api/auth/me', { token: mgmt })).body.user;
    assert.equal((await t.api('PATCH', `/api/users/faculty/${me._id}`, { token: mgmt, body: { action: 'disable' } })).status, 404);
    const ov = (await t.api('GET', '/api/management/overview', { token: mgmt })).body;
    assert.equal(ov.totals.pendingFaculty, 1, 'only the demo pending registration remains');
    // every decision is in the audit log
    const log = (await t.api('GET', '/api/management/audit', { token: mgmt })).body.rows.map((r) => r.action);
    for (const a of ['faculty.approve', 'faculty.suspend', 'faculty.reject', 'faculty.registered']) assert.ok(log.includes(a), `audit has ${a}`);
  });

  test('a pending account with a stale token is rejected by every API', async () => {
    // Simulate a token issued before the account was set back to pending.
    const r = await reg(t, uniq(student));
    const { db } = await import('../src/db/index.js');
    await db().update('users', r.body.user._id, { status: 'pending' });
    assert.equal((await t.api('GET', '/api/exams', { token: r.body.token })).status, 403);
  });

  test('optional restriction of faculty registration to official email domains', async () => {
    process.env.FACULTY_EMAIL_DOMAINS = 'college.edu, univ.ac.in';
    const bad = await reg(t, { ...teacher, email: 'someone@gmail.com' });
    assert.equal(bad.status, 400);
    assert.match(bad.body.details.fields.email, /@college\.edu/);
    assert.equal((await reg(t, { ...teacher, email: 'third@univ.ac.in' })).status, 201);
    delete process.env.FACULTY_EMAIL_DOMAINS;
  });

  test('role authorization is enforced on the server', async () => {
    const st = (await login(t, { identifier: 'student', password: 'student123' })).body.token;
    for (const [method, url] of [['GET', '/api/users'], ['POST', '/api/users'], ['GET', '/api/users/faculty'], ['GET', '/api/violations'], ['GET', '/api/analytics/overview'], ['POST', '/api/exams'], ['POST', '/api/ai/generate-questions']]) {
      assert.equal((await t.api(method, url, { token: st, body: method === 'GET' ? undefined : {} })).status, 403, `student blocked from ${method} ${url}`);
    }
    assert.equal((await t.api('GET', '/api/users', { token: admin })).status, 200);
    assert.equal((await t.api('GET', '/api/analytics/me', { token: admin })).status, 403, 'faculty blocked from student-only API');
    assert.equal((await t.api('GET', '/api/users')).status, 401, 'no token');
  });

  test('registration can be disabled; failed logins are throttled', async () => {
    process.env.ALLOW_STUDENT_REGISTRATION = 'false';
    assert.equal((await reg(t, uniq(student))).status, 403);
    assert.equal((await t.api('GET', '/api/health')).body.registration, false);
    delete process.env.ALLOW_STUDENT_REGISTRATION;
    let last;
    for (let i = 0; i < 11; i += 1) last = await login(t, { identifier: 'student3', password: 'wrong-password1' });
    assert.equal(last.status, 429);
  });
});

// Database created by an earlier version: missing demo accounts are added once,
// existing accounts are migrated (case-insensitive) and never overwritten.
describe('database from an earlier version', () => {
  let t;
  const hash = (p) => bcrypt.hashSync(p, 10);
  const legacy = {
    users: [
      { _id: 'u-admin', name: 'Old Faculty', username: 'admin', studentId: null, role: 'admin', passwordHash: hash('admin123'), createdAt: '2026-01-01T00:00:00.000Z' },
      { _id: 'u-old', name: 'Old Student', username: '22CS0501', studentId: '22CS0501', role: 'student', passwordHash: hash('student123'), createdAt: '2026-01-01T00:00:00.000Z' },
      { _id: 'u-real', name: 'Real Person', username: 'student2', studentId: 'REAL0002', role: 'student', passwordHash: hash('their-own-pass9'), createdAt: '2026-01-01T00:00:00.000Z' },
    ],
    exams: [{ _id: 'e1', title: 'Existing Exam', status: 'draft', questionCount: 0, totalMarks: 0, duration: 10, createdAt: '2026-01-01T00:00:00.000Z' }],
  };
  before(async () => { t = await startApp({ preload: legacy }); });
  after(() => t.stop());

  test('missing demo accounts are created; the advertised demo login works', async () => {
    assert.equal((await login(t, { identifier: 'student', password: 'student123' })).status, 200);
  });

  test('existing accounts are migrated and never overwritten; legacy accounts without status stay active', async () => {
    assert.equal((await login(t, { identifier: 'ADMIN', password: 'admin123' })).body.user.name, 'Old Faculty');
    assert.equal((await login(t, { identifier: '22cs0501', password: 'student123' })).status, 200);
    assert.equal((await login(t, { identifier: 'student2', password: 'their-own-pass9' })).status, 200);
    assert.equal((await login(t, { identifier: 'student2', password: 'student123' })).status, 401);
    const { db } = await import('../src/db/index.js');
    // (department sample exams are added by migration 2026-11-30-02 to departments with fewer than 5)
    const deptSamples = new Set((await db().findOne('meta', { _id: 'department-sample-exams' }))?.examIds || []);
    assert.equal((await db().find('exams')).filter((e) => !deptSamples.has(e._id)).length, 1, 'demo sample exams not added to a database that already has exams');
  });

  test('demo accounts are not re-created after being deleted (seeded once per database)', async () => {
    const { db } = await import('../src/db/index.js');
    const { seed } = await import('../src/seed.js');
    const s3 = await db().findOne('users', { usernameKey: 'student3' });
    await db().remove('users', s3._id);
    await seed(); // simulates the next server start
    assert.equal(await db().count('users', { usernameKey: 'student3' }), 0);
  });
});
