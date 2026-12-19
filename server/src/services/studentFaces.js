// STUDENT face registration and identity verification (1:1).
//
// How it works
//  - A student registers their face ONCE, with explicit consent, from a LIVE webcam on their
//    profile page. Their browser runs the FaceRes model of @vladmandic/human (the same model
//    used for faculty recognition) on 3–5 live frames and sends only the 1024-number face
//    descriptors, the anti-spoofing / liveness scores and one small face thumbnail. There is
//    no photo-upload path for students.
//  - The enrolment is tied to the account (userId) AND the registration number; both are
//    UNIQUE in the database, so one person record can never hold two enrolments and two
//    accounts can never share a registration number's enrolment. Descriptors and thumbnail
//    are AES-256-GCM encrypted (DATA_ENCRYPTION_KEY) and never returned by any API.
//  - Before an exam and during it, the student's browser sends descriptors of the ONE face
//    it sees; the server compares them with that student's own template only (1:1) and
//    decides verified / uncertain / mismatch. Templates never reach a browser. Uncertain or
//    failed matches are recorded (identity_events + the attempt timeline) for faculty review;
//    nothing is ever authorized automatically for an unknown face.
//  - Re-enrolment needs a deletion request by the student that authorized staff approve
//    (audited); duplicates of another student's face are refused at enrolment.
//
// Thresholds: verified ≥ FACE_MATCH.threshold (0.68, the faculty-recognition threshold that
// accepted no wrong person in the README's labelled-photo test); mismatch < 0.45; in between
// is uncertain. These are risk signals for review, not proof.
import { db } from '../db/index.js';
import { decryptField, encryptField } from './fieldCrypto.js';
import { FACE_MATCH, cosine, parseDescriptor } from './faceRecognition.js';

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

export const STUDENT_FACE = {
  verifyThreshold: FACE_MATCH.threshold,
  mismatchBelow: Math.min(FACE_MATCH.threshold - 0.1, Math.max(0.2, num(process.env.STUDENT_FACE_MISMATCH_BELOW, 0.45))),
  minReal: FACE_MATCH.minReal,
  minLive: FACE_MATCH.minLive,
  enrolMin: 3,
  enrolMax: 5,
  enrolConsistency: 0.6, // live frames of one sitting must clearly be the same person
  duplicateThreshold: FACE_MATCH.threshold, // another student's template this similar → refused
  minQualityScore: 0.8, // face-detector confidence of each enrolment frame
  thumbnailMaxBytes: 80000,
  model: 'human-faceres-1024',
};
export const STUDENT_CONSENT_VERSION = '2026-11-v1';
export const STUDENT_PURPOSE = 'Your face template is used only to confirm that the person taking an exam under your account is you. Before an exam and at intervals during it, the face seen by your camera is compared with your template on the server. Uncertain or failed matches are recorded for faculty review; they are never decided automatically against you.';
export const STUDENT_CONSENT_TEXT = 'I agree that ProctorExam stores face descriptors (numbers computed on my device from live webcam frames) and one small face thumbnail of me, encrypted and linked to my account and registration number, to verify my identity before and during exams. No video or photos from exams are stored. I can request deletion of this data from my profile at any time.';

const fail = (message, status = 400, code) => Object.assign(new Error(message), { status, code });

// ---------- enrolment input ----------
export function validateStudentEnrolment(body) {
  if (body?.consent !== true || body?.consentVersion !== STUDENT_CONSENT_VERSION) throw fail('Consent is required: read the explanation and tick the consent box to register your face.');
  if (body?.source !== 'webcam') throw fail('Face registration accepts live webcam captures only.');
  const samples = Array.isArray(body?.samples) ? body.samples : [];
  if (samples.length < STUDENT_FACE.enrolMin || samples.length > STUDENT_FACE.enrolMax) throw fail(`Capture ${STUDENT_FACE.enrolMin}–${STUDENT_FACE.enrolMax} live frames of your face.`);
  const descs = samples.map((s) => parseDescriptor(s?.descriptor));
  if (descs.some((d) => !d)) throw fail('A frame could not be processed (invalid face descriptor). Capture again.');
  for (const s of samples) {
    if (num(s.score, 0) < STUDENT_FACE.minQualityScore) throw fail('A captured frame was not clear enough. Improve the lighting, face the camera and capture again.');
    if (num(s.real, 0) < STUDENT_FACE.minReal || num(s.live, 0) < STUDENT_FACE.minLive) throw fail('The capture did not pass the live-face check (it may look like a photo or a screen). Sit in front of the camera yourself, in good light, and capture again.');
  }
  for (let i = 0; i < descs.length; i += 1) for (let j = i + 1; j < descs.length; j += 1) {
    if (cosine(descs[i], descs[j]) < STUDENT_FACE.enrolConsistency) throw fail('The captured frames do not look like the same person. Make sure only you are in front of the camera and capture again.');
  }
  const thumb = typeof body.thumbnail === 'string' ? body.thumbnail : '';
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(thumb) || thumb.length > STUDENT_FACE.thumbnailMaxBytes * 1.4) throw fail('A face thumbnail (JPEG, at most 80 KB) is required.');
  const quality = samples.map((s) => ({ score: Math.round(num(s.score, 0) * 100) / 100, real: Math.round(num(s.real, 0) * 100) / 100, live: Math.round(num(s.live, 0) * 100) / 100, brightness: Math.round(num(s.brightness, 0)) }));
  return { descs, thumb, quality };
}

export const encryptStudentDescriptors = (descs) => encryptField(JSON.stringify(descs.map((d) => Array.from(d, (x) => Math.round(x * 1e5) / 1e5))));
export const encryptStudentThumbnail = (t) => encryptField(t);
export const decryptStudentThumbnail = (v) => { try { return decryptField(v); } catch { return null; } };

// ---------- templates ----------
// Decrypted templates are cached briefly per enrolment (keyed by id + updatedAt, so a change
// is never served stale). Verification of many students at once (70+ in one exam) then costs
// one indexed lookup per request and no repeated decryption.
const cache = new Map(); // enrolmentId -> { stamp, at, descs }
const CACHE_MS = 120000;
const CACHE_MAX = 5000;
export function templateOf(enrolment) {
  if (!enrolment?.descriptors) return null;
  const stamp = `${enrolment._id}:${enrolment.updatedAt}`;
  const hit = cache.get(enrolment._id);
  if (hit && hit.stamp === stamp && Date.now() - hit.at < CACHE_MS) return hit.descs;
  try {
    const descs = JSON.parse(decryptField(enrolment.descriptors)).map(parseDescriptor).filter(Boolean);
    if (!descs.length) return null;
    cache.set(enrolment._id, { stamp, at: Date.now(), descs });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return descs;
  } catch { return null; } // unreadable (different DATA_ENCRYPTION_KEY): treated as not enrolled
}
export const forgetTemplate = (id) => cache.delete(id);

export const enrolmentOf = (userId) => db().findOne('studentFaceEnrollments', { userId });

// Highest similarity of `descs` to any OTHER student's template (duplicate-person check).
export async function closestOtherStudent(descs, userId) {
  const rows = await db().find('studentFaceEnrollments', {});
  let best = { similarity: -1, userId: null };
  for (const r of rows) {
    if (r.userId === userId) continue;
    const t = templateOf(r);
    if (!t) continue;
    for (const d of descs) for (const x of t) {
      const s = cosine(d, x);
      if (s > best.similarity) best = { similarity: s, userId: r.userId };
    }
  }
  return best;
}

// ---------- 1:1 decision ----------
// face: { descriptor, real, live, score } → { decision, similarity, real, live }
export function decideIdentity(face, template) {
  const desc = parseDescriptor(face?.descriptor);
  if (!desc) return { decision: 'unreadable' };
  if (!template?.length) return { decision: 'not_enrolled' };
  const similarity = Math.max(...template.map((t) => cosine(desc, t)));
  const real = num(face.real, 0), live = num(face.live, 0);
  const r = (x) => Math.round(x * 1000) / 1000;
  if (similarity >= STUDENT_FACE.verifyThreshold) {
    if (real < STUDENT_FACE.minReal || live < STUDENT_FACE.minLive) return { decision: 'spoof_suspected', similarity: r(similarity), real: r(real), live: r(live) };
    return { decision: 'verified', similarity: r(similarity), real: r(real), live: r(live) };
  }
  if (similarity < STUDENT_FACE.mismatchBelow) return { decision: 'mismatch', similarity: r(similarity), real: r(real), live: r(live) };
  return { decision: 'uncertain', similarity: r(similarity), real: r(real), live: r(live) };
}

// Several frames (pre-exam check): verified only when at least 2 frames are verified and
// none is a mismatch; mismatch when at least 2 frames are mismatches; otherwise uncertain.
export function decideSamples(faces, template) {
  const results = faces.map((f) => decideIdentity(f, template));
  const n = (d) => results.filter((r) => r.decision === d).length;
  const best = results.reduce((a, r) => (Number.isFinite(r.similarity) && r.similarity > (a?.similarity ?? -2) ? r : a), null);
  let decision;
  if (!template?.length) decision = 'not_enrolled';
  else if (n('verified') >= 2 && n('mismatch') === 0) decision = 'verified';
  else if (n('mismatch') >= 2) decision = 'mismatch';
  else if (n('spoof_suspected') >= 2) decision = 'spoof_suspected';
  else decision = 'uncertain';
  return { decision, similarity: best?.similarity ?? null, real: best?.real ?? null, live: best?.live ?? null, samples: results.length, frames: results.map((r) => r.decision) };
}

export const IDENTITY_EVENT_TYPE = {
  verified: 'IDENTITY_VERIFIED',
  uncertain: 'IDENTITY_UNCERTAIN',
  spoof_suspected: 'IDENTITY_UNCERTAIN',
  mismatch: 'IDENTITY_MISMATCH',
  not_enrolled: 'IDENTITY_NOT_ENROLLED',
  not_checked: 'IDENTITY_NOT_CHECKED',
};

export const enrolmentView = (e, { thumbnail = false } = {}) => e && ({
  _id: e._id, userId: e.userId, registrationNumber: e.registrationNumber, status: e.status, sampleCount: e.sampleCount, source: e.source,
  quality: e.quality, model: e.model, consentAt: e.consentAt, consentVersion: e.consentVersion, enrollmentNumber: e.enrollmentNumber || 1,
  deletionRequestedAt: e.deletionRequestedAt || null, deletionReason: e.deletionReason || null, createdAt: e.createdAt, updatedAt: e.updatedAt,
  ...(thumbnail ? { thumbnail: decryptStudentThumbnail(e.thumbnail) } : {}),
  // descriptors are never returned
});
