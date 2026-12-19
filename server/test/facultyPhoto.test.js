// Faculty profile photo: registration needs no photo; after approval faculty upload, replace
// and remove their own photo (Settings → Profile photo) with type/size/signature checks; nobody
// can change another person's photo; the student photo upload and the biometric face
// enrolment are separate and unchanged.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MANAGEMENT, TEST_PHOTO, startApp } from './helpers.js';
import { db } from '../src/db/index.js';

let t, S, mg;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHUlEQVR4nGNkYPjPQApgIkn1qIZRDaMaRjUMKw0ACO4BH6MUPccAAAAASUVORK5CYII=';
const register = (n, extra = {}) => t.api('POST', '/api/auth/register', { body: {
  accountType: 'teacher', name: `Photo Faculty ${String.fromCharCode(64 + n)}`, email: `photo.fac${n}@college.edu`, employeeId: `PHF-${n}00${process.pid % 100}`, designation: 'Assistant Professor',
  mobileCountry: 'IN', mobileNumber: `91234${String(56000 + n).slice(-5)}`, password: 'Strong#2026', confirmPassword: 'Strong#2026', departmentId: S.departments[0]._id, ...extra,
} });
async function approvedFaculty(n) {
  const r = await register(n);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await t.api('PATCH', `/api/management/faculty/${r.body.user._id}`, { token: mg, body: { action: 'approve', accessScope: 'all' } })).status, 200);
  return { id: r.body.user._id, token: await t.login(`photo.fac${n}@college.edu`, 'Strong#2026') };
}

before(async () => {
  t = await startApp();
  S = (await t.api('GET', '/api/academic/structure')).body;
  mg = await t.login(MANAGEMENT.identifier, MANAGEMENT.password);
});
after(() => t.stop());

test('faculty registration succeeds without a photo (pending, management approval unchanged)', async () => {
  const r = await register(1);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.pending, true);
  assert.equal(r.body.user.status, 'pending');
  assert.equal(await db().count('profilePhotos', { userId: r.body.user._id }), 0, 'no photo stored');
  // still pending: no sign-in, every other field still validated
  assert.equal((await t.api('POST', '/api/auth/login', { body: { identifier: 'photo.fac1@college.edu', password: 'Strong#2026' } })).status, 403);
  const badFields = await register(2, { employeeId: '', designation: '' });
  assert.equal(badFields.status, 400);
  assert.ok(badFields.body.details.fields.employeeId && badFields.body.details.fields.designation);
  assert.ok(!badFields.body.details.fields.photo, 'a missing photo is not an error');
  // management sees it in the approvals list with no photo
  const list = (await t.api('GET', '/api/management/faculty?status=pending', { token: mg })).body;
  const row = list.faculty.find((f) => f._id === r.body.user._id);
  assert.ok(row, 'listed for approval');
  assert.equal(row.hasPhoto, false);
});

test('approved faculty upload, preview-save, replace and remove their own photo', async () => {
  const f = await approvedFaculty(3);
  let me = (await t.api('GET', '/api/auth/me', { token: f.token })).body;
  me = me.user || me;
  assert.equal(me.hasPhoto, false);
  assert.equal(me.photoUpdatedAt, null);
  const up = await t.api('PUT', '/api/profile/photo', { token: f.token, body: { photo: TEST_PHOTO } });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.user.hasPhoto, true);
  assert.ok(up.body.user.photoUpdatedAt);
  const img = await fetch(`${t.base}/api/profile/photo/${f.id}`, { headers: { Authorization: `Bearer ${f.token}` } });
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  // replace: the stored image and the timestamp change (so avatars reload)
  await new Promise((r) => setTimeout(r, 5));
  const re = await t.api('PUT', '/api/profile/photo', { token: f.token, body: { photo: PNG } });
  assert.equal(re.status, 200);
  assert.notEqual(re.body.user.photoUpdatedAt, up.body.user.photoUpdatedAt);
  assert.equal((await fetch(`${t.base}/api/profile/photo/${f.id}`, { headers: { Authorization: `Bearer ${f.token}` } })).headers.get('content-type'), 'image/png');
  assert.equal(await db().count('profilePhotos', { userId: f.id }), 1, 'replaced, not duplicated');
  // remove
  const rm = await t.api('DELETE', '/api/profile/photo', { token: f.token });
  assert.equal(rm.status, 200);
  assert.equal(rm.body.user.hasPhoto, false);
  assert.ok(await db().findOne('auditLogs', { action: 'profile.photo-updated', targetId: f.id }));
});

test('file type, size and content are validated; errors leave the saved photo unchanged', async () => {
  const f = await approvedFaculty(4);
  await t.api('PUT', '/api/profile/photo', { token: f.token, body: { photo: TEST_PHOTO } });
  const big = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(310 * 1024)]).toString('base64')}`;
  for (const [photo, why] of [
    ['data:image/gif;base64,R0lGODlhAQABAAAAACw=', 'GIF type'],
    ['data:application/pdf;base64,JVBERi0xLjQ=', 'PDF'],
    ['data:image/jpeg;base64,AAAAAAAA', 'not really a JPEG'],
    [big, 'over 300 KB'],
    ['', 'empty'],
    [undefined, 'missing'],
  ]) {
    const r = await t.api('PUT', '/api/profile/photo', { token: f.token, body: { photo } });
    assert.equal(r.status, 400, why);
    assert.ok(r.body.details?.fields?.photo, `${why}: field error`);
  }
  assert.equal((await fetch(`${t.base}/api/profile/photo/${f.id}`, { headers: { Authorization: `Bearer ${f.token}` } })).headers.get('content-type'), 'image/jpeg', 'previous photo kept');
});

test('faculty can change only their own photo; signed-out requests are refused', async () => {
  const a = await approvedFaculty(5);
  const b = await approvedFaculty(6);
  await t.api('PUT', '/api/profile/photo', { token: a.token, body: { photo: TEST_PHOTO } });
  const before = (await db().findOne('profilePhotos', { userId: a.id })).data;
  // the only write endpoint is for the signed-in account; no user id can be passed
  assert.equal((await t.api('PUT', `/api/profile/photo/${a.id}`, { token: b.token, body: { photo: PNG } })).status, 404);
  assert.equal((await t.api('PUT', '/api/profile/photo', { token: b.token, body: { photo: PNG, userId: a.id, _id: a.id } })).status, 200);
  assert.equal((await db().findOne('profilePhotos', { userId: a.id })).data, before, 'A\'s photo untouched');
  assert.ok(await db().findOne('profilePhotos', { userId: b.id }), 'saved for B (the signed-in faculty)');
  assert.equal((await t.api('DELETE', `/api/profile/photo/${a.id}`, { token: b.token })).status, 404);
  assert.equal((await t.api('PUT', '/api/profile/photo', { body: { photo: PNG } })).status, 401);
});

test('student photo upload and faculty biometric enrolment are separate and unchanged', async () => {
  const st = await t.login('demo_student', 'Student@123');
  const s = await t.api('PUT', '/api/profile/photo', { token: st, body: { photo: TEST_PHOTO } });
  assert.equal(s.status, 200);
  assert.equal(s.body.user.hasPhoto, true);
  const f = await approvedFaculty(7);
  await t.api('PUT', '/api/profile/photo', { token: f.token, body: { photo: TEST_PHOTO } });
  const bio = (await t.api('GET', '/api/faces/me', { token: f.token })).body;
  assert.ok(!bio.enrollment || bio.enrollment.status === 'not-enrolled', 'a profile photo is not a biometric enrolment');
  assert.equal(await db().count('faceEnrollments', { userId: f.id }), 0);
});
