// Digital hall tickets (live face verification against the saved profile photo).
//
//  GET  /api/hall-tickets/prepare?examId=  (student) eligibility + whether a usable profile photo exists
//  POST /api/hall-tickets/verify           (student) { examId, consent, consentVersion, faces: 3–5 live descriptors }
//  GET  /api/hall-tickets/:id              (the student it belongs to, or staff) the ticket
//
// Access control: a student acts only for their own account (never another id), only for a
// published exam of their own department that they may start now. Only the decision and the
// ticket are returned — never the reference descriptor or per-frame scores. Every check is
// recorded in identity_events (phase "hall-ticket") and the audit log.
import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole, isStaff } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { profileComplete } from '../services/academic.js';
import { canStudentSeeExam } from '../services/studentAccess.js';
import { profilePhotoReference } from '../services/photoFace.js';
import {
  DECISION_MESSAGE, HALL_TICKET, HALL_TICKET_CONSENT_TEXT, HALL_TICKET_CONSENT_VERSION, decideLiveVsPhoto, newTicketNumber,
} from '../services/hallTickets.js';
import { HttpError, bad, newId, notFound, str } from '../util.js';

const router = Router();
const student = requireRole('student');

const throttle = new Map();
function limit(req, kind, ms) {
  const k = `${req.user._id}:${kind}`;
  const now = Date.now();
  if (now - (throttle.get(k) || 0) < ms) throw new HttpError(429, 'Too many requests — wait a moment and try again.');
  throttle.set(k, now);
  if (throttle.size > 20000) throttle.delete(throttle.keys().next().value);
}

const PHOTO_PROBLEM = {
  no_photo: 'You have no saved profile photograph. Upload a clear photo of your face on your profile page (My profile → Change photo), then come back to start the exam.',
  no_face: 'No face could be found in your saved profile photograph. Upload a clear, front-facing photo of your face on your profile page.',
  multiple_faces: 'Your saved profile photograph shows more than one face. Upload a photo of you alone on your profile page.',
  unclear: 'Your saved profile photograph is not clear enough for face verification (too small, blurred, dark or turned away). Upload a clear, front-facing photo on your profile page.',
  unsupported: 'Your saved profile photograph is in a format the server cannot read. Upload it again as a JPEG or PNG on your profile page.',
  error: 'Face verification is not available on the server right now. Try again in a moment; if it continues, contact your institution.',
};

// The exam must be one this student may start NOW (same rules as POST /api/attempts).
async function eligibleExam(req, examId) {
  const exam = examId ? await db().findOne('exams', { _id: examId }) : null;
  if (!exam || !canStudentSeeExam(exam, req.user)) throw notFound('Exam');
  if (!profileComplete(req.user)) throw new HttpError(409, 'Complete your academic profile (department, section and batch) before starting an exam.', { code: 'PROFILE_INCOMPLETE' });
  if (exam.scheduledAt && new Date(exam.scheduledAt) > new Date()) throw bad(`This exam opens at ${new Date(exam.scheduledAt).toLocaleString()}`);
  const mine = await db().find('attempts', { studentId: req.user._id, examId });
  if (mine.some((a) => a.status === 'in_progress')) throw new HttpError(409, 'You already have this exam in progress — resume it instead.', { code: 'ATTEMPT_IN_PROGRESS' });
  if (mine.length >= exam.maxAttempts) throw new HttpError(409, 'You have used all attempts for this exam');
  return exam;
}

async function ticketView(t) {
  const [user, exam] = await Promise.all([db().findOne('users', { _id: t.userId }), db().findOne('exams', { _id: t.examId })]);
  const dept = user?.departmentId ? await db().findOne('departments', { _id: user.departmentId }) : null;
  const expired = t.status === 'issued' && new Date(t.expiresAt) < new Date();
  return {
    _id: t._id, ticketNumber: t.ticketNumber, status: expired ? 'expired' : t.status, issuedAt: t.issuedAt, expiresAt: t.expiresAt, usedAt: t.usedAt || null, attemptId: t.attemptId || null,
    college: HALL_TICKET.college, title: HALL_TICKET.title,
    verification: { decision: 'verified', similarity: t.similarity, method: 'Live webcam capture compared with the saved profile photograph (FaceRes face descriptors)' },
    student: { _id: t.userId, name: user?.name || '', registrationNumber: user?.studentId || '', department: dept ? `${dept.name}${dept.code ? ` (${dept.code})` : ''}` : '' },
    // Always the SAVED profile photograph (never the live capture, which is not stored).
    photo: { url: `/api/profile/photo/${t.userId}`, version: t.photoVersion },
    exam: exam ? {
      _id: exam._id, title: exam.title, subject: exam.subject || '', scheduledAt: exam.scheduledAt || null,
      duration: exam.duration, totalMarks: exam.totalMarks, questionCount: exam.questionCount,
    } : null,
  };
}

router.get('/prepare', student, async (req, res) => {
  const exam = await eligibleExam(req, str(req.query.examId, 100));
  const photo = await db().findOne('profilePhotos', { userId: req.user._id });
  res.json({
    examId: exam._id, required: HALL_TICKET.required, hasProfilePhoto: Boolean(photo?.data),
    photoProblem: photo?.data ? null : PHOTO_PROBLEM.no_photo,
    consentText: HALL_TICKET_CONSENT_TEXT, consentVersion: HALL_TICKET_CONSENT_VERSION,
    frames: { min: HALL_TICKET.minFrames, max: HALL_TICKET.maxFrames },
  });
});

router.post('/verify', student, async (req, res) => {
  limit(req, 'verify', 1500);
  const exam = await eligibleExam(req, str(req.body?.examId, 100));
  if (req.body?.consent !== true || req.body?.consentVersion !== HALL_TICKET_CONSENT_VERSION) throw bad('Consent is required: read the notice and tick the box to verify your identity with the camera.');
  const faces = Array.isArray(req.body?.faces) ? req.body.faces.slice(0, HALL_TICKET.maxFrames) : [];
  if (faces.length < HALL_TICKET.minFrames) throw bad(`Capture at least ${HALL_TICKET.minFrames} live frames of your face.`);

  const ref = await profilePhotoReference(req.user._id);
  if (ref.status !== 'ok') {
    await audit(req, 'hallticket.photo_unusable', { type: 'exam', id: exam._id, name: exam.title }, { status: ref.status, error: ref.error });
    return res.status(409).json({ error: PHOTO_PROBLEM[ref.status] || PHOTO_PROBLEM.error, details: { code: ref.status === 'error' ? 'FACE_SERVICE_UNAVAILABLE' : 'PROFILE_PHOTO_UNUSABLE', photoStatus: ref.status } });
  }
  const r = decideLiveVsPhoto(faces, ref.descriptor);
  const now = new Date();
  await db().insert('identityEvents', {
    _id: newId(), userId: req.user._id, registrationNumber: req.user.studentId || null, examId: exam._id, attemptId: null, phase: 'hall-ticket',
    decision: r.decision, similarity: r.similarity, realScore: r.real ?? null, liveScore: r.live ?? null, samples: r.frames, createdAt: now.toISOString(),
  });
  await audit(req, `hallticket.${r.decision === 'verified' ? 'verified' : 'failed'}`, { type: 'exam', id: exam._id, name: exam.title }, { decision: r.decision, similarity: r.similarity });
  if (r.decision !== 'verified') return res.json({ decision: r.decision, message: DECISION_MESSAGE[r.decision] });

  // Earlier unused tickets of this student for this exam are retired: only the newest is valid.
  for (const old of await db().find('hallTickets', { userId: req.user._id, examId: exam._id, status: 'issued' })) await db().update('hallTickets', old._id, { status: 'expired' });
  const dept = req.user.departmentId ? await db().findOne('departments', { _id: req.user.departmentId }) : null;
  let ticket;
  for (let i = 0; i < 5 && !ticket; i += 1) {
    try {
      ticket = await db().insert('hallTickets', {
        _id: newId(), ticketNumber: newTicketNumber(dept?.code, now), userId: req.user._id, examId: exam._id, attemptId: null, status: 'issued',
        similarity: r.similarity, realScore: r.real ?? null, liveScore: r.live ?? null, photoVersion: ref.photoVersion,
        issuedAt: now.toISOString(), expiresAt: new Date(now.getTime() + HALL_TICKET.validMinutes * 60000).toISOString(), usedAt: null,
      });
    } catch (err) { if (i === 4) throw err; } // ticket-number collision: draw again
  }
  res.status(201).json({ decision: 'verified', message: DECISION_MESSAGE.verified, ticket: await ticketView(ticket) });
});

router.get('/:id', async (req, res) => {
  const t = await db().findOne('hallTickets', { _id: str(req.params.id, 64) });
  if (!t) throw notFound('Hall ticket');
  if (t.userId !== req.user._id && !isStaff(req.user)) throw notFound('Hall ticket');
  res.json({ ticket: await ticketView(t) });
});

// Used by POST /api/attempts: the ticket must be this student's, for this exam, unused, not
// expired, issued for the profile photo saved now. Marks it used (within the caller's
// transaction) and returns it.
export async function consumeHallTicket(user, examId, ticketId, attemptId) {
  const fail = (msg, code = 'HALL_TICKET_REQUIRED') => new HttpError(409, msg, { code });
  if (!ticketId) throw fail('Verify your identity and open your hall ticket before starting this exam.');
  await db().lock('hallTickets', ticketId);
  const t = await db().findOne('hallTickets', { _id: ticketId });
  if (!t || t.userId !== user._id || t.examId !== examId) throw fail('This hall ticket is not valid for this exam. Verify your identity again.');
  if (t.status !== 'issued') throw fail('This hall ticket has already been used or replaced. Verify your identity again.');
  if (new Date(t.expiresAt) < new Date()) { await db().update('hallTickets', t._id, { status: 'expired' }); throw fail(`This hall ticket expired (valid ${HALL_TICKET.validMinutes} minutes). Verify your identity again.`); }
  const photo = await db().findOne('profilePhotos', { userId: user._id });
  if (!photo || String(photo.updatedAt || 'saved') !== t.photoVersion) throw fail('Your profile photograph changed after verification. Verify your identity again.');
  return db().update('hallTickets', t._id, { status: 'used', usedAt: new Date().toISOString(), attemptId });
}

export default router;
