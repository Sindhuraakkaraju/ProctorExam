// Recognition of AUTHORIZED FACULTY in a student's camera picture.
//
// How it works
//  - Faculty enrol voluntarily (explicit consent) with 2–5 photos (webcam or upload). The
//    browser turns each photo into a 1024-number face descriptor (FaceRes model of
//    @vladmandic/human) and sends only those numbers plus one small face thumbnail.
//  - Descriptors and thumbnail are stored ENCRYPTED (AES-256-GCM, DATA_ENCRYPTION_KEY) in
//    face_enrollments. An all-department administrator compares the thumbnail with the
//    faculty member and approves it; only approved enrolments of ACTIVE faculty are used.
//  - During an exam, when more than one face is visible, the student's browser sends the
//    descriptors of the faces it sees. Matching happens HERE, on the server — faculty
//    templates never reach a student's browser.
//  - A face counts as an authorized faculty member only if its best match is ≥ threshold,
//    clearly better than the next-best faculty (margin), and the anti-spoofing / liveness
//    models do not suspect a photo or screen. A frame is "authorized" only when every face
//    but one (the student) is such a faculty member. The attempt is treated as "faculty
//    present" only after 3 of the last 5 checks (within 60 s) were authorized frames.
//    Anything less is uncertain → normal monitoring (multiple faces is a violation).
//
// Thresholds were chosen on labelled photos of real people (README section 10): with
// 2 enrolment photos, threshold 0.68 and margin 0.05, no wrong or unknown person was
// accepted in 1,200 trials, and 77 % of single photos of the right person were recognised.
import { db } from '../db/index.js';
import { decryptField, encryptField } from './fieldCrypto.js';
import { accountStatus } from './users.js';

export const DESCRIPTOR_LENGTH = 1024;
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
export const FACE_MATCH = {
  threshold: Math.min(0.95, Math.max(0.6, num(process.env.FACULTY_MATCH_THRESHOLD, 0.68))),
  margin: 0.05, // best faculty match must beat the second-best by this much
  // anti-spoofing model: probability the face is real (not a photo/screen); FACULTY_MIN_REAL
  // may adjust it (0.2–0.9) after testing with your cameras
  minReal: Math.min(0.9, Math.max(0.2, num(process.env.FACULTY_MIN_REAL, 0.5))),
  minLive: 0.5, // liveness model
  votesRequired: 3, // authorized frames needed…
  votesWindow: 5, // …among the last N checks…
  windowSeconds: 60, // …within this many seconds (slow computers check only every few seconds)
  enrolMin: 2,
  enrolMax: 5,
  enrolConsistency: 0.5, // enrolment photos must look like the same person
  thumbnailMaxBytes: 80000,
};
export const CONSENT_VERSION = '2026-10-v1';
export const CONSENT_TEXT = 'I agree that ProctorExam stores face descriptors (numbers computed from my photos) and one small face thumbnail of me, encrypted, so that the system can recognise me as authorized faculty when I appear in a student\'s exam camera. I can withdraw this consent and delete the data at any time from this page.';

export function parseDescriptor(v) {
  if (!Array.isArray(v) || v.length !== DESCRIPTOR_LENGTH) return null;
  const out = new Float64Array(DESCRIPTOR_LENGTH);
  let norm = 0;
  for (let i = 0; i < DESCRIPTOR_LENGTH; i += 1) {
    const x = Number(v[i]);
    if (!Number.isFinite(x) || Math.abs(x) > 100) return null;
    out[i] = x;
    norm += x * x;
  }
  return norm > 1e-6 ? out : null;
}

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / Math.sqrt(na * nb);
}

// ---------- templates (approved enrolments of active faculty), cached briefly ----------
let cache = null;
export const invalidateTemplates = () => { cache = null; };
export async function loadTemplates() {
  if (cache && Date.now() - cache.at < 30000) return cache.list;
  const rows = await db().find('faceEnrollments', { status: 'approved' });
  const list = [];
  for (const r of rows) {
    const u = await db().findOne('users', { _id: r.userId });
    if (!u || !['admin', 'management'].includes(u.role) || accountStatus(u) !== 'active') continue; // disabled/rejected faculty are never matched
    try {
      const descriptors = JSON.parse(decryptField(r.descriptors)).map(parseDescriptor).filter(Boolean);
      if (descriptors.length) list.push({ userId: u._id, name: u.name, descriptors, demo: Boolean(u.demo) });
    } catch { /* unreadable (e.g. different DATA_ENCRYPTION_KEY): skipped, never matched */ }
  }
  cache = { at: Date.now(), list };
  return list;
}

// Best and second-best faculty for one descriptor (max similarity over each person's photos).
export function rank(desc, templates) {
  const scores = templates.map((t) => ({ userId: t.userId, name: t.name, similarity: Math.max(...t.descriptors.map((d) => cosine(desc, d))) }))
    .sort((a, b) => b.similarity - a.similarity);
  return { best: scores[0] || null, second: scores[1]?.similarity ?? -1 };
}

// Decision for one face seen in a camera frame.
export function decideFace(face, templates) {
  const desc = parseDescriptor(face?.descriptor);
  if (!desc) return { decision: 'unreadable' };
  if (!templates.length) return { decision: 'unknown' };
  const { best, second } = rank(desc, templates);
  const real = num(face.real, 0), live = num(face.live, 0);
  const matched = best.similarity >= FACE_MATCH.threshold && best.similarity - second >= FACE_MATCH.margin;
  if (!matched) return { decision: 'unknown', similarity: best.similarity };
  if (real < FACE_MATCH.minReal || live < FACE_MATCH.minLive) return { decision: 'spoof-suspected', userId: best.userId, name: best.name, similarity: best.similarity, real, live };
  return { decision: 'faculty', userId: best.userId, name: best.name, similarity: best.similarity, real, live };
}

// A frame is authorized when there is at least one verified faculty face and exactly one
// other face (the student). Everything else is not authorized.
export function decideFrame(faces, templates) {
  const results = faces.map((f) => decideFace(f, templates));
  const faculty = results.filter((r) => r.decision === 'faculty');
  const others = results.length - faculty.length;
  return { results, authorized: faculty.length >= 1 && others === 1, faculty };
}

// Per-attempt vote: the attempt is "faculty present" after votesRequired authorized frames
// among the last votesWindow checks within windowSeconds.
const votes = new Map(); // attemptId -> [{ at, authorized, faculty: [{userId,name,similarity}] }]
export function vote(attemptId, frame, now = Date.now()) {
  const list = (votes.get(attemptId) || []).filter((v) => now - v.at <= FACE_MATCH.windowSeconds * 1000);
  list.push({ at: now, authorized: frame.authorized, faculty: frame.faculty.map(({ userId, name, similarity }) => ({ userId, name, similarity })) });
  while (list.length > FACE_MATCH.votesWindow) list.shift();
  votes.set(attemptId, list);
  if (votes.size > 5000) votes.delete(votes.keys().next().value); // bounded memory
  const good = list.filter((v) => v.authorized);
  return { present: good.length >= FACE_MATCH.votesRequired, votes: good.length, needed: FACE_MATCH.votesRequired, faculty: good.at(-1)?.faculty || [] };
}
export const _resetVotes = () => votes.clear();

// ---------- enrolment ----------
export function validateEnrolment(body) {
  if (body?.consent !== true) throw Object.assign(new Error('Consent is required: tick the consent box to enrol your face.'), { status: 400 });
  const samples = Array.isArray(body?.samples) ? body.samples : [];
  if (samples.length < FACE_MATCH.enrolMin || samples.length > FACE_MATCH.enrolMax) throw Object.assign(new Error(`Provide ${FACE_MATCH.enrolMin}–${FACE_MATCH.enrolMax} photos of your face.`), { status: 400 });
  const descs = samples.map((s) => parseDescriptor(s?.descriptor));
  if (descs.some((d) => !d)) throw Object.assign(new Error('A photo could not be processed (invalid face descriptor). Take or choose the photos again.'), { status: 400 });
  for (let i = 0; i < descs.length; i += 1) for (let j = i + 1; j < descs.length; j += 1) {
    if (cosine(descs[i], descs[j]) < FACE_MATCH.enrolConsistency) throw Object.assign(new Error('The photos do not look like the same person. Use only photos of yourself, facing the camera.'), { status: 400 });
  }
  const thumb = typeof body.thumbnail === 'string' ? body.thumbnail : '';
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(thumb) || thumb.length > FACE_MATCH.thumbnailMaxBytes * 1.4) throw Object.assign(new Error('A face thumbnail (JPEG, at most 80 KB) is required for the administrator\'s check.'), { status: 400 });
  const source = ['webcam', 'upload', 'mixed'].includes(body.source) ? body.source : 'upload';
  const quality = samples.map((s) => ({ score: Math.round(num(s.score, 0) * 100) / 100, real: Math.round(num(s.real, 0) * 100) / 100, live: Math.round(num(s.live, 0) * 100) / 100, source: s.source === 'webcam' ? 'webcam' : 'upload' }));
  return { descs, thumb, source, quality };
}

export const encryptDescriptors = (descs) => encryptField(JSON.stringify(descs.map((d) => Array.from(d, (x) => Math.round(x * 1e5) / 1e5))));
export const encryptThumbnail = (t) => encryptField(t);
export const decryptThumbnail = (v) => { try { return decryptField(v); } catch { return null; } };
