// Digital hall ticket with live face verification: the server computes the reference from the
// SAVED profile photo (real FaceRes model, WASM), compares the live descriptors, issues a ticket
// only on a clear match, and a new attempt (and its timer) starts only with that ticket, once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANAGEMENT, TEST_PHOTO, startApp } from './helpers.js';
import { db } from '../src/db/index.js';
import { encryptField } from '../src/services/fieldCrypto.js';
import { analyzePhoto } from '../src/services/photoFace.js';
import { HALL_TICKET_CONSENT_VERSION as CV } from '../src/services/hallTickets.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets/faces');
const jpg = (f) => `data:image/jpeg;base64,${fs.readFileSync(path.join(dir, f)).toString('base64')}`;
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const person = () => Array.from({ length: 1024 }, gauss); // SYNTHETIC identity (logic tests)
const frame = (base, noise = 0.45) => base.map((x) => x + noise * gauss()); // cosine ≈ 0.9
const mix = (a, b, w) => a.map((x, i) => w * x + (1 - w) * b[i]);
const live = (descs, extra = {}) => descs.map((d) => ({ descriptor: Array.from(d), score: 0.96, real: 0.9, live: 0.92, ...extra }));

let t, mg, S, cat, cse, ece;
async function newStudent(code, n) {
  const d = S.departments.find((x) => x.code === code);
  const r = await t.api('POST', '/api/auth/register', { body: {
    accountType: 'student', name: `Ticket Student ${String.fromCharCode(64 + n)}`, email: `ticket.${n}.${code.toLowerCase()}@example.org`, studentId: `HT${code.slice(0, 2)}${String(n).padStart(4, '0')}`,
    mobileCountry: 'IN', mobileNumber: `95${String(40000000 + n).padStart(8, '0')}`, password: 'Strong#2026', confirmPassword: 'Strong#2026',
    departmentId: d._id, sectionId: d.sections[0]._id, batchId: S.batches[0]._id,
  } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token, user: r.body.user, dept: d };
}
async function examFor(code, extra = {}) {
  const sub = cat.departments.find((x) => x.code === code).subjects[0];
  const r = await t.api('POST', '/api/exams', { token: mg, body: { title: `${code} hall-ticket exam ${Math.random().toString(36).slice(2, 6)}`, duration: 30, maxAttempts: 3, status: 'published', subjectId: sub._id, questions: [{ questionText: 'Q1', options: ['a', 'b'], correctAnswer: 0, marks: 4, topic: 'T' }], ...extra } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
// Synthetic reference: as if the server had computed `base` from the saved photo.
async function setReference(userId, base) {
  const row = await db().findOne('profilePhotos', { userId });
  await db().update('profilePhotos', row._id, { faceRef: encryptField(JSON.stringify(base)), faceRefFor: String(row.updatedAt), faceRefStatus: 'ok' });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// one check per 1.5 s per student is allowed (rate limit), so the helper waits
const verify = async (s, examId, faces, extra = {}) => { await wait(1600); return t.api('POST', '/api/hall-tickets/verify', { token: s.token, body: { examId, consent: true, consentVersion: CV, faces, ...extra } }); };
const start = (s, examId, hallTicketId) => t.api('POST', '/api/attempts', { token: s.token, body: { examId, media: { camera: true }, hallTicketId } });

before(async () => {
  t = await startApp();
  mg = await t.login(MANAGEMENT.identifier, MANAGEMENT.password);
  S = (await t.api('GET', '/api/academic/structure')).body;
  cat = (await t.api('GET', '/api/subjects/catalogue', { token: mg })).body;
  cse = await examFor('CSE');
  ece = await examFor('ECE');
});
after(() => t.stop());

test('REAL model: the saved profile photo is the reference; matching live frames → verified + hall ticket; another person → mismatch', async () => {
  const s = await newStudent('CSE', 1);
  // no profile photo yet
  const prep0 = await t.api('GET', `/api/hall-tickets/prepare?examId=${cse._id}`, { token: s.token });
  assert.equal(prep0.status, 200);
  assert.equal(prep0.body.hasProfilePhoto, false);
  const own = [];
  for (const f of ['p1-live1.jpg', 'p1-live2.jpg', 'p1-live3.jpg']) own.push((await analyzePhoto(jpg(f))).descriptor);
  const noPhoto = await verify(s, cse._id, live(own));
  assert.equal(noPhoto.status, 409);
  assert.equal(noPhoto.body.details.photoStatus, 'no_photo');
  // the student uploads their profile photo (existing profile-photo API)
  assert.equal((await t.api('PUT', '/api/profile/photo', { token: s.token, body: { photo: jpg('p1-profile.jpg') } })).status, 200);
  const ok = await verify(s, cse._id, live(own));
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.decision, 'verified');
  const tk = ok.body.ticket;
  assert.equal(tk.college, 'Geethanjali Institute of Science and Technology');
  assert.equal(tk.title, 'ONLINE EXAMINATION HALL TICKET');
  assert.equal(tk.student.name, s.user.name);
  assert.equal(tk.student.registrationNumber, s.user.studentId);
  assert.match(tk.student.department, /Computer Science/);
  assert.equal(tk.photo.url, `/api/profile/photo/${s.user._id}`, 'the hall ticket shows the SAVED profile photo');
  assert.equal(tk.exam.title, cse.title);
  assert.equal(tk.exam.subject, cse.subject);
  assert.equal(tk.exam.duration, 30);
  assert.equal(tk.exam.totalMarks, 4);
  assert.match(tk.ticketNumber, /^GIST-CSE-\d{6}-[2-9A-HJ-NP-Z]{8}$/);
  assert.ok(tk.verification.similarity >= 0.57);
  assert.ok(!/"(descriptor|faceRef|embedding)"\s*:/.test(JSON.stringify(ok.body)), 'no descriptors returned');
  // the reference was computed on the server from the stored photo and kept encrypted
  const row = await db().findOne('profilePhotos', { userId: s.user._id });
  assert.equal(row.faceRefStatus, 'ok');
  assert.ok(!row.faceRef.startsWith('['), 'encrypted');
  assert.equal(row.data, jpg('p1-profile.jpg'), 'the profile photo itself is unchanged');
  // a different person in front of the camera
  const other = [];
  for (const f of ['p2-live1.jpg', 'p3-live1.jpg', 'p2-profile.jpg']) other.push((await analyzePhoto(jpg(f))).descriptor);
  const bad = await verify(s, cse._id, live(other));
  assert.equal(bad.status, 200);
  assert.equal(bad.body.decision, 'mismatch');
  assert.ok(!bad.body.ticket);
  assert.match(bad.body.message, /does not match/);
  // every check is recorded (decision + score only, no images)
  const ev = await db().find('identityEvents', { userId: s.user._id, phase: 'hall-ticket' });
  assert.deepEqual(ev.map((e) => e.decision).sort(), ['mismatch', 'verified']);
  assert.ok(ev.every((e) => !('image' in e) && !('descriptor' in e)));
});

test('REAL model: a profile photo without a usable face cannot be used (clear message)', async () => {
  const s = await newStudent('CSE', 2);
  await t.api('PUT', '/api/profile/photo', { token: s.token, body: { photo: TEST_PHOTO } }); // 8×8 px, no face
  const r = await verify(s, cse._id, live([person(), person(), person()]));
  assert.equal(r.status, 409);
  assert.equal(r.body.details.code, 'PROFILE_PHOTO_UNUSABLE');
  assert.equal(r.body.details.photoStatus, 'no_face');
  assert.match(r.body.error, /No face could be found in your saved profile photograph/);
});

test('decisions: uncertain, spoof, unclear capture and missing consent never issue a ticket', async () => {
  const s = await newStudent('CSE', 3);
  await t.api('PUT', '/api/profile/photo', { token: s.token, body: { photo: TEST_PHOTO } });
  const me = person();
  await setReference(s.user._id, me);
  const stranger = person();
  // between the thresholds → uncertain (retry), not approved
  const unsure = await verify(s, cse._id, live([0.38, 0.39, 0.4].map((w) => mix(me, stranger, w))) /* cosine ≈ 0.52–0.55 */);
  assert.equal(unsure.body.decision, 'uncertain');
  assert.ok(!unsure.body.ticket);
  // matching face but the live-face check fails (photo/screen held up) → spoof suspected
  const spoof = await verify(s, cse._id, live([frame(me), frame(me), frame(me)], { real: 0.1, live: 0.2 }));
  assert.equal(spoof.body.decision, 'spoof_suspected');
  assert.ok(!spoof.body.ticket);
  // unreadable / too few frames / no consent
  assert.equal((await verify(s, cse._id, [{ descriptor: [1, 2] }, { descriptor: 'x' }, {}])).body.decision, 'unreadable');
  assert.equal((await verify(s, cse._id, live([frame(me), frame(me)]))).status, 400);
  assert.equal((await verify(s, cse._id, live([frame(me), frame(me), frame(me)]), { consent: false })).status, 400);
  assert.equal(await db().count('hallTickets', { userId: s.user._id }), 0);
  // then a clear match works
  const ok = await verify(s, cse._id, live([frame(me), frame(me), frame(me)]));
  assert.equal(ok.body.decision, 'verified');
});

test('starting an exam needs a valid hall ticket: once, own, unexpired, same photo; the timer starts at Start Examination', async () => {
  const s = await newStudent('CSE', 4);
  const s2 = await newStudent('CSE', 5);
  for (const x of [s, s2]) await t.api('PUT', '/api/profile/photo', { token: x.token, body: { photo: TEST_PHOTO } });
  const me = person(); const me2 = person();
  await setReference(s.user._id, me); await setReference(s2.user._id, me2);
  // no ticket → refused
  const none = await start(s, cse._id, null);
  assert.equal(none.status, 409);
  assert.equal(none.body.details.code, 'HALL_TICKET_REQUIRED');
  const tk = (await verify(s, cse._id, live([frame(me), frame(me), frame(me)]))).body.ticket;
  // another student cannot use it
  assert.equal((await start(s2, cse._id, tk._id)).status, 409);
  assert.equal((await t.api('GET', `/api/hall-tickets/${tk._id}`, { token: s2.token })).status, 404, 'not visible to another student');
  assert.equal((await t.api('GET', `/api/hall-tickets/${tk._id}`, { token: s.token })).status, 200);
  assert.equal((await t.api('GET', `/api/hall-tickets/${tk._id}`, { token: mg })).status, 200, 'staff can review it');
  // a ticket for another exam does not work
  const other = await examFor('CSE');
  assert.equal((await start(s, other._id, tk._id)).status, 409);
  // timer: the attempt starts when Start Examination is pressed (after the ticket was issued)
  await new Promise((r) => setTimeout(r, 1100));
  const a = await start(s, cse._id, tk._id);
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const attempt = await db().findOne('attempts', { _id: a.body._id });
  assert.equal(attempt.hallTicketNumber, tk.ticketNumber);
  assert.ok(new Date(attempt.startedAt) - new Date(tk.issuedAt) >= 1000, 'timer started at Start Examination, not at verification');
  assert.equal(new Date(attempt.expiresAt) - new Date(attempt.startedAt), 30 * 60000);
  assert.equal((await db().findOne('hallTickets', { _id: tk._id })).status, 'used');
  // resuming the attempt in progress needs no new ticket; verifying again is refused meanwhile
  assert.equal((await start(s, cse._id, null)).status, 200);
  assert.equal((await verify(s, cse._id, live([frame(me), frame(me), frame(me)]))).body.details?.code, 'ATTEMPT_IN_PROGRESS');
  await t.api('POST', `/api/attempts/${a.body._id}/submit`, { token: s.token, body: {} });
  // the used ticket cannot start a second attempt
  const again = await start(s, cse._id, tk._id);
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already been used/);
  // expired ticket
  const tk2 = (await verify(s, cse._id, live([frame(me), frame(me), frame(me)]))).body.ticket;
  await db().update('hallTickets', tk2._id, { expiresAt: new Date(Date.now() - 1000).toISOString() });
  assert.match((await start(s, cse._id, tk2._id)).body.error, /expired/);
  // profile photo changed after verification → verify again
  const tk3 = (await verify(s, cse._id, live([frame(me), frame(me), frame(me)]))).body.ticket;
  await t.api('PUT', '/api/profile/photo', { token: s.token, body: { photo: jpg('p1-profile.jpg') } });
  assert.match((await start(s, cse._id, tk3._id)).body.error, /profile photograph changed/);
  // a newer ticket retires older unused ones
  await setReference(s.user._id, me);
  const tk4 = (await verify(s, cse._id, live([frame(me), frame(me), frame(me)]))).body.ticket;
  const tk5 = (await verify(s, cse._id, live([frame(me), frame(me), frame(me)]))).body.ticket;
  assert.equal((await db().findOne('hallTickets', { _id: tk4._id })).status, 'expired');
  assert.equal((await start(s, cse._id, tk5._id)).status, 201);
});

test('department and eligibility rules apply to the hall ticket too', async () => {
  const s = await newStudent('CSE', 6);
  await t.api('PUT', '/api/profile/photo', { token: s.token, body: { photo: TEST_PHOTO } });
  const me = person();
  await setReference(s.user._id, me);
  assert.equal((await t.api('GET', `/api/hall-tickets/prepare?examId=${ece._id}`, { token: s.token })).status, 404, 'another department\'s exam');
  assert.equal((await verify(s, ece._id, live([frame(me), frame(me), frame(me)]))).status, 404);
  const later = await examFor('CSE', { scheduledAt: new Date(Date.now() + 3600000).toISOString() });
  assert.equal((await verify(s, later._id, live([frame(me), frame(me), frame(me)]))).status, 400, 'not open yet');
  const draft = await examFor('CSE', { status: 'draft' });
  assert.equal((await verify(s, draft._id, live([frame(me), frame(me), frame(me)]))).status, 404, 'unpublished');
  // staff cannot use the student endpoints
  assert.equal((await t.api('POST', '/api/hall-tickets/verify', { token: mg, body: { examId: cse._id } })).status, 403);
});
