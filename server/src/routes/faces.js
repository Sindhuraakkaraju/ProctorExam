// Faculty face enrolment (consent, upload/webcam), administrator verification, and a
// recognition test for faculty on the Camera check page. Exam-time matching is in
// routes/attempts.js (POST /api/attempts/:id/faces). See services/faceRecognition.js.
import { Router } from 'express';
import { db } from '../db/index.js';
import { isStaff, requireRole } from '../middleware/auth.js';
import { isAllAccess } from '../services/access.js';
import { accountStatus } from '../services/users.js';
import {
  CONSENT_TEXT, CONSENT_VERSION, FACE_MATCH, cosine, decideFace, decryptThumbnail, encryptDescriptors, encryptThumbnail,
  invalidateTemplates, loadTemplates, parseDescriptor, rank, validateEnrolment,
} from '../services/faceRecognition.js';
import { HttpError, bad, forbidden, newId, notFound, str } from '../util.js';
import { closestOtherStudent } from '../services/studentFaces.js';
import { audit } from '../services/audit.js';

const router = Router();
// Students can never enrol, review or test recognition — faculty only.
router.use(requireRole('admin'));

const view = (e, { thumbnail = false } = {}) => e && ({
  _id: e._id, userId: e.userId, status: e.status, sampleCount: e.sampleCount, source: e.source, quality: e.quality,
  consentAt: e.consentAt, consentVersion: e.consentVersion, createdAt: e.createdAt, updatedAt: e.updatedAt,
  reviewedBy: e.reviewedBy || null, reviewedAt: e.reviewedAt || null, reviewNote: e.reviewNote || null, selfApproved: e.selfApproved === true,
  ...(thumbnail ? { thumbnail: decryptThumbnail(e.thumbnail) } : {}),
  // descriptors are never returned by any endpoint
});

// GET /api/faces/me — own enrolment (with own thumbnail) and the consent text.
router.get('/me', async (req, res) => {
  const e = await db().findOne('faceEnrollments', { userId: req.user._id });
  res.json({ enrollment: view(e, { thumbnail: true }), consentText: CONSENT_TEXT, consentVersion: CONSENT_VERSION, limits: { min: FACE_MATCH.enrolMin, max: FACE_MATCH.enrolMax } });
});

// PUT /api/faces/me — enrol or replace own face (requires consent). Always back to "pending".
router.put('/me', async (req, res) => {
  if (accountStatus(req.user) !== 'active') throw forbidden('Only active, approved faculty accounts can enrol a face.');
  let parsed;
  try { parsed = validateEnrolment(req.body); } catch (err) { throw new HttpError(err.status || 400, err.message); }
  // Someone else's face must not be enrolled under this account: reject photos that match
  // another approved faculty member.
  const others = (await loadTemplates()).filter((t) => t.userId !== req.user._id);
  for (const d of parsed.descs) {
    const { best } = rank(d, others);
    if (best && best.similarity >= FACE_MATCH.threshold) throw bad('These photos match a different enrolled faculty member. Use photos of yourself only.');
  }
  // A face registered to a STUDENT account can never be enrolled as faculty (a student must
  // not be able to authorize themselves through a faculty account).
  const student = await closestOtherStudent(parsed.descs, req.user._id);
  if (student.similarity >= FACE_MATCH.threshold) {
    await audit(req, 'face.faculty.student_face_blocked', { type: 'user', id: req.user._id, name: req.user.name }, { studentUserId: student.userId, similarity: Math.round(student.similarity * 1000) / 1000 });
    throw bad('These photos match a face registered to a student account. Use photos of yourself only, or contact management.');
  }
  const now = new Date().toISOString();
  const doc = {
    status: 'pending', descriptors: encryptDescriptors(parsed.descs), thumbnail: encryptThumbnail(parsed.thumb), sampleCount: parsed.descs.length,
    source: parsed.source, quality: parsed.quality, consentAt: now, consentVersion: CONSENT_VERSION, updatedAt: now,
    reviewedBy: null, reviewedById: null, reviewedAt: null, reviewNote: null, selfApproved: false,
  };
  const existing = await db().findOne('faceEnrollments', { userId: req.user._id });
  const saved = existing ? await db().update('faceEnrollments', existing._id, doc) : await db().insert('faceEnrollments', { _id: newId(), userId: req.user._id, createdAt: now, ...doc });
  invalidateTemplates();
  res.status(existing ? 200 : 201).json({ enrollment: view(saved, { thumbnail: true }), message: 'Saved. An administrator will compare the thumbnail with you and approve it before it is used.' });
});

// DELETE /api/faces/me — withdraw consent: deletes descriptors and thumbnail.
router.delete('/me', async (req, res) => {
  const e = await db().findOne('faceEnrollments', { userId: req.user._id });
  if (e) await db().remove('faceEnrollments', e._id);
  invalidateTemplates();
  res.json({ ok: true, deleted: Boolean(e) });
});

// ---------- administrator verification (all-department administrators only) ----------
const requireAllAccessAdmin = (req, _res, next) => (isAllAccess(req.user) ? next() : next(forbidden('Only administrators with access to all departments can verify face enrolments.')));

router.get('/', requireAllAccessAdmin, async (req, res) => {
  const rows = await db().find('faceEnrollments', {}, { sort: { updatedAt: -1 } });
  const out = [];
  for (const e of rows) {
    const u = await db().findOne('users', { _id: e.userId });
    out.push({ ...view(e, { thumbnail: true }), faculty: u ? { name: u.name, email: u.email, status: accountStatus(u), departmentId: u.departmentId || null } : null });
  }
  res.json({ enrollments: out, threshold: FACE_MATCH.threshold });
});

router.post('/:id/review', requireAllAccessAdmin, async (req, res) => {
  const e = await db().findOne('faceEnrollments', { _id: str(req.params.id, 64) });
  if (!e) throw notFound('Face enrolment');
  const action = str(req.body?.action, 20);
  if (!['approve', 'reject'].includes(action)) throw bad('Action must be approve or reject');
  const owner = await db().findOne('users', { _id: e.userId });
  if (!owner || !isStaff(owner) || accountStatus(owner) !== 'active') throw bad('Only enrolments of active faculty accounts can be reviewed.');
  let selfApproved = false;
  if (e.userId === req.user._id) {
    // Another administrator must verify; only the sole all-department administrator may
    // approve their own enrolment (recorded as self-approved).
    const admins = (await db().find('users', { role: { $in: ['admin', 'management'] } })).filter((u) => accountStatus(u) === 'active' && isAllAccess(u) && u._id !== req.user._id);
    if (admins.length) throw forbidden('Another administrator must verify your own face enrolment.');
    selfApproved = true;
  }
  const now = new Date().toISOString();
  const saved = await db().update('faceEnrollments', e._id, {
    status: action === 'approve' ? 'approved' : 'rejected', reviewedBy: req.user.name, reviewedById: req.user._id, reviewedAt: now,
    reviewNote: str(req.body?.note, 500) || null, selfApproved, updatedAt: now,
  });
  invalidateTemplates();
  res.json({ enrollment: view(saved) });
});

router.delete('/:id', requireAllAccessAdmin, async (req, res) => {
  const e = await db().findOne('faceEnrollments', { _id: str(req.params.id, 64) });
  if (!e) throw notFound('Face enrolment');
  await db().remove('faceEnrollments', e._id);
  invalidateTemplates();
  res.json({ ok: true });
});

// POST /api/faces/identify — faculty-only recognition test (Camera check page): shows who
// the faces in the faculty member's own camera are recognised as, with the decision details.
let lastIdentify = new Map();
router.post('/identify', async (req, res) => {
  const now = Date.now();
  if (now - (lastIdentify.get(req.user._id) || 0) < 400) throw new HttpError(429, 'Too many recognition requests');
  lastIdentify.set(req.user._id, now);
  if (lastIdentify.size > 1000) lastIdentify = new Map();
  const faces = Array.isArray(req.body?.faces) ? req.body.faces.slice(0, 6) : [];
  if (!faces.length) throw bad('No faces provided');
  const templates = await loadTemplates();
  const results = faces.map((f) => {
    const r = decideFace(f, templates);
    return { decision: r.decision, name: r.decision === 'faculty' || r.decision === 'spoof-suspected' ? r.name : null, similarity: r.similarity !== undefined ? Math.round(r.similarity * 1000) / 1000 : null, real: r.real, live: r.live };
  });
  res.json({ results, enrolled: templates.length, threshold: FACE_MATCH.threshold, margin: FACE_MATCH.margin });
});

export { cosine, parseDescriptor };
export default router;
