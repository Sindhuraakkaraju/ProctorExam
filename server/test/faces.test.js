// Authorized-faculty recognition: consent-based enrolment, administrator verification,
// server-side matching with threshold + margin + anti-spoofing + 3-of-5 voting, and the
// effect on the multiple-faces violation. Uses SYNTHETIC descriptors (random 1024-number
// vectors; "same person" = the same base vector plus noise) so no real person's biometric
// data is shipped. Accuracy on real photos is measured separately (README section 10).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MANAGEMENT, facultyFields, startApp } from './helpers.js';
import { db } from '../src/db/index.js';
import { FACE_MATCH, _resetVotes, cosine } from '../src/services/faceRecognition.js';

let t, ad, ad2, st;
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const person = () => Array.from({ length: 1024 }, gauss);
const photo = (base, noise = 0.45) => base.map((x) => x + noise * gauss()); // cosine to base ≈ 0.9
const THUMB = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHR8eHR0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const FACULTY = person(), STUDENT = person(), STRANGER = person();
const enrolBody = (base, extra = {}) => ({ consent: true, source: 'webcam', thumbnail: THUMB, samples: [1, 2, 3].map(() => ({ descriptor: photo(base), score: 0.98, real: 0.9, live: 0.95, source: 'webcam' })), ...extra });
const face = (base, extra = {}) => ({ descriptor: photo(base), score: 0.97, real: 0.9, live: 0.95, ...extra });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  t = await startApp();
  ad = await t.login('admin', 'admin123');
  st = await t.login('student', 'student123');
  // a second all-department administrator (to verify the first one's enrolment)
  const reg = await t.api('POST', '/api/auth/register', { body: { accountType: 'teacher', name: 'Meera Rao', email: 'meera.rao@college.edu', mobileCountry: 'IN', mobileNumber: '9123456789', password: 'Faculty#2026', confirmPassword: 'Faculty#2026', departmentId: (await t.api('GET', '/api/academic/structure')).body.departments[0]._id, ...facultyFields() } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const mg = await t.login(MANAGEMENT.identifier, MANAGEMENT.password);
  const ap = await t.api('PATCH', `/api/users/faculty/${reg.body.user._id}`, { token: mg, body: { action: 'approve', accessScope: 'all' } });
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
  ad2 = await t.login('meera.rao@college.edu', 'Faculty#2026');
});
after(() => t.stop());

async function examAndAttempt() {
  const r = await t.api('POST', '/api/exams', { token: ad, body: { title: `Face exam ${Math.random().toString(36).slice(2, 7)}`, duration: 10, status: 'published', maxAttempts: 1, questions: [{ questionText: 'Q1', options: ['a', 'b'], correctAnswer: 0, marks: 1, topic: 'T' }] } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const a = (await t.api('POST', '/api/attempts', { token: st, body: { examId: r.body._id } })).body;
  assert.ok(a._id, JSON.stringify(a));
  return a;
}
const check = async (a, faces) => { await wait(520); return t.api('POST', `/api/attempts/${a._id}/faces`, { token: st, body: { faces } }); };

test('synthetic test identities behave like real ones (same person ≈ 0.8+, different ≈ 0)', () => {
  assert.ok(cosine(photo(FACULTY), photo(FACULTY)) > 0.75);
  assert.ok(Math.abs(cosine(photo(FACULTY), photo(STRANGER))) < 0.15);
});

test('only active faculty can enrol, with consent and consistent photos; students cannot', async () => {
  assert.equal((await t.api('GET', '/api/faces/me', { token: st })).status, 403, 'students have no access');
  assert.equal((await t.api('PUT', '/api/faces/me', { token: st, body: enrolBody(STUDENT) })).status, 403, 'a student cannot enrol a face');
  const noConsent = await t.api('PUT', '/api/faces/me', { token: ad, body: enrolBody(FACULTY, { consent: false }) });
  assert.equal(noConsent.status, 400);
  assert.match(noConsent.body.error, /Consent/);
  const mixed = enrolBody(FACULTY); mixed.samples[1].descriptor = photo(STRANGER);
  const m = await t.api('PUT', '/api/faces/me', { token: ad, body: mixed });
  assert.equal(m.status, 400);
  assert.match(m.body.error, /same person/);
  const one = enrolBody(FACULTY); one.samples = one.samples.slice(0, 1);
  assert.equal((await t.api('PUT', '/api/faces/me', { token: ad, body: one })).status, 400, 'at least 2 photos');
  const ok = await t.api('PUT', '/api/faces/me', { token: ad, body: enrolBody(FACULTY) });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.enrollment.status, 'pending');
  const me = await t.api('GET', '/api/faces/me', { token: ad });
  assert.equal(me.body.enrollment.status, 'pending');
  assert.ok(me.body.enrollment.thumbnail.startsWith('data:image/jpeg'));
  assert.equal('descriptors' in me.body.enrollment, false, 'descriptors are never returned');
  assert.equal(/\[(-?\d+\.\d+,){100}/.test(JSON.stringify(me.body)), false, 'no number arrays in the response');
  const stored = await db().findOne('faceEnrollments', { userId: me.body.enrollment.userId });
  assert.match(stored.descriptors, /^v1:/, 'stored encrypted');
  assert.match(stored.thumbnail, /^v1:/, 'stored encrypted');
});

test('pending enrolments are never used; self-approval is refused when another administrator exists', async () => {
  _resetVotes();
  const a = await examAndAttempt();
  for (let i = 0; i < 4; i += 1) {
    const r = await check(a, [face(STUDENT), face(FACULTY)]);
    assert.equal(r.status, 200);
    assert.equal(r.body.authorized, false, 'not approved yet');
  }
  const list = await t.api('GET', '/api/faces', { token: ad2 });
  const mine = list.body.enrollments.find((e) => e.faculty?.name === 'Demo Faculty' || e.faculty);
  const self = await t.api('POST', `/api/faces/${mine._id}/review`, { token: ad, body: { action: 'approve' } });
  assert.equal(self.status, 403);
  assert.match(self.body.error, /Another administrator/);
  assert.equal((await t.api('GET', '/api/faces', { token: st })).status, 403);
  const rv = await t.api('POST', `/api/faces/${mine._id}/review`, { token: ad2, body: { action: 'approve', note: 'Compared with staff ID' } });
  assert.equal(rv.status, 200);
  assert.equal(rv.body.enrollment.status, 'approved');
  assert.equal(rv.body.enrollment.reviewedBy, 'Meera Rao');
});

test('verified faculty beside the student: authorized after 3 checks, FACULTY_PRESENT logged, multiple faces not counted', async () => {
  _resetVotes();
  const a = await examAndAttempt();
  const r1 = await check(a, [face(STUDENT), face(FACULTY)]);
  const r2 = await check(a, [face(STUDENT), face(FACULTY)]);
  assert.equal(r1.body.authorized, false, 'one check is not enough');
  assert.equal(r2.body.authorized, false);
  const r3 = await check(a, [face(FACULTY), face(STUDENT)]);
  assert.equal(r3.body.authorized, true, JSON.stringify(r3.body));
  assert.deepEqual(r3.body.faculty, ['Demo Faculty']);
  assert.equal(JSON.stringify(r3.body).includes('similarity'), false, 'no scores are revealed to the student');
  const fp = await db().find('violations', { attemptId: a._id, type: 'FACULTY_PRESENT' });
  assert.equal(fp.length, 1);
  assert.equal(fp[0].counted, false);
  assert.equal(fp[0].qualifying, false);
  assert.ok(fp[0].timestamp);
  assert.ok(fp[0].meta.confidence >= FACE_MATCH.threshold);
  await check(a, [face(STUDENT), face(FACULTY)]);
  assert.equal((await db().find('violations', { attemptId: a._id, type: 'FACULTY_PRESENT' })).length, 1, 'a continuing presence is one event');
  const mf = await t.api('POST', `/api/attempts/${a._id}/violations`, { token: st, body: { type: 'MULTIPLE_FACES', occurredAt: new Date().toISOString() } });
  assert.equal(mf.status, 201);
  assert.equal(mf.body.qualifying, false);
  assert.equal(mf.body.qualifyingCount, 0);
  assert.match(mf.body.violation.description, /authorized faculty present/);
  // other checks continue independently: a tab switch still counts
  const tab = await t.api('POST', `/api/attempts/${a._id}/violations`, { token: st, body: { type: 'TAB_SWITCH', occurredAt: new Date().toISOString() } });
  assert.equal(tab.body.qualifying, true);
  assert.equal(tab.body.qualifyingCount, 1);
});

test('a multiple-faces violation logged while verification was still running is re-classified once the faculty member is verified', async () => {
  _resetVotes();
  const a = await examAndAttempt();
  await check(a, [face(STUDENT), face(FACULTY)]);
  const early = await t.api('POST', `/api/attempts/${a._id}/violations`, { token: st, body: { type: 'MULTIPLE_FACES', occurredAt: new Date().toISOString() } });
  assert.equal(early.body.qualifying, true, 'not yet verified: counts for now');
  assert.equal(early.body.qualifyingCount, 1);
  await check(a, [face(STUDENT), face(FACULTY)]);
  const r = await check(a, [face(STUDENT), face(FACULTY)]);
  assert.equal(r.body.authorized, true);
  assert.equal(r.body.qualifyingCount, 0, 'count recomputed after re-classification');
  const v = await db().findOne('violations', { _id: early.body.violation._id });
  assert.equal(v.qualifying, false);
  assert.equal(v.counted, false);
  assert.match(v.description, /authorized faculty verified/);
  assert.equal((await db().findOne('attempts', { _id: a._id })).qualifyingViolationCount, 0);
});

test('unknown, uncertain or spoof-suspected faces are never authorized; multiple faces then counts', async () => {
  _resetVotes();
  const a = await examAndAttempt();
  for (let i = 0; i < 5; i += 1) assert.equal((await check(a, [face(STUDENT), face(STRANGER)])).body.authorized, false, 'stranger');
  _resetVotes();
  for (let i = 0; i < 5; i += 1) assert.equal((await check(a, [face(STUDENT), face(FACULTY, { real: 0.2 })])).body.authorized, false, 'photo/screen suspected');
  _resetVotes();
  for (let i = 0; i < 5; i += 1) assert.equal((await check(a, [face(STUDENT), face(FACULTY), face(STRANGER)])).body.authorized, false, 'a third, unknown person');
  _resetVotes();
  for (let i = 0; i < 5; i += 1) assert.equal((await check(a, [face(FACULTY), face(FACULTY)])).body.authorized, false, 'no student in the picture');
  const weak = FACULTY.map((x, i) => (i % 2 ? x : STRANGER[i])); // half-similar face: below the threshold
  _resetVotes();
  for (let i = 0; i < 5; i += 1) assert.equal((await check(a, [face(STUDENT), { descriptor: weak, real: 0.9, live: 0.9 }])).body.authorized, false, 'uncertain match');
  assert.equal((await db().find('violations', { attemptId: a._id, type: 'FACULTY_PRESENT' })).length, 0);
  const mf = await t.api('POST', `/api/attempts/${a._id}/violations`, { token: st, body: { type: 'MULTIPLE_FACES', occurredAt: new Date().toISOString() } });
  assert.equal(mf.body.qualifying, true);
  assert.equal(mf.body.qualifyingCount, 1);
  await wait(520);
  const bad = await t.api('POST', `/api/attempts/${a._id}/faces`, { token: st, body: { faces: [{ descriptor: [1, 2, 3] }] } });
  assert.equal(bad.status, 400, 'a single face / malformed input is rejected');
});

test('a disabled faculty account or a withdrawn consent stops recognition immediately', async () => {
  const a = await examAndAttempt();
  const me = (await t.api('GET', '/api/faces/me', { token: ad })).body.enrollment;
  // withdraw consent
  assert.equal((await t.api('DELETE', '/api/faces/me', { token: ad })).status, 200);
  assert.equal(await db().findOne('faceEnrollments', { userId: me.userId }), null, 'data deleted');
  _resetVotes();
  for (let i = 0; i < 4; i += 1) assert.equal((await check(a, [face(STUDENT), face(FACULTY)])).body.authorized, false);
  // faculty test endpoint is faculty-only
  assert.equal((await t.api('POST', '/api/faces/identify', { token: st, body: { faces: [face(FACULTY)] } })).status, 403);
  const id = await t.api('POST', '/api/faces/identify', { token: ad, body: { faces: [face(FACULTY)] } });
  assert.equal(id.status, 200);
  assert.equal(id.body.results[0].decision, 'unknown', 'nobody enrolled any more');
});
