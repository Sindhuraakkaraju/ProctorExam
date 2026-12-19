// Student face registration (consent, live webcam), deletion requests, pre-exam identity
// verification, and the staff view of registrations. See services/studentFaces.js.
//
// Access control
//  - /me/*, /verify: the signed-in STUDENT only, for their own account (never another id).
//  - staff endpoints: management and all-department administrators. Demo staff accounts can
//    act only on demo students (they can never authorize or delete a real identity).
//  - No endpoint ever returns face descriptors; thumbnails go only to the student themself
//    and to authorized staff.
import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole } from '../middleware/auth.js';
import { isAllAccess } from '../services/access.js';
import { audit } from '../services/audit.js';
import { canStudentSeeExam } from '../services/studentAccess.js';
import { notify, notifyManagement } from '../services/notify.js';
import { accountStatus } from '../services/users.js';
import { FACE_MATCH, loadTemplates, rank } from '../services/faceRecognition.js';
import {
  STUDENT_CONSENT_TEXT, STUDENT_CONSENT_VERSION, STUDENT_FACE, STUDENT_PURPOSE, closestOtherStudent, decideSamples, encryptStudentDescriptors,
  encryptStudentThumbnail, enrolmentOf, enrolmentView, forgetTemplate, templateOf, validateStudentEnrolment,
} from '../services/studentFaces.js';
import { HttpError, bad, forbidden, newId, notFound, str } from '../util.js';

const router = Router();

const throttle = new Map(); // `${userId}:${kind}` -> last call
function limit(req, kind, ms) {
  const k = `${req.user._id}:${kind}`;
  const now = Date.now();
  if (now - (throttle.get(k) || 0) < ms) throw new HttpError(429, 'Too many requests — wait a moment and try again.');
  throttle.set(k, now);
  if (throttle.size > 20000) throttle.delete(throttle.keys().next().value);
}

// ---------------- student ----------------
const student = requireRole('student');

router.get('/me', student, async (req, res) => {
  const e = await enrolmentOf(req.user._id);
  res.json({
    enrollment: enrolmentView(e, { thumbnail: true }),
    registrationNumber: req.user.studentId || null,
    consentText: STUDENT_CONSENT_TEXT, consentVersion: STUDENT_CONSENT_VERSION, purpose: STUDENT_PURPOSE,
    limits: { min: STUDENT_FACE.enrolMin, max: STUDENT_FACE.enrolMax },
  });
});

// POST /api/student-faces/me — first registration (or re-registration after an approved
// deletion). Never replaces an existing registration.
router.post('/me', student, async (req, res) => {
  if (accountStatus(req.user) !== 'active') throw forbidden('Only active student accounts can register a face.');
  const registrationNumber = str(req.user.studentId, 40);
  if (!registrationNumber) throw bad('Your account has no registration number. Ask your institution to add it before registering your face.');
  let parsed;
  try { parsed = validateStudentEnrolment(req.body); } catch (err) { throw new HttpError(err.status || 400, err.message); }
  if (await enrolmentOf(req.user._id)) throw new HttpError(409, 'Your face is already registered. To register again, request deletion of the current registration first.', { code: 'FACE_ALREADY_ENROLLED' });
  limit(req, 'enrol', 2000); // the duplicate-person search below compares with every registration

  // The same person must not be registered under two accounts, and a faculty member's face
  // must not be registered as a student (no mixing of identities). The response never names
  // the other person.
  const dup = await closestOtherStudent(parsed.descs, req.user._id);
  if (dup.similarity >= STUDENT_FACE.duplicateThreshold) {
    await audit(req, 'face.student.duplicate_blocked', { type: 'user', id: req.user._id, name: req.user.name }, { registrationNumber, similarity: Math.round(dup.similarity * 1000) / 1000, otherUserId: dup.userId });
    throw new HttpError(409, 'This face is already registered to another student account. If this is a mistake, contact your institution.', { code: 'FACE_DUPLICATE' });
  }
  const faculty = await loadTemplates();
  for (const d of parsed.descs) {
    const { best } = rank(d, faculty);
    if (best && best.similarity >= FACE_MATCH.threshold) {
      await audit(req, 'face.student.duplicate_blocked', { type: 'user', id: req.user._id, name: req.user.name }, { registrationNumber, reason: 'matches an enrolled faculty member' });
      throw new HttpError(409, 'This face is already registered to another account. If this is a mistake, contact your institution.', { code: 'FACE_DUPLICATE' });
    }
  }

  const now = new Date().toISOString();
  const previous = await db().count('auditLogs', { action: 'face.student.deleted', targetId: req.user._id });
  const saved = await db().transaction(async () => {
    await db().lock('users', req.user._id);
    if (await enrolmentOf(req.user._id)) throw new HttpError(409, 'Your face is already registered. To register again, request deletion of the current registration first.', { code: 'FACE_ALREADY_ENROLLED' });
    const taken = await db().findOne('studentFaceEnrollments', { registrationNumber });
    if (taken) throw new HttpError(409, 'A face is already registered for this registration number. Contact your institution.', { code: 'REGNO_ALREADY_ENROLLED' });
    const doc = {
      _id: newId(), userId: req.user._id, registrationNumber, status: 'active',
      descriptors: encryptStudentDescriptors(parsed.descs), thumbnail: encryptStudentThumbnail(parsed.thumb), sampleCount: parsed.descs.length,
      source: 'webcam', quality: parsed.quality, model: STUDENT_FACE.model, consentAt: now, consentVersion: STUDENT_CONSENT_VERSION,
      enrollmentNumber: previous + 1, deletionRequestedAt: null, deletionReason: null, createdAt: now, updatedAt: now,
    };
    await db().insert('studentFaceEnrollments', doc);
    return doc;
  });
  await audit(req, 'face.student.enrolled', { type: 'user', id: req.user._id, name: req.user.name }, { registrationNumber, samples: saved.sampleCount, enrollmentNumber: saved.enrollmentNumber, consentVersion: STUDENT_CONSENT_VERSION });
  await notify(req.user, { category: 'security', type: 'face-registered', title: 'Face registration saved', body: 'Your face was registered for identity verification in exams. If you did not do this, contact your institution.', link: '/profile' });
  res.status(201).json({ enrollment: enrolmentView(saved, { thumbnail: true }), message: 'Your face is registered. It will be used to verify your identity before and during exams.' });
});

// Deletion request (withdraw consent). Staff approve it, which deletes the template; only then
// can the student register again.
router.post('/me/deletion-request', student, async (req, res) => {
  const e = await enrolmentOf(req.user._id);
  if (!e) throw notFound('Face registration');
  if (e.status === 'deletion_requested') return res.json({ enrollment: enrolmentView(e, { thumbnail: true }) });
  const now = new Date().toISOString();
  const saved = await db().update('studentFaceEnrollments', e._id, { status: 'deletion_requested', deletionRequestedAt: now, deletionReason: str(req.body?.reason, 500) || null, updatedAt: now });
  await audit(req, 'face.student.deletion_requested', { type: 'user', id: req.user._id, name: req.user.name }, { registrationNumber: e.registrationNumber, reason: str(req.body?.reason, 500) || undefined });
  await notifyManagement({ category: 'security', type: 'face-deletion-request', title: 'Face data deletion request', body: `${req.user.name} (${e.registrationNumber}) asked for their face registration to be deleted.`, link: '/admin/face' });
  res.json({ enrollment: enrolmentView(saved, { thumbnail: true }), message: 'Deletion requested. Your institution will process it; identity checks continue until then.' });
});

router.delete('/me/deletion-request', student, async (req, res) => {
  const e = await enrolmentOf(req.user._id);
  if (!e || e.status !== 'deletion_requested') throw notFound('Deletion request');
  const saved = await db().update('studentFaceEnrollments', e._id, { status: 'active', deletionRequestedAt: null, deletionReason: null, updatedAt: new Date().toISOString() });
  await audit(req, 'face.student.deletion_cancelled', { type: 'user', id: req.user._id, name: req.user.name }, { registrationNumber: e.registrationNumber });
  res.json({ enrollment: enrolmentView(saved, { thumbnail: true }) });
});

// POST /api/student-faces/verify { examId, faces: [{descriptor, real, live, score}] (3–5 live frames) }
// Pre-exam 1:1 check against the student's OWN template. Recorded in identity_events; the
// attempt start reads the latest result. Returns only the decision (no scores), so the
// endpoint cannot be used to tune a fake face against the template.
router.post('/verify', student, async (req, res) => {
  limit(req, 'verify', 1500);
  const examId = str(req.body?.examId, 100);
  const exam = examId ? await db().findOne('exams', { _id: examId }) : null;
  if (!exam || !canStudentSeeExam(exam, req.user, { hasOpenAttempt: Boolean(await db().findOne('attempts', { studentId: req.user._id, examId, status: 'in_progress' })) })) throw notFound('Exam');
  const faces = Array.isArray(req.body?.faces) ? req.body.faces.slice(0, 5) : [];
  if (faces.length < 3) throw bad('Capture at least 3 live frames of your face.');
  const e = await enrolmentOf(req.user._id);
  const t = templateOf(e);
  const r = decideSamples(faces, t);
  await db().insert('identityEvents', {
    _id: newId(), userId: req.user._id, registrationNumber: req.user.studentId || null, examId, attemptId: null, phase: 'pre-exam',
    decision: r.decision, similarity: r.similarity, realScore: r.real, liveScore: r.live, samples: r.samples, createdAt: new Date().toISOString(),
  });
  const message = {
    verified: 'Identity verified — you can start the exam.',
    uncertain: 'Your identity could not be confirmed. Improve the lighting, face the camera directly, remove anything covering your face and try again.',
    spoof_suspected: 'The live-face check did not pass (the camera picture may look like a photo or a screen). Sit in front of the camera yourself and try again.',
    mismatch: 'The face in the camera does not match the registered face for this account. This check is recorded for faculty review.',
    not_enrolled: 'You have not registered your face yet.',
  }[r.decision];
  res.json({ decision: r.decision, enrolled: Boolean(t), message });
});

// ---------------- staff ----------------
const staff = [requireRole('admin'), (req, _res, next) => (isAllAccess(req.user) ? next() : next(forbidden('Only management and administrators with access to all departments can manage student face registrations.')))];
// Demo staff accounts may only act on demo students, never on real identities.
const assertMayAct = (actor, owner) => {
  if (actor.demo && !owner?.demo) throw forbidden('Demo accounts cannot manage the face registration of real students.');
};

router.get('/', ...staff, async (req, res) => {
  const status = str(req.query.status, 30);
  const rows = await db().find('studentFaceEnrollments', status ? { status } : {}, { sort: { updatedAt: -1 } });
  const users = Object.fromEntries((await db().find('users', { _id: { $in: rows.map((r) => r.userId) } })).map((u) => [u._id, u]));
  res.json({
    enrollments: rows.map((e) => ({ ...enrolmentView(e), student: users[e.userId] ? { name: users[e.userId].name, email: users[e.userId].email, studentId: users[e.userId].studentId, demo: Boolean(users[e.userId].demo) } : null })),
    total: rows.length, pendingDeletion: rows.filter((r) => r.status === 'deletion_requested').length,
  });
});

router.get('/:id/thumbnail', ...staff, async (req, res) => {
  const e = await db().findOne('studentFaceEnrollments', { _id: str(req.params.id, 64) });
  if (!e) throw notFound('Face registration');
  const owner = await db().findOne('users', { _id: e.userId });
  assertMayAct(req.user, owner);
  await audit(req, 'face.student.thumbnail_viewed', { type: 'user', id: e.userId, name: owner?.name }, { registrationNumber: e.registrationNumber });
  res.json({ thumbnail: enrolmentView(e, { thumbnail: true }).thumbnail });
});

router.get('/events', ...staff, async (req, res) => {
  const filter = {};
  if (req.query.userId) filter.userId = str(req.query.userId, 64);
  if (req.query.attemptId) filter.attemptId = str(req.query.attemptId, 64);
  const rows = await db().find('identityEvents', filter, { sort: { createdAt: -1 }, limit: 500 });
  res.json({ events: rows });
});

// Approve a deletion request (or delete on the institution's own decision): removes the
// encrypted template and thumbnail. Identity events (decisions, no biometrics) are kept for
// the exam records. The student may then register again.
router.post('/:id/delete', ...staff, async (req, res) => {
  const e = await db().findOne('studentFaceEnrollments', { _id: str(req.params.id, 64) });
  if (!e) throw notFound('Face registration');
  const owner = await db().findOne('users', { _id: e.userId });
  assertMayAct(req.user, owner);
  await db().remove('studentFaceEnrollments', e._id);
  forgetTemplate(e._id);
  await audit(req, 'face.student.deleted', { type: 'user', id: e.userId, name: owner?.name }, { registrationNumber: e.registrationNumber, onRequest: e.status === 'deletion_requested', note: str(req.body?.note, 500) || undefined });
  if (owner) await notify(owner, { category: 'security', type: 'face-deleted', title: 'Face registration deleted', body: 'Your face registration data was deleted. You can register again from your profile when you are ready.', link: '/profile' });
  res.json({ ok: true });
});

router.post('/:id/reject-deletion', ...staff, async (req, res) => {
  const e = await db().findOne('studentFaceEnrollments', { _id: str(req.params.id, 64) });
  if (!e || e.status !== 'deletion_requested') throw notFound('Deletion request');
  const owner = await db().findOne('users', { _id: e.userId });
  assertMayAct(req.user, owner);
  const note = str(req.body?.note, 500);
  if (!note) throw bad('Give the reason for keeping the registration.');
  const saved = await db().update('studentFaceEnrollments', e._id, { status: 'active', deletionRequestedAt: null, deletionReason: null, updatedAt: new Date().toISOString() });
  await audit(req, 'face.student.deletion_rejected', { type: 'user', id: e.userId, name: owner?.name }, { registrationNumber: e.registrationNumber, note });
  if (owner) await notify(owner, { category: 'security', type: 'face-deletion-rejected', title: 'Face data deletion request declined', body: `Your request was declined: ${note}`, link: '/profile' });
  res.json({ enrollment: enrolmentView(saved) });
});

export default router;
