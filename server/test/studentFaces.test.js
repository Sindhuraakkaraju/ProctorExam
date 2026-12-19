// Student face registration and identity verification (1:1), including a CAPACITY test with
// 75 synthetic student profiles and concurrent verification.
//
// All biometric data here is SYNTHETIC TEST DATA: random 1024-number vectors ("same person" =
// the same base vector plus noise), clearly labelled, never real people. These tests check
// the logic, access control, storage, constraints and capacity — NOT recognition accuracy on
// real faces (see README: "Student face registration — limitations").
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MANAGEMENT, facultyFields, startApp } from './helpers.js';
import { db } from '../src/db/index.js';
import { STUDENT_CONSENT_VERSION } from '../src/services/studentFaces.js';

let t, ad, mg, real, S; // real: a NON-demo all-department administrator (demo staff cannot act on real students)
let seed = 11;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const person = () => Array.from({ length: 1024 }, gauss); // SYNTHETIC identity
const frame = (base, noise = 0.45) => base.map((x) => x + noise * gauss()); // cosine to base ≈ 0.9
const THUMB = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHR8eHR0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const enrolBody = (base, extra = {}) => ({ consent: true, consentVersion: STUDENT_CONSENT_VERSION, source: 'webcam', thumbnail: THUMB, samples: [1, 2, 3].map(() => ({ descriptor: frame(base), score: 0.97, real: 0.9, live: 0.93 })), ...extra });
const faces = (base, n = 3, extra = {}) => Array.from({ length: n }, () => ({ descriptor: frame(base), score: 0.96, real: 0.9, live: 0.93, ...extra }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let n = 0;
async function newStudent(label = 'Test') {
  n += 1;
  const r = await t.api('POST', '/api/auth/register', { body: {
    accountType: 'student', name: `Synthetic ${label} ${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + Math.floor(n / 26) % 26)}`, email: `synthetic.test.${n}@example.org`,
    studentId: `SYN${String(n).padStart(5, '0')}`, mobileCountry: 'IN', mobileNumber: `98${String(70000000 + n).padStart(8, '0')}`, password: 'Strong#2026', confirmPassword: 'Strong#2026',
    departmentId: S.departments[0]._id, sectionId: S.departments[0].sections[0]._id, batchId: S.batches[0]._id,
  } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token, user: r.body.user, face: person() };
}
async function exam(title = `Identity exam ${Math.random().toString(36).slice(2, 7)}`) {
  const r = await t.api('POST', '/api/exams', { token: ad, body: { title, duration: 10, status: 'published', maxAttempts: 3, questions: [{ questionText: 'Q1', options: ['a', 'b'], correctAnswer: 0, marks: 1, topic: 'T' }] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

before(async () => {
  t = await startApp();
  ad = await t.login('admin', 'admin123');
  mg = await t.login(MANAGEMENT.identifier, MANAGEMENT.password);
  S = (await t.api('GET', '/api/academic/structure')).body;
  const reg = await t.api('POST', '/api/auth/register', { body: { accountType: 'teacher', name: 'Kavya Iyer', email: 'kavya.iyer@college.edu', mobileCountry: 'IN', mobileNumber: '9123456780', password: 'Faculty#2026', confirmPassword: 'Faculty#2026', departmentId: S.departments[0]._id, ...facultyFields() } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  assert.equal((await t.api('PATCH', `/api/users/faculty/${reg.body.user._id}`, { token: mg, body: { action: 'approve', accessScope: 'all' } })).status, 200);
  real = await t.login('kavya.iyer@college.edu', 'Faculty#2026');
});
after(() => t.stop());

test('registration needs consent and live-webcam frames; descriptors are never returned', async () => {
  const s = await newStudent();
  const me0 = await t.api('GET', '/api/student-faces/me', { token: s.token });
  assert.equal(me0.status, 200);
  assert.equal(me0.body.enrollment, null);
  assert.match(me0.body.purpose, /verify|confirm/i);
  assert.equal(me0.body.registrationNumber, s.user.studentId);
  const noConsent = await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face, { consent: false }) });
  assert.equal(noConsent.status, 400); assert.match(noConsent.body.error, /Consent/);
  const oldConsent = await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face, { consentVersion: 'old' }) });
  assert.equal(oldConsent.status, 400, 'consent must be for the current text');
  const upload = await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face, { source: 'upload' }) });
  assert.equal(upload.status, 400); assert.match(upload.body.error, /live webcam/);
  const two = enrolBody(s.face); two.samples = two.samples.slice(0, 2);
  assert.equal((await t.api('POST', '/api/student-faces/me', { token: s.token, body: two })).status, 400, 'at least 3 frames');
  const spoof = enrolBody(s.face); spoof.samples[0].real = 0.1;
  const sp = await t.api('POST', '/api/student-faces/me', { token: s.token, body: spoof });
  assert.equal(sp.status, 400); assert.match(sp.body.error, /live-face/);
  const mixed = enrolBody(s.face); mixed.samples[2].descriptor = frame(person());
  const mx = await t.api('POST', '/api/student-faces/me', { token: s.token, body: mixed });
  assert.equal(mx.status, 400); assert.match(mx.body.error, /same person/);
  const bad = enrolBody(s.face); bad.samples[0].descriptor = [1, 2, 3];
  assert.equal((await t.api('POST', '/api/student-faces/me', { token: s.token, body: bad })).status, 400);

  const ok = await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face) });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.enrollment.status, 'active');
  assert.equal(ok.body.enrollment.registrationNumber, s.user.studentId);
  assert.equal(ok.body.enrollment.userId, s.user._id);
  assert.equal('descriptors' in ok.body.enrollment, false);
  const me = await t.api('GET', '/api/student-faces/me', { token: s.token });
  assert.equal(me.body.enrollment.status, 'active');
  assert.equal(JSON.stringify(me.body).includes('"descriptors"'), false, 'no descriptors anywhere in the response');
  // stored encrypted
  const row = await db().findOne('studentFaceEnrollments', { userId: s.user._id });
  assert.match(row.descriptors, /^v1:/); assert.match(row.thumbnail, /^v1:/);
  assert.equal(row.descriptors.includes('0.'), false);
  const staffList = await t.api('GET', '/api/student-faces', { token: mg });
  assert.equal(JSON.stringify(staffList.body).includes('"descriptor'), false);
  // audit
  assert.ok(await db().findOne('auditLogs', { action: 'face.student.enrolled', targetId: s.user._id }));
});

test('one registration per account and per registration number; re-registration only after an approved deletion', async () => {
  const s = await newStudent();
  assert.equal((await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face) })).status, 201);
  const again = await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face) });
  assert.equal(again.status, 409); assert.equal(again.body.details?.code, 'FACE_ALREADY_ENROLLED');
  // a deletion request alone does not allow re-registration
  const req = await t.api('POST', '/api/student-faces/me/deletion-request', { token: s.token, body: { reason: 'withdraw consent' } });
  assert.equal(req.status, 200); assert.equal(req.body.enrollment.status, 'deletion_requested');
  assert.equal((await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face) })).status, 409);
  assert.ok(await db().findOne('auditLogs', { action: 'face.student.deletion_requested', targetId: s.user._id }));
  // staff approve → template deleted → student may register again (numbered 2)
  const list = (await t.api('GET', '/api/student-faces?status=deletion_requested', { token: real })).body.enrollments;
  const mine = list.find((e) => e.userId === s.user._id);
  assert.ok(mine);
  assert.equal((await t.api('POST', `/api/student-faces/${mine._id}/delete`, { token: mg, body: {} })).status, 403, 'demo management cannot delete a real student\'s registration');
  assert.equal((await t.api('POST', `/api/student-faces/${mine._id}/delete`, { token: real, body: {} })).status, 200);
  assert.equal(await db().findOne('studentFaceEnrollments', { userId: s.user._id }), null);
  assert.ok(await db().findOne('auditLogs', { action: 'face.student.deleted', targetId: s.user._id }));
  await wait(2100); // registrations are rate limited per student (2 s)
  const re = await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face) });
  assert.equal(re.status, 201); assert.equal(re.body.enrollment.enrollmentNumber, 2);
  // MySQL: the UNIQUE(registration_number) / UNIQUE(user_id) constraints refuse a second row
  // even if the application check were bypassed (the JSON demo store has no SQL constraints).
  if (process.env.MYSQL_TEST_URL) {
    const adminUser = await db().findOne('users', { username: 'admin' });
    await assert.rejects(() => db().insert('studentFaceEnrollments', { _id: 'dup-test', userId: adminUser._id, registrationNumber: s.user.studentId, status: 'active', createdAt: new Date().toISOString() }));
  }
});

test('the same face cannot be registered to two student accounts, nor a student face as faculty', async () => {
  const a = await newStudent(); const b = await newStudent();
  assert.equal((await t.api('POST', '/api/student-faces/me', { token: a.token, body: enrolBody(a.face) })).status, 201);
  const dup = await t.api('POST', '/api/student-faces/me', { token: b.token, body: enrolBody(a.face) });
  assert.equal(dup.status, 409); assert.equal(dup.body.details?.code, 'FACE_DUPLICATE');
  assert.equal(dup.body.error.includes(a.user.name), false, 'the other student is never named');
  assert.ok(await db().findOne('auditLogs', { action: 'face.student.duplicate_blocked', targetId: b.user._id }));
  // faculty enrolment with the student's face is refused
  const fac = await t.api('PUT', '/api/faces/me', { token: ad, body: { consent: true, source: 'webcam', thumbnail: THUMB, samples: [1, 2, 3].map(() => ({ descriptor: frame(a.face), score: 0.98, real: 0.9, live: 0.95, source: 'webcam' })) } });
  assert.equal(fac.status, 400); assert.match(fac.body.error, /student account/);
  // students cannot use faculty face endpoints, faculty cannot use the student ones
  assert.equal((await t.api('PUT', '/api/faces/me', { token: a.token, body: enrolBody(a.face) })).status, 403);
  assert.equal((await t.api('POST', '/api/student-faces/me', { token: ad, body: enrolBody(person()) })).status, 403);
  assert.equal((await t.api('GET', '/api/student-faces', { token: a.token })).status, 403, 'students cannot list registrations');
});

test('pre-exam verification: verified / mismatch / uncertain; start requires a check when registered', async () => {
  const s = await newStudent();
  assert.equal((await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face) })).status, 201);
  const e = await exam();
  const start = () => t.api('POST', '/api/attempts', { token: s.token, body: { examId: e._id, media: { camera: true, microphone: true } } });
  const blocked = await start();
  assert.equal(blocked.status, 409); assert.equal(blocked.body.details?.code, 'IDENTITY_CHECK_REQUIRED');
  // an impostor
  const imp = await t.api('POST', '/api/student-faces/verify', { token: s.token, body: { examId: e._id, faces: faces(person()) } });
  assert.equal(imp.body.decision, 'mismatch');
  assert.equal('similarity' in imp.body, false, 'no scores are returned');
  await wait(1600);
  // photo / screen (anti-spoofing fails)
  const sp = await t.api('POST', '/api/student-faces/verify', { token: s.token, body: { examId: e._id, faces: faces(s.face, 3, { real: 0.1 }) } });
  assert.equal(sp.body.decision, 'spoof_suspected');
  await wait(1600);
  // the right student, but a poor picture → uncertain (similarity between the limits)
  const blend = s.face.map((x, i) => (i % 4 ? x : 1.4 * gauss())); // ~3/4 of the identity: between the limits
  const un = await t.api('POST', '/api/student-faces/verify', { token: s.token, body: { examId: e._id, faces: faces(blend, 3, {}) } });
  assert.equal(un.body.decision, 'uncertain', JSON.stringify(un.body));
  await wait(1600);
  const ok = await t.api('POST', '/api/student-faces/verify', { token: s.token, body: { examId: e._id, faces: faces(s.face) } });
  assert.equal(ok.body.decision, 'verified');
  const events = await db().find('identityEvents', { userId: s.user._id, phase: 'pre-exam' });
  assert.deepEqual(events.map((x) => x.decision).sort(), ['mismatch', 'spoof_suspected', 'uncertain', 'verified']);
  assert.ok(events.every((x) => x.createdAt && x.examId === e._id));
  const a = await start();
  assert.equal(a.status, 201, JSON.stringify(a.body));
  assert.equal(a.body.identityVerification.enabled, true);
  const tl = await db().find('violations', { attemptId: a.body._id });
  const idv = tl.find((v) => v.type === 'IDENTITY_VERIFIED');
  assert.ok(idv, 'identity recorded on the timeline');
  assert.equal(idv.qualifying, false); assert.equal(idv.counted, false);
});

test('a failed pre-exam match is recorded and flagged for review, never authorized', async () => {
  const s = await newStudent();
  assert.equal((await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face) })).status, 201);
  const e = await exam();
  assert.equal((await t.api('POST', '/api/student-faces/verify', { token: s.token, body: { examId: e._id, faces: faces(person()) } })).body.decision, 'mismatch');
  const a = await t.api('POST', '/api/attempts', { token: s.token, body: { examId: e._id, media: { camera: true, microphone: true } } });
  assert.equal(a.status, 201);
  const att = await db().findOne('attempts', { _id: a.body._id });
  assert.equal(att.identityStatus, 'mismatch'); assert.equal(att.flagged, true); assert.equal(att.identityReview, 'pending');
  const mm = await db().findOne('violations', { attemptId: a.body._id, type: 'IDENTITY_MISMATCH' });
  assert.ok(mm); assert.equal(mm.qualifying, false, 'identity events never count towards automatic submission');
  assert.equal(att.qualifyingViolationCount, 0);
});

test('in-exam checks: mismatch recorded after 2 consecutive mismatches, never counted; other students\' attempts are refused', async () => {
  const s = await newStudent(); const other = await newStudent();
  assert.equal((await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face) })).status, 201);
  const e = await exam();
  await t.api('POST', '/api/student-faces/verify', { token: s.token, body: { examId: e._id, faces: faces(s.face) } });
  const a = (await t.api('POST', '/api/attempts', { token: s.token, body: { examId: e._id, media: { camera: true } } })).body;
  const id = (f) => t.api('POST', `/api/attempts/${a._id}/identity`, { token: s.token, body: { face: f } });
  const r1 = await id(faces(s.face, 1)[0]);
  assert.equal(r1.body.decision, 'verified');
  assert.equal((await id(faces(s.face, 1)[0])).status, 429, 'rate limited (one check per 10 s)');
  // Simulate time passing by clearing the per-attempt throttle through repeated waits is slow;
  // instead the in-memory limiter is keyed per attempt — wait 10 s twice.
  await wait(10100);
  const m1 = await id(faces(person(), 1)[0]);
  assert.equal(m1.body.decision, 'mismatch'); assert.equal(m1.body.recorded, false, 'one mismatch alone is not recorded on the timeline');
  await wait(10100);
  const m2 = await id(faces(person(), 1)[0]);
  assert.equal(m2.body.recorded, true);
  const mm = await db().findOne('violations', { attemptId: a._id, type: 'IDENTITY_MISMATCH' });
  assert.ok(mm); assert.equal(mm.qualifying, false);
  assert.equal((await db().findOne('attempts', { _id: a._id })).qualifyingViolationCount, 0);
  const evs = await db().find('identityEvents', { attemptId: a._id, phase: 'in-exam' });
  assert.equal(evs.length, 3);
  // another student cannot post identity checks to this attempt
  assert.equal((await t.api('POST', `/api/attempts/${a._id}/identity`, { token: other.token, body: { face: faces(other.face, 1)[0] } })).status, 403);
}, { timeout: 60000 });

test('students without a registration: unchanged start, identity "not enrolled" noted (no timeline entry)', async () => {
  const s = await newStudent();
  const e = await exam();
  const a = await t.api('POST', '/api/attempts', { token: s.token, body: { examId: e._id, media: { camera: true } } });
  assert.equal(a.status, 201);
  assert.equal(a.body.identityVerification.enabled, false);
  assert.equal((await db().findOne('attempts', { _id: a.body._id })).identityStatus, 'not_enrolled');
  assert.equal((await db().find('violations', { attemptId: a.body._id })).length, 0);
});

test('demo staff accounts cannot manage the face registration of real students', async () => {
  const s = await newStudent();
  assert.equal((await t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face) })).status, 201);
  const row = await db().findOne('studentFaceEnrollments', { userId: s.user._id });
  const demoFac = await db().findOne('users', { username: 'demo_faculty' });
  if (demoFac) {
    await db().update('users', demoFac._id, { accessScope: 'all' });
    const tok = await t.login('demo_faculty', 'Faculty@123');
    const del = await t.api('POST', `/api/student-faces/${row._id}/delete`, { token: tok, body: {} });
    assert.equal(del.status, 403); assert.match(del.body.error, /Demo accounts/);
    assert.equal((await t.api('GET', `/api/student-faces/${row._id}/thumbnail`, { token: tok })).status, 403);
    assert.ok(await db().findOne('studentFaceEnrollments', { _id: row._id }), 'nothing deleted');
  } else {
    assert.fail('demo_faculty account missing in the test database');
  }
});

test('CAPACITY: 75 synthetic student profiles, correct account/registration-number mapping, concurrent verification', async () => {
  const COUNT = 75; // requirement: at least 70
  const students = [];
  for (let i = 0; i < COUNT; i += 1) students.push(await newStudent('Capacity')); // eslint-disable-line no-await-in-loop
  // concurrent registration
  const t0 = Date.now();
  const regs = await Promise.all(students.map((s) => t.api('POST', '/api/student-faces/me', { token: s.token, body: enrolBody(s.face) })));
  const regMs = Date.now() - t0;
  assert.ok(regs.every((r) => r.status === 201), JSON.stringify(regs.filter((r) => r.status !== 201).map((r) => r.body)).slice(0, 400));
  // mapping: every row belongs to the right account and registration number, all distinct
  const rows = await db().find('studentFaceEnrollments', { userId: { $in: students.map((s) => s.user._id) } });
  assert.equal(rows.length, COUNT);
  for (const s of students) {
    const r = rows.find((x) => x.userId === s.user._id);
    assert.equal(r.registrationNumber, s.user.studentId);
  }
  assert.equal(new Set(rows.map((r) => r.registrationNumber)).size, COUNT);
  assert.equal(new Set(rows.map((r) => r.userId)).size, COUNT);
  assert.ok((await db().count('studentFaceEnrollments', {})) >= COUNT, 'no limit below 70');

  // concurrent pre-exam verification of all 75 (own face) + 75 impostor attempts (another
  // student's face presented on each account): no student is ever verified as someone else
  const e = await exam('Capacity exam');
  const t1 = Date.now();
  const own = await Promise.all(students.map((s) => t.api('POST', '/api/student-faces/verify', { token: s.token, body: { examId: e._id, faces: faces(s.face) } })));
  const ownMs = Date.now() - t1;
  await wait(1600);
  const swapped = await Promise.all(students.map((s, i) => t.api('POST', '/api/student-faces/verify', { token: s.token, body: { examId: e._id, faces: faces(students[(i + 1) % COUNT].face) } })));
  const verified = own.filter((r) => r.body.decision === 'verified').length;
  const falseAccept = swapped.filter((r) => r.body.decision === 'verified').length;
  console.log(`# capacity: ${COUNT} synthetic profiles registered concurrently in ${regMs} ms; ${COUNT} concurrent verifications in ${ownMs} ms; own-face verified ${verified}/${COUNT}; swapped-face accepted ${falseAccept}/${COUNT} (SYNTHETIC data — capacity, not accuracy)`);
  assert.equal(verified, COUNT);
  assert.equal(falseAccept, 0);
  // concurrent attempt starts + one in-exam check each
  const starts = await Promise.all(students.map((s) => t.api('POST', '/api/attempts', { token: s.token, body: { examId: e._id, media: { camera: true } } })));
  assert.ok(starts.every((r) => r.status === 201), JSON.stringify(starts.find((r) => r.status !== 201)?.body));
  const checks = await Promise.all(students.map((s, i) => t.api('POST', `/api/attempts/${starts[i].body._id}/identity`, { token: s.token, body: { face: faces(s.face, 1)[0] } })));
  assert.ok(checks.every((r) => r.status === 200 && r.body.decision === 'verified'));
  // every in-exam event is stored against the right student and attempt
  for (const [i, s] of students.entries()) {
    const ev = await db().find('identityEvents', { attemptId: starts[i].body._id, phase: 'in-exam' });
    assert.equal(ev.length, 1); assert.equal(ev[0].userId, s.user._id); assert.equal(ev[0].registrationNumber, s.user.studentId);
  }
}, { timeout: 300000 });
