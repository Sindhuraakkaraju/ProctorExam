// Digital hall ticket with live face verification before an exam.
//
// Flow: the student presses Start exam → the browser captures 3–5 live webcam frames and
// sends their face descriptors (numbers only, no image) → the server compares them with the
// descriptor of the student's SAVED PROFILE PHOTO, which the server computes itself from the
// stored photo (services/photoFace.js) → only a clear match issues a hall ticket → the exam
// (and its timer) starts only when the student presses Start Examination on the ticket, which
// uses the ticket once.
//
// Thresholds (cosine similarity, FaceRes descriptors). A saved photo and a webcam frame are two
// different pictures, so the bar is lower than for webcam-vs-webcam enrolment (0.68). Measured
// on 18 labelled photos of 8 people (153 pairs, README §3): same person, different photos
// 0.58–0.95; different people at most 0.54. Hence: verified ≥ 0.57 on at least 2 frames
// (and none below 0.50, live-face check passed); mismatch when at least 2 frames are below
// 0.50; anything else is UNCERTAIN → retry. Nothing uncertain is ever approved.
// HALL_TICKET_MATCH_THRESHOLD / HALL_TICKET_MISMATCH_BELOW adjust them after testing with
// your own cameras and photos.
import crypto from 'node:crypto';
import { cosine, FACE_MATCH, parseDescriptor } from './faceRecognition.js';

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export const HALL_TICKET = {
  verifyThreshold: clamp(num(process.env.HALL_TICKET_MATCH_THRESHOLD, 0.57), 0.5, 0.9),
  mismatchBelow: 0.5,
  minReal: FACE_MATCH.minReal,
  minLive: FACE_MATCH.minLive,
  minFrames: 3,
  maxFrames: 5,
  validMinutes: clamp(num(process.env.HALL_TICKET_VALID_MINUTES, 30), 5, 240),
  required: String(process.env.HALL_TICKET_REQUIRED ?? 'true').toLowerCase() !== 'false',
  college: 'Geethanjali Institute of Science and Technology',
  title: 'ONLINE EXAMINATION HALL TICKET',
};
HALL_TICKET.mismatchBelow = clamp(num(process.env.HALL_TICKET_MISMATCH_BELOW, 0.5), 0.2, HALL_TICKET.verifyThreshold - 0.02);

export const HALL_TICKET_CONSENT_VERSION = '2026-12-v1';
export const HALL_TICKET_CONSENT_TEXT = 'I agree that my webcam is used now to capture my face and compare it with my saved profile photograph, to confirm my identity before this exam. The comparison uses face descriptors (numbers); the live picture is not uploaded or stored. Only the result (match / no match, similarity score and time) is recorded with my exam attempt for faculty review.';

const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

// faces: [{ descriptor, real, live, score }] from the live webcam; reference: Float64Array
// → { decision: verified | uncertain | mismatch | spoof_suspected | unreadable, similarity, frames[] }
export function decideLiveVsPhoto(faces, reference) {
  const frames = faces.map((f) => {
    const d = parseDescriptor(f?.descriptor);
    if (!d) return { ok: false };
    const real = num(f.real, 0), live = num(f.live, 0);
    return { ok: true, similarity: cosine(d, reference), real, live, liveOk: real >= HALL_TICKET.minReal && live >= HALL_TICKET.minLive };
  });
  const good = frames.filter((f) => f.ok);
  if (good.length < HALL_TICKET.minFrames) return { decision: 'unreadable', similarity: null, frames: frames.length };
  const sims = good.map((f) => f.similarity);
  const high = good.filter((f) => f.similarity >= HALL_TICKET.verifyThreshold);
  const low = good.filter((f) => f.similarity < HALL_TICKET.mismatchBelow);
  let decision;
  if (high.length >= 2 && low.length === 0) decision = high.filter((f) => f.liveOk).length >= 2 ? 'verified' : 'spoof_suspected';
  else if (low.length >= 2) decision = 'mismatch';
  else decision = 'uncertain';
  const best = good.reduce((a, f) => (f.similarity > a.similarity ? f : a));
  return { decision, similarity: r3(median(sims)), real: r3(best.real), live: r3(best.live), frames: good.length };
}

export const DECISION_MESSAGE = {
  verified: 'Identity verified: your live photo matches your saved profile photograph. Your hall ticket is ready.',
  mismatch: 'Verification failed: the face in the camera does not match the saved profile photograph of this account. The exam cannot be started. This check is recorded for faculty review.',
  uncertain: 'Your identity could not be confirmed (the match was not clear enough). Face the camera directly in good, even light, remove anything covering your face (cap, mask, sunglasses) and capture again.',
  spoof_suspected: 'The live-face check did not pass: the camera picture may look like a photo or a screen. Sit in front of the camera yourself and capture again.',
  unreadable: 'Your face could not be measured in the captured frames. Sit centred in front of the camera with good light and capture again.',
};

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O/1/I
export function newTicketNumber(deptCode, now = new Date()) {
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i += 1) code += ALPHABET[bytes[i] % ALPHABET.length];
  const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  return `GIST-${(deptCode || 'GEN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'GEN'}-${ym}-${code}`;
}
