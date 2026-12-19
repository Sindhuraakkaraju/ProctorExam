// Exam attempts: start/resume, answer persistence, coding run/submit, final submission,
// evaluation, proctoring event logging with escalation/automatic submission, faculty review.
// The server is the authority on time, scoring, violation counts and attempt status.
//
// Concurrency: every write to an attempt (answer save, violation, submission) runs in a
// transaction holding a row lock on that attempt (SELECT … FOR UPDATE), so simultaneous
// requests are applied one at a time, and finalisation happens exactly once.
//
// Submission reasons: manual | exit (student confirmed leaving) | timeout (deadline) |
// violation_threshold (qualifying violations reached the limit).
import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole, isStaff } from '../middleware/auth.js';
import { SUBMIT_GRACE_SECONDS, VIOLATION_TYPES, examSettings, isQualifying } from '../constants.js';
import { HttpError, bad, forbidden, newId, notFound, str } from '../util.js';
import { evaluate } from '../services/evaluation.js';
import { studentAnalytics } from '../services/analytics.js';
import { escalationView } from '../services/escalation.js';
import { profileComplete, resolveAcademic } from '../services/academic.js';
import { inScope, scopeClause, scopeOf } from '../services/access.js';
import { executionStatus, requireExecutor } from '../services/execution/index.js';
import { allTests, overallStatus, runTests, scoreFor, studentView, visibleTests } from '../services/execution/grader.js';
import { decideFrame, loadTemplates, vote } from '../services/faceRecognition.js';
import { examInStudentDepartment } from '../services/studentAccess.js';
import { IDENTITY_EVENT_TYPE, decideIdentity, enrolmentOf, templateOf } from '../services/studentFaces.js';
import { codeFeedback } from '../services/gemini.js';
import { HALL_TICKET } from '../services/hallTickets.js';
import { consumeHallTicket } from './hallTickets.js';
import { kick } from '../services/mailer.js';
import { audit } from '../services/audit.js';
import { notify } from '../services/notify.js';

const router = Router();
const MAX_CODE_BYTES = 64 * 1024;

const isExpired = (a, graceSeconds = 0) => Date.now() > new Date(a.expiresAt).getTime() + graceSeconds * 1000;

async function orderedQuestions(attempt) {
  const questions = await db().find('questions', { examId: attempt.examId });
  return attempt.questionIds.map((id) => questions.find((q) => q._id === id)).filter(Boolean);
}

// Evaluates and closes an attempt using the answers and code submissions stored on the server.
// Runs in a transaction with the attempt row locked, so a manual submit and the automatic
// deadline sweep can never evaluate the same attempt twice.
export const SUBMIT_REASONS = ['manual', 'exit', 'timeout', 'violation_threshold'];

export function finalizeAttempt(attempt, reason) {
  return db().transaction(async () => {
    await db().lock('attempts', attempt._id);
    return finalizeLocked(attempt, reason);
  });
}

// Must be called inside db().transaction() with the attempt row locked. Idempotent: an
// attempt that is already submitted is returned unchanged.
async function finalizeLocked(attempt, reason, extraPatch = {}) {
  const fresh = await db().findOne('attempts', { _id: attempt._id });
  if (!fresh || fresh.status !== 'in_progress') return fresh;
  const exam = await db().findOne('exams', { _id: fresh.examId });
  const ordered = await orderedQuestions(fresh);
  const codeSubmissions = await db().find('codeSubmissions', { attemptId: fresh._id });
  // Submissions after the deadline are recorded at the deadline.
  const submittedAt = new Date(Math.min(Date.now(), new Date(fresh.expiresAt).getTime())).toISOString();
  const result = evaluate(ordered, fresh.answers, { startedAt: fresh.startedAt, submittedAt, durationMinutes: fresh.duration, codeSubmissions });
  const violationCount = await db().count('violations', { attemptId: fresh._id, counted: { $ne: false } });
  const qualifyingViolationCount = await db().count('violations', { attemptId: fresh._id, qualifying: true });
  const updated = await db().update('attempts', fresh._id, {
    ...result,
    status: 'submitted',
    submittedAt,
    finalizedAt: new Date().toISOString(),
    submitReason: SUBMIT_REASONS.includes(reason) ? reason : 'manual',
    violationCount,
    qualifyingViolationCount,
    passed: result.percentage >= (exam?.passPercentage ?? 40),
    ...extraPatch,
  });

  const analytics = await studentAnalytics(fresh.studentId);
  await db().insert('performance', {
    _id: newId(), studentId: fresh.studentId, examId: fresh.examId, attemptId: fresh._id,
    topicPerformance: result.topicPerformance, score: result.score, percentage: result.percentage, accuracy: result.accuracy,
    strengths: result.topicPerformance.filter((t) => !t.isWeak).map((t) => t.topic),
    weaknesses: result.topicPerformance.filter((t) => t.isWeak).map((t) => t.topic),
    recommendations: analytics.recommendations, createdAt: new Date().toISOString(),
  });
  kick(); // the background job emails the PDF report (never delays the submission)
  const student = await db().findOne('users', { _id: fresh.studentId });
  await notify(student, { category: 'results', type: 'result', title: `Result available: ${fresh.examTitle}`, body: `You scored ${updated.score} / ${updated.totalMarks} (${updated.percentage} %).`, link: `/student/result/${fresh._id}` });
  return updated;
}

export async function sweepExpiredAttempts() {
  const open = await db().find('attempts', { status: 'in_progress' });
  for (const a of open) if (isExpired(a, SUBMIT_GRACE_SECONDS)) await finalizeAttempt(a, 'timeout');
}

async function loadAttempt(req) {
  let attempt = await db().findOne('attempts', { _id: req.params.id });
  if (!attempt) throw notFound('Attempt');
  if (!isStaff(req.user) && attempt.studentId !== req.user._id) throw forbidden();
  if (isStaff(req.user) && !inScope(await scopeOf(req), attempt)) throw notFound('Attempt');
  if (attempt.status === 'in_progress' && isExpired(attempt, SUBMIT_GRACE_SECONDS)) attempt = await finalizeAttempt(attempt, 'timeout');
  return attempt;
}

const finalizedError = (a) => new HttpError(409, a.submitReason === 'violation_threshold'
  ? 'This exam was submitted automatically because the proctoring violation limit was reached.'
  : 'This attempt has already been submitted and cannot be continued.', { code: 'ATTEMPT_FINALIZED', submitReason: a.submitReason || null, attemptId: a._id });

async function liveAttempt(req) {
  const attempt = await loadAttempt(req);
  if (attempt.status !== 'in_progress') throw finalizedError(attempt);
  return attempt;
}

// Runs fn(attempt) with the attempt row locked; rejects finalized or expired attempts.
// The student must own the attempt.
function withLiveAttempt(req, fn) {
  return db().transaction(async () => {
    await db().lock('attempts', req.params.id);
    const attempt = await db().findOne('attempts', { _id: req.params.id });
    if (!attempt) throw notFound('Attempt');
    if (attempt.studentId !== req.user._id) throw forbidden();
    if (attempt.status !== 'in_progress') throw finalizedError(attempt);
    if (isExpired(attempt, SUBMIT_GRACE_SECONDS)) {
      const done = await finalizeLocked(attempt, 'timeout');
      throw finalizedError(done);
    }
    return fn(attempt);
  });
}

// Student-safe question payload: no correct answers, explanations or hidden tests.
function publicQuestion(q) {
  if (q.type === 'coding') {
    return {
      _id: q._id, type: 'coding', title: q.title, questionText: q.questionText, inputFormat: q.inputFormat, outputFormat: q.outputFormat,
      constraints: q.constraints, examples: q.examples, hiddenTestCount: q.hiddenTests?.length || 0, languages: q.languages,
      starterCode: q.starterCode, timeLimitSec: q.timeLimitSec, memoryLimitMb: q.memoryLimitMb, marks: q.marks, topic: q.topic, difficulty: q.difficulty,
    };
  }
  return { _id: q._id, type: 'mcq', questionText: q.questionText, options: q.options, marks: q.marks, topic: q.topic, difficulty: q.difficulty };
}

function submissionSummary(subs) {
  const by = {};
  for (const s of subs) {
    const x = (by[s.questionId] ||= { count: 0, bestScore: 0, bestPassed: 0, total: 0, lastStatus: null, lastAt: null });
    if (s.status !== 'service_error') x.count += 1;
    if (s.score >= x.bestScore) { x.bestScore = s.score; x.bestPassed = s.passed; x.total = s.total; }
    if (!x.lastAt || s.submittedAt > x.lastAt) { x.lastAt = s.submittedAt; x.lastStatus = s.status; }
  }
  return by;
}

async function inProgressView(attempt) {
  const [exam, ordered, subs, violations] = await Promise.all([
    db().findOne('exams', { _id: attempt.examId }),
    orderedQuestions(attempt),
    db().find('codeSubmissions', { attemptId: attempt._id }),
    db().find('violations', { attemptId: attempt._id }, { sort: { timestamp: 1 } }),
  ]);
  const settings = examSettings(exam);
  const counted = violations.filter((v) => v.counted !== false);
  const qualifying = violations.filter((v) => v.qualifying);
  const threshold = thresholdOf(attempt, settings);
  return {
    _id: attempt._id, examId: attempt.examId, examTitle: attempt.examTitle, status: attempt.status,
    startedAt: attempt.startedAt, expiresAt: attempt.expiresAt, serverNow: new Date().toISOString(),
    duration: attempt.duration, requireMedia: exam?.requireMedia !== false,
    settings, execution: executionStatus(),
    answers: attempt.answers,
    questions: ordered.map(publicQuestion),
    codeSubmissions: submissionSummary(subs),
    violationCount: counted.length,
    qualifyingViolationCount: qualifying.length,
    autoSubmitAt: threshold,
    escalation: escalationView(qualifying.length, threshold, settings.violationPolicy),
    recentViolations: counted.slice(-20).map(({ type, timestamp, questionNumber, severity, qualifying: q }) => ({ type, timestamp, questionNumber, severity, qualifying: Boolean(q) })),
    resumeCount: attempt.resumeCount || 0,
    // Recognition of authorized faculty runs only when the exam allows it and at least one
    // approved enrolment exists (the browser then loads the face-descriptor model).
    facultyRecognition: { available: settings.vision.facultyRecognition !== false && (await db().count('faceEnrollments', { status: 'approved' })) > 0 },
    // Identity verification during the exam (1:1 with the student's own registration).
    identityVerification: { enabled: Boolean(settings.vision.enabled) && Boolean(await db().findOne('studentFaceEnrollments', { userId: attempt.studentId })), everySeconds: IDENTITY_RECHECK_SECONDS },
  };
}

// The automatic-submission threshold for an attempt: fixed when the attempt starts (so a
// later change to the exam does not affect students already writing it).
const thresholdOf = (attempt, settings) => (Number.isInteger(attempt.autoSubmitAt) ? attempt.autoSubmitAt : settings.violationPolicy.autoSubmitAt);

async function resultView(attempt, viewer) {
  const [violations, student, subs] = await Promise.all([
    db().find('violations', { attemptId: attempt._id }, { sort: { timestamp: 1 } }),
    db().findOne('users', { _id: attempt.studentId }),
    db().find('codeSubmissions', { attemptId: attempt._id }, { sort: { submittedAt: 1 } }),
  ]);
  const { answers, questionIds, calibration, ...rest } = attempt;
  const isAdmin = isStaff(viewer);
  return {
    ...rest,
    violations: isAdmin ? violations : violations.map(({ reviewNote, reviewedById, reviewedByName, ...v }) => v),
    qualifyingViolationCount: violations.filter((v) => v.qualifying).length,
    calibration: isAdmin ? calibration : undefined,
    student: student && { name: student.name, studentId: student.studentId },
    academicSnapshot: { department: attempt.departmentName || null, section: attempt.sectionName || null, batch: attempt.batchLabel || null },
    // Students never see hidden test inputs/outputs, even after the exam.
    codeSubmissions: subs.map((s) => (isAdmin ? s : { ...s, results: studentView(s.results) })),
    review: isAdmin ? attempt.review : attempt.review && { status: attempt.review.status },
  };
}

// Faculty: list attempts (results). Students: their own history.
router.get('/', async (req, res) => {
  await sweepExpiredAttempts();
  const filter = isStaff(req.user) ? { ...scopeClause(await scopeOf(req)) } : { studentId: req.user._id };
  if (req.query.examId) filter.examId = String(req.query.examId);
  if (isStaff(req.user) && req.query.studentId) filter.studentId = String(req.query.studentId);
  if (isStaff(req.user) && req.query.flagged === 'true') filter.flagged = true;
  const [attempts, users] = await Promise.all([
    db().find('attempts', filter, { sort: { startedAt: -1 } }),
    db().find('users', { role: 'student' }),
  ]);
  const byId = Object.fromEntries(users.map((u) => [u._id, u]));
  res.json(attempts.map(({ answers, questionIds, questionResults, calibration, ...a }) => ({
    ...a, studentName: byId[a.studentId]?.name || a.studentName, studentCode: byId[a.studentId]?.studentId || a.studentCode,
    hasCoding: (questionResults || []).some((r) => r.type === 'coding'),
  })));
});

// Start a new attempt, or resume the student's in-progress attempt.
// Camera/gaze calibration baseline sent by the browser (numbers only — never images).
function cleanCalibration(c) {
  if (!c || typeof c !== 'object') return undefined;
  const num = (v, lim) => (Number.isFinite(Number(v)) && Math.abs(Number(v)) <= lim ? Math.round(Number(v) * 1000) / 1000 : null);
  return {
    yaw: num(c.yaw, 3.2), pitch: num(c.pitch, 3.2), gazeX: num(c.gazeX, 2), gazeY: num(c.gazeY, 2),
    samples: Number.isInteger(c.samples) ? Math.min(c.samples, 10000) : null, quality: str(c.quality, 20) || null,
    gaze: c.gaze === true && c.skipped !== true, at: new Date().toISOString(),
    ...(c.skipped === true ? { skipped: true, failures: Number.isInteger(c.failures) ? Math.min(c.failures, 100) : null, reason: str(c.reason, 200) || null } : {}),
  };
}

// ---------- student identity (face registration) ----------
const IDENTITY_RECHECK_SECONDS = 60;
const IDENTITY_CHECK_VALID_MS = 15 * 60000; // a pre-exam check is valid for 15 minutes

// The latest pre-exam identity check of this student for this exam (within 15 minutes).
async function recentIdentityCheck(userId, examId) {
  const since = new Date(Date.now() - IDENTITY_CHECK_VALID_MS).toISOString();
  return (await db().find('identityEvents', { userId, examId, phase: 'pre-exam', createdAt: { $gte: since } }, { sort: { createdAt: -1 }, limit: 1 }))[0] || null;
}

// Exams with camera checks: a student with a face registration must run the pre-exam identity
// check first (its result — verified, uncertain or mismatch — is recorded on the attempt for
// review; a failed match never blocks the student on its own, it is never authorized either).
async function identityAtStart(req, exam) {
  const settings = examSettings(exam);
  const enrolment = await enrolmentOf(req.user._id);
  if (!settings.vision.enabled) return null;
  if (!enrolment || !templateOf(enrolment)) return { decision: 'not_enrolled' };
  if (req.body?.media?.camera !== true && !exam.requireMedia) return { decision: 'not_checked' };
  const check = await recentIdentityCheck(req.user._id, exam._id);
  if (!check || check.decision === 'not_enrolled') throw new HttpError(409, 'Verify your identity with the camera before starting this exam.', { code: 'IDENTITY_CHECK_REQUIRED' });
  return check;
}

async function recordIdentity(attempt, check, phase, now = new Date().toISOString()) {
  if (!check) return;
  if (['not_enrolled', 'not_checked'].includes(check.decision)) {
    // No registration / no camera: noted on the attempt and in identity_events (no timeline
    // entry, so attempts of students without a registration look exactly as before).
    await db().update('attempts', attempt._id, { identityStatus: check.decision });
    await db().insert('identityEvents', {
      _id: newId(), userId: attempt.studentId, registrationNumber: attempt.studentCode || null, examId: attempt.examId, attemptId: attempt._id,
      phase, decision: check.decision, similarity: null, realScore: null, liveScore: null, samples: 0, createdAt: now,
    });
    return;
  }
  const type = IDENTITY_EVENT_TYPE[check.decision] || 'IDENTITY_UNCERTAIN';
  const describe = {
    verified: 'Face matches the registered student',
    uncertain: 'Face could not be confirmed as the registered student',
    spoof_suspected: 'Live-face check did not pass (possible photo or screen)',
    mismatch: 'Face does NOT match the registered student',
  }[check.decision] || 'Identity check';
  await db().insert('violations', {
    _id: newId(), studentId: attempt.studentId, examId: attempt.examId, attemptId: attempt._id, type,
    timestamp: now, receivedAt: now, lastSeenAt: now, questionNumber: null, severity: VIOLATION_TYPES[type]?.severity || 'info', source: 'vision',
    description: `${phase === 'pre-exam' ? 'Pre-exam identity check' : 'Identity check during the exam'}: ${describe}${Number.isFinite(check.similarity) ? ` (similarity ${check.similarity})` : ''}`,
    counted: false, qualifying: false, repeatCount: 0,
    meta: { decision: check.decision, phase, similarity: check.similarity ?? null, real: check.realScore ?? check.real ?? null, live: check.liveScore ?? check.live ?? null, model: 'faceres' },
  });
  if (['mismatch', 'uncertain', 'spoof_suspected'].includes(check.decision)) {
    await db().update('attempts', attempt._id, { flagged: true, identityReview: 'pending', identityStatus: check.decision });
  } else if (check.decision === 'verified' && !attempt.identityStatus) {
    await db().update('attempts', attempt._id, { identityStatus: 'verified' });
  }
}

router.post('/', requireRole('student'), async (req, res) => {
  if (!profileComplete(req.user)) throw new HttpError(409, 'Complete your academic profile (department, section and batch) before starting an exam.', { code: 'PROFILE_INCOMPLETE' });
  const examId = str(req.body?.examId, 100);
  const exam = await db().findOne('exams', { _id: examId });
  if (!exam || exam.status !== 'published') throw notFound('Exam');
  // Department rule: only exams of the student's own department (or exams not linked to a
  // department). An attempt already in progress may still be resumed and submitted.
  if (!examInStudentDepartment(exam, req.user) && !(await db().findOne('attempts', { studentId: req.user._id, examId, status: 'in_progress' }))) {
    throw new HttpError(403, 'This examination belongs to another department.', { code: 'EXAM_NOT_IN_DEPARTMENT' });
  }
  if (exam.scheduledAt && new Date(exam.scheduledAt) > new Date()) throw bad(`This exam opens at ${new Date(exam.scheduledAt).toLocaleString()}`);
  const identity = await identityAtStart(req, exam);

  const mine = await db().find('attempts', { studentId: req.user._id, examId });
  for (const a of mine) if (a.status === 'in_progress' && isExpired(a, SUBMIT_GRACE_SECONDS)) await finalizeAttempt(a, 'timeout');
  const open = (await db().find('attempts', { studentId: req.user._id, examId, status: 'in_progress' }))[0];
  if (open) {
    // Resume after a reload / browser restart: allowed until the deadline (server-checked
    // above). Recorded on the timeline (informational, not a violation).
    const resumed = await db().transaction(async () => {
      await db().lock('attempts', open._id);
      const cur = await db().findOne('attempts', { _id: open._id });
      if (cur.status !== 'in_progress') throw finalizedError(cur);
      const now = new Date().toISOString();
      await db().insert('violations', {
        _id: newId(), studentId: cur.studentId, examId: cur.examId, attemptId: cur._id, type: 'SESSION_RESUMED', timestamp: now, receivedAt: now,
        severity: 'info', source: 'browser', description: `Exam resumed (resume #${(cur.resumeCount || 0) + 1})`, counted: false, qualifying: false, repeatCount: 0,
      });
      return db().update('attempts', cur._id, { resumeCount: (cur.resumeCount || 0) + 1, lastSeenAt: now, ...(req.body?.calibration ? { calibration: cleanCalibration(req.body.calibration) } : {}) });
    });
    if (identity && !['not_enrolled', 'not_checked'].includes(identity.decision)) await recordIdentity(resumed, identity, 'pre-exam'); // a fresh check on every resume
    return res.json(await inProgressView(resumed));
  }
  if (mine.length >= exam.maxAttempts) throw new HttpError(409, 'You have used all attempts for this exam');

  const questions = await db().find('questions', { examId }, { sort: { order: 1 } });
  if (!questions.length) throw bad('This exam has no questions yet');
  const media = req.body?.media || {};
  const now = new Date();
  // Snapshot of the student's class at the start of the attempt: results stay with this
  // class even if the student later moves to another department/section/batch.
  const academic = await resolveAcademic(req.user, { requireActive: false });
  const attempt = {
    _id: newId(), studentId: req.user._id, examId, examTitle: exam.title, subject: exam.subject,
    attemptNumber: mine.length + 1, duration: exam.duration, questionIds: questions.map((q) => q._id), answers: {},
    startedAt: now.toISOString(), expiresAt: new Date(now.getTime() + exam.duration * 60000).toISOString(),
    status: 'in_progress', violationCount: 0, escalationLevel: 0, escalationHistory: [], flagged: false,
    mediaAtStart: { camera: Boolean(media.camera), microphone: Boolean(media.microphone) },
    visionAtStart: str(media.vision, 30) || 'unknown',
    studentName: req.user.name, studentCode: req.user.studentId || null,
    departmentId: academic.departmentId, sectionId: academic.sectionId, batchId: academic.batchId,
    departmentName: academic.departmentName, sectionName: academic.sectionName, batchLabel: academic.batchLabel,
    qualifyingViolationCount: 0, autoSubmitAt: examSettings(exam).violationPolicy.autoSubmitAt,
    calibration: cleanCalibration(req.body?.calibration), lastSeenAt: now.toISOString(), resumeCount: 0,
  };
  // Hall ticket: a NEW attempt starts only with a valid, unused ticket issued after a live
  // face match with the saved profile photo (used once, here). The timer starts now.
  await db().transaction(async () => {
    if (HALL_TICKET.required) {
      const ticket = await consumeHallTicket(req.user, examId, str(req.body?.hallTicketId, 64), attempt._id);
      Object.assign(attempt, { hallTicketId: ticket._id, hallTicketNumber: ticket.ticketNumber });
    }
    await db().insert('attempts', attempt);
  });
  if (identity?.attemptId === null && identity._id) await db().update('identityEvents', identity._id, { attemptId: attempt._id });
  await recordIdentity(attempt, identity, 'pre-exam');
  res.status(201).json(await inProgressView(await db().findOne('attempts', { _id: attempt._id })));
});

router.get('/:id', async (req, res) => {
  const attempt = await loadAttempt(req);
  if (attempt.status === 'in_progress' && !isStaff(req.user)) return res.json(await inProgressView(attempt));
  res.json(await resultView(attempt, req.user));
});

// Persist one answer. MCQ: { selected, markedForReview }. Coding draft: { code, language, markedForReview }.
router.put('/:id/answers/:questionId', requireRole('student'), async (req, res) => {
  res.json(await withLiveAttempt(req, (attempt) => saveAnswerLocked(req, attempt)));
});

async function saveAnswerLocked(req, attempt) {
  const qid = req.params.questionId;
  if (!attempt.questionIds.includes(qid)) throw bad('Question is not part of this exam');
  const q = await db().findOne('questions', { _id: qid });
  const body = req.body || {};
  let entry;
  if (q?.type === 'coding') {
    const code = typeof body.code === 'string' ? body.code : '';
    if (Buffer.byteLength(code) > MAX_CODE_BYTES) throw bad('Code is too long (maximum 64 KB)');
    const language = q.languages.includes(body.language) ? body.language : q.languages[0];
    entry = { code, language, markedForReview: Boolean(body.markedForReview) };
  } else {
    const { selected } = body;
    if (selected !== null && selected !== undefined && !(Number.isInteger(selected) && selected >= 0 && selected < (q?.options?.length || 4))) throw bad('Invalid option');
    entry = { selected: selected ?? null, markedForReview: Boolean(body.markedForReview) };
  }
  const savedAt = new Date().toISOString();
  const answers = { ...attempt.answers, [qid]: { ...entry, savedAt } };
  await db().update('attempts', attempt._id, { answers, lastSeenAt: savedAt });
  return { ok: true, savedAt };
}

// Lightweight "still here" ping (every ~20 s): updates lastSeenAt and tells the browser the
// authoritative status/deadline, e.g. if the attempt was finalized from elsewhere.
router.post('/:id/heartbeat', requireRole('student'), async (req, res) => {
  const attempt = await loadAttempt(req);
  if (attempt.status === 'in_progress') await db().update('attempts', attempt._id, { lastSeenAt: new Date().toISOString() });
  res.json({ status: attempt.status, submitReason: attempt.submitReason || null, expiresAt: attempt.expiresAt, serverNow: new Date().toISOString() });
});

// ---------- Coding: run (visible examples or custom input) and submit (all tests) ----------
const runBuckets = new Map(); // simple per-attempt rate limit: 20 runs/minute
function rateLimitRun(attemptId) {
  const now = Date.now();
  const b = (runBuckets.get(attemptId) || []).filter((t) => now - t < 60000);
  if (b.length >= 20) throw new HttpError(429, 'Too many runs in a minute. Please wait a moment before running again.');
  b.push(now);
  runBuckets.set(attemptId, b);
}

async function codingContext(req) {
  const attempt = await liveAttempt(req);
  if (isExpired(attempt)) throw new HttpError(409, 'Time is up for this attempt');
  const qid = req.params.questionId;
  if (!attempt.questionIds.includes(qid)) throw bad('Question is not part of this exam');
  const q = await db().findOne('questions', { _id: qid });
  if (!q || q.type !== 'coding') throw bad('This is not a coding question');
  const language = str(req.body?.language, 20);
  if (!q.languages.includes(language)) throw bad(`Language must be one of: ${q.languages.join(', ')}`);
  const code = typeof req.body?.code === 'string' ? req.body.code : '';
  if (!code.trim()) throw bad('Write some code before running it');
  if (Buffer.byteLength(code) > MAX_CODE_BYTES) throw bad('Code is too long (maximum 64 KB)');
  return { attempt, q, language, code };
}

async function saveDraft(attempt, q, language, code) {
  await db().transaction(async () => {
    await db().lock('attempts', attempt._id);
    const cur = await db().findOne('attempts', { _id: attempt._id });
    if (cur.status !== 'in_progress') throw finalizedError(cur);
    const prev = cur.answers?.[q._id] || {};
    await db().update('attempts', cur._id, { answers: { ...cur.answers, [q._id]: { ...prev, code, language, savedAt: new Date().toISOString() } }, lastSeenAt: new Date().toISOString() });
  });
}

router.post('/:id/code/:questionId/run', requireRole('student'), async (req, res) => {
  const { attempt, q, language, code } = await codingContext(req);
  await saveDraft(attempt, q, language, code); // never lose code, even if execution is unavailable
  const executor = requireExecutor();
  rateLimitRun(attempt._id);
  const custom = typeof req.body?.customInput === 'string';
  const tests = custom ? [{ name: 'Custom input', hidden: false, input: req.body.customInput.slice(0, 20000) }] : visibleTests(q);
  const results = await runTests(executor, { language, code, question: q, tests });
  res.json({ kind: 'run', status: custom ? results[0]?.status : overallStatus(results), results: studentView(results), counted: false });
});

router.post('/:id/code/:questionId/submit', requireRole('student'), async (req, res) => {
  const { attempt, q, language, code } = await codingContext(req);
  const exam = await db().findOne('exams', { _id: attempt.examId });
  const { codeSubmissionLimit } = examSettings(exam);
  const prior = (await db().find('codeSubmissions', { attemptId: attempt._id, questionId: q._id })).filter((s) => s.status !== 'service_error');
  await saveDraft(attempt, q, language, code);
  if (prior.length >= codeSubmissionLimit) throw new HttpError(409, `Submission limit reached (${codeSubmissionLimit} per question). Your best submission counts.`);
  const executor = requireExecutor();
  const results = await runTests(executor, { language, code, question: q, tests: allTests(q) });
  const status = overallStatus(results);
  const { passed, total, score } = scoreFor(results, q.marks);
  const submission = {
    _id: newId(), attemptId: attempt._id, studentId: attempt.studentId, examId: attempt.examId, questionId: q._id,
    language, code, submittedAt: new Date().toISOString(), status, passed, total,
    // A failure of the execution service itself is stored for audit but never scored or counted.
    score: status === 'service_error' ? 0 : score, marks: q.marks,
    provider: executor.provider, results,
  };
  await db().insert('codeSubmissions', submission);
  const remaining = codeSubmissionLimit - prior.length - (status === 'service_error' ? 0 : 1);
  res.status(201).json({
    kind: 'submit', submissionId: submission._id, status, passed, total, score: submission.score, marks: q.marks,
    counted: status !== 'service_error', remainingSubmissions: remaining, results: studentView(results),
  });
});

// Optional AI hints on code. Only when the exam explicitly enables aiCodeFeedback.
router.post('/:id/code/:questionId/feedback', requireRole('student'), async (req, res) => {
  const attempt = await liveAttempt(req);
  const exam = await db().findOne('exams', { _id: attempt.examId });
  if (!examSettings(exam).aiCodeFeedback) throw new HttpError(403, 'AI code feedback is disabled for this exam.', { code: 'AI_RESTRICTED' });
  const q = await db().findOne('questions', { _id: req.params.questionId });
  if (!q || q.type !== 'coding' || !attempt.questionIds.includes(q._id)) throw bad('This is not a coding question in this exam');
  const code = typeof req.body?.code === 'string' ? req.body.code.slice(0, MAX_CODE_BYTES) : '';
  if (!code.trim()) throw bad('Write some code first');
  const errorOutput = str(req.body?.errorOutput, 4000);
  res.json(await codeFeedback({ question: q, language: str(req.body?.language, 20), code, errorOutput }));
});

// Final submission. Idempotent: repeating the request (double click, network retry, a
// second tab) returns the same result with alreadySubmitted=true and never re-evaluates.
// reason: 'manual' (Submit button) | 'exit' (student confirmed leaving the exam) |
// 'timeout' (only honoured once the deadline has really passed).
router.post('/:id/submit', requireRole('student'), async (req, res) => {
  const owned = await loadAttempt(req); // ownership + expiry sweep
  const out = await db().transaction(async () => {
    await db().lock('attempts', owned._id);
    const attempt = await db().findOne('attempts', { _id: owned._id });
    if (attempt.status !== 'in_progress') return { attempt, alreadySubmitted: true };
    // Merge answers sent with the submit (covers saves that failed due to network issues).
    const incoming = req.body?.answers;
    if (incoming && typeof incoming === 'object') {
      const questions = await orderedQuestions(attempt);
      const answers = { ...attempt.answers };
      for (const q of questions) {
        const a = incoming[q._id];
        if (!a || typeof a !== 'object') continue;
        if (q.type === 'coding') {
          if (typeof a.code === 'string' && Buffer.byteLength(a.code) <= MAX_CODE_BYTES) answers[q._id] = { ...answers[q._id], code: a.code, language: q.languages.includes(a.language) ? a.language : q.languages[0] };
        } else {
          const sel = Number.isInteger(a.selected) && a.selected >= 0 && a.selected < q.options.length ? a.selected : null;
          answers[q._id] = { selected: sel, markedForReview: Boolean(a.markedForReview), savedAt: new Date().toISOString() };
        }
      }
      await db().update('attempts', attempt._id, { answers });
    }
    const asked = req.body?.reason;
    const reason = asked === 'exit' ? 'exit' : asked === 'timeout' && isExpired(attempt) ? 'timeout' : 'manual';
    return { attempt: await finalizeLocked(attempt, reason), alreadySubmitted: false };
  });
  res.json({ ...(await resultView(out.attempt, req.user)), alreadySubmitted: out.alreadySubmitted });
});

// ---------- Proctoring events (SRS FR-11) with de-duplication and escalation ----------
router.post('/:id/violations', requireRole('student'), async (req, res) => {
  const type = str(req.body?.type, 40);
  const def = VIOLATION_TYPES[type];
  if (!def) throw bad(`Unknown violation type. Allowed: ${Object.keys(VIOLATION_TYPES).join(', ')}`);
  const qn = Number(req.body?.questionNumber);
  const clientTime = new Date(req.body?.occurredAt);
  const m = req.body?.meta && typeof req.body.meta === 'object' ? req.body.meta : null;
  const fin = (v, d, lim = 1e6) => (Number.isFinite(Number(v)) && Math.abs(Number(v)) <= lim ? Math.round(Number(v) * 10 ** d) / 10 ** d : undefined);
  const meta = m ? Object.fromEntries(Object.entries({
    confidence: fin(m.confidence, 2, 1), durationSec: fin(m.durationSec, 1, 86400), label: str(m.label, 80) || undefined, model: str(m.model, 60) || undefined,
    gazeX: fin(m.gazeX, 3, 5), gazeY: fin(m.gazeY, 3, 5), yawDeg: fin(m.yawDeg, 1, 360), pitchDeg: fin(m.pitchDeg, 1, 360),
    glances: Number.isInteger(m.glances) ? Math.min(m.glances, 1000) : undefined, windowSec: fin(m.windowSec, 0, 3600),
    offlineSec: fin(m.offlineSec, 1, 86400), reason: str(m.reason, 120) || undefined,
  }).filter(([, v]) => v !== undefined)) : undefined;

  const out = await withLiveAttempt(req, async (attempt) => {
    const exam = await db().findOne('exams', { _id: attempt.examId });
    const settings = examSettings(exam);
    const policy = settings.violationPolicy;
    const threshold = thresholdOf(attempt, settings);
    const serverTime = new Date();
    // Use the client event time if plausible (within 2 minutes), otherwise server time.
    const timestamp = !Number.isNaN(clientTime.getTime()) && Math.abs(serverTime - clientTime) < 120000 ? clientTime : serverTime;
    let qualifying = isQualifying(type); // decided by the server, never by the browser
    // A second face that the SERVER has verified as authorized faculty (recent
    // FACULTY_PRESENT for this attempt) is recorded for the timeline but not counted.
    let facultyNote = null;
    if (type === 'MULTIPLE_FACES') {
      const fp = (await db().find('violations', { attemptId: attempt._id, type: 'FACULTY_PRESENT' }, { sort: { timestamp: -1 }, limit: 1 }))[0];
      const seen = fp ? new Date(fp.lastSeenAt || fp.timestamp).getTime() : 0;
      if (fp && serverTime.getTime() - seen <= FACULTY_GRACE_MS) { qualifying = false; facultyNote = fp.meta?.label || 'authorized faculty'; }
    }
    const counts = async () => ({
      violationCount: await db().count('violations', { attemptId: attempt._id, counted: { $ne: false } }),
      qualifyingCount: await db().count('violations', { attemptId: attempt._id, qualifying: true }),
    });

    // De-duplicate: the same event type within dedupeSeconds of the last one is the same
    // continuing event — merged (repeatCount), never counted again.
    const last = (await db().find('violations', { attemptId: attempt._id, type }, { sort: { timestamp: -1 }, limit: 1 }))[0];
    const lastSeen = last ? new Date(last.lastSeenAt || last.timestamp).getTime() : 0;
    if (last && policy.dedupeSeconds > 0 && timestamp.getTime() - lastSeen < policy.dedupeSeconds * 1000) {
      await db().update('violations', last._id, { repeatCount: (last.repeatCount || 0) + 1, lastSeenAt: timestamp.toISOString() });
      const c = await counts();
      return { status: 200, body: { counted: false, merged: true, qualifying, violation: { ...last, repeatCount: (last.repeatCount || 0) + 1 }, ...c, escalation: escalationView(c.qualifyingCount, threshold, policy) } };
    }

    const violation = {
      _id: newId(), studentId: attempt.studentId, examId: attempt.examId, attemptId: attempt._id, type,
      timestamp: timestamp.toISOString(), receivedAt: serverTime.toISOString(),
      questionNumber: Number.isInteger(qn) && qn > 0 ? qn : null,
      severity: def.severity, source: def.source || 'browser',
      description: facultyNote ? `${str(req.body?.description, 200) || def.label} — authorized faculty present (${facultyNote}); not counted` : (str(req.body?.description, 300) || def.label),
      // Informational entries (resume, connection, cancelled navigation, tracking quality) are
      // timeline-only: never counted as proctoring events or violations.
      counted: def.severity !== 'info' && !facultyNote, qualifying, repeatCount: 0,
      ...(meta && Object.keys(meta).length ? { meta: facultyNote ? { ...meta, reason: 'authorized faculty present' } : meta } : facultyNote ? { meta: { reason: 'authorized faculty present' } } : {}),
    };
    await db().insert('violations', violation);
    const c = await counts();
    const escalation = escalationView(c.qualifyingCount, threshold, policy);
    const patch = { violationCount: c.violationCount, qualifyingViolationCount: c.qualifyingCount };
    const changed = qualifying && escalation.level > (attempt.escalationLevel || 0);
    if (changed) {
      patch.escalationLevel = escalation.level;
      patch.escalationHistory = [...(attempt.escalationHistory || []), { level: escalation.level, key: escalation.key, count: c.qualifyingCount, at: serverTime.toISOString(), violationId: violation._id, type }];
    }
    if (qualifying && escalation.flagged && !attempt.flagged) {
      Object.assign(patch, {
        flagged: true, flaggedAt: serverTime.toISOString(),
        flagReason: threshold > 0 ? `${c.qualifyingCount} qualifying proctoring violations — submitted automatically (limit ${threshold})` : `${c.qualifyingCount} proctoring events (flag threshold ${policy.flagAt})`,
        review: attempt.review || { status: 'pending', history: [] },
      });
    }
    await db().update('attempts', attempt._id, patch);
    if (qualifying && threshold > 0 && c.qualifyingCount >= threshold) {
      // Threshold reached: evaluate the saved answers and submit, in this same transaction.
      const done = await finalizeLocked(attempt, 'violation_threshold');
      return { status: 201, body: { counted: true, qualifying, violation, ...c, escalation: { ...escalation, changed: true }, autoSubmitted: true, attemptId: done._id, submitReason: 'violation_threshold', score: done.score, totalMarks: done.totalMarks, percentage: done.percentage } };
    }
    return { status: 201, body: { counted: true, qualifying, violation, ...c, escalation: { ...escalation, changed } } };
  });
  res.status(out.status).json(out.body);
});

// ---------- Authorized faculty recognition (server-side matching) ----------
// POST /api/attempts/:id/faces { faces: [{ descriptor: number[1024], real, live, score }] }
// Sent by the student's browser only while more than one face is visible. The server
// matches against approved faculty templates (which never leave the server), votes over
// recent checks, and records FACULTY_PRESENT (informational, never counted) with a
// timestamp. Responses reveal only the faculty name when verified — no scores for unknown
// faces, so the endpoint cannot be used to probe templates.
const FACULTY_GRACE_MS = 30000;
const FACE_RECHECK_MS = 60000;
const lastFaceCheck = new Map();
router.post('/:id/faces', requireRole('student'), async (req, res) => {
  const now = Date.now();
  const key = str(req.params.id, 64);
  if (now - (lastFaceCheck.get(key) || 0) < 500) throw new HttpError(429, 'Too many face checks');
  lastFaceCheck.set(key, now);
  if (lastFaceCheck.size > 5000) lastFaceCheck.delete(lastFaceCheck.keys().next().value);
  const faces = Array.isArray(req.body?.faces) ? req.body.faces.slice(0, 6) : [];
  if (faces.length < 2) throw bad('Face checks are only made when more than one face is visible');
  const out = await withLiveAttempt(req, async (attempt) => {
    const exam = await db().findOne('exams', { _id: attempt.examId });
    if (examSettings(exam).vision.facultyRecognition === false) return { authorized: false, enabled: false };
    // Demo faculty accounts never authorize a real student's exam.
    const templates = (await loadTemplates()).filter((t) => !t.demo || req.user.demo);
    const frame = decideFrame(faces, templates);
    const v = vote(attempt._id, frame, now);
    if (v.present) {
      const names = [...new Set(v.faculty.map((f) => f.name))];
      const label = names.join(', ');
      const sim = Math.max(...v.faculty.map((f) => f.similarity));
      const nowIso = new Date(now).toISOString();
      const last = (await db().find('violations', { attemptId: attempt._id, type: 'FACULTY_PRESENT' }, { sort: { timestamp: -1 }, limit: 1 }))[0];
      const lastSeen = last ? new Date(last.lastSeenAt || last.timestamp).getTime() : 0;
      if (last && now - lastSeen < 60000 && last.meta?.label === label) {
        await db().update('violations', last._id, { repeatCount: (last.repeatCount || 0) + 1, lastSeenAt: nowIso, meta: { ...last.meta, confidence: Math.max(last.meta?.confidence || 0, Math.round(sim * 100) / 100), durationSec: Math.round((now - new Date(last.timestamp).getTime()) / 100) / 10 } });
      } else {
        // Multiple-faces events recorded while this verification was still running (the
        // votes span up to a minute) were caused by the now-verified faculty member: they
        // are re-classified as not counted, and the counts recomputed. (An attempt already
        // submitted automatically is never reopened.)
        const since = new Date(now - FACE_RECHECK_MS).toISOString();
        const earlier = await db().find('violations', { attemptId: attempt._id, type: 'MULTIPLE_FACES', qualifying: true, timestamp: { $gte: since } });
        for (const v of earlier) await db().update('violations', v._id, { qualifying: false, counted: false, description: `${v.description} — authorized faculty verified (${label}); not counted`, meta: { ...(v.meta || {}), reason: 'authorized faculty present' } });
        if (earlier.length) {
          await db().update('attempts', attempt._id, {
            violationCount: await db().count('violations', { attemptId: attempt._id, counted: { $ne: false } }),
            qualifyingViolationCount: await db().count('violations', { attemptId: attempt._id, qualifying: true }),
          });
        }
        await db().insert('violations', {
          _id: newId(), studentId: attempt.studentId, examId: attempt.examId, attemptId: attempt._id, type: 'FACULTY_PRESENT',
          timestamp: nowIso, receivedAt: nowIso, lastSeenAt: nowIso, questionNumber: null, severity: 'info', source: 'vision',
          description: `Authorized faculty identified in the camera: ${label} (verified by face recognition on the server)`,
          counted: false, qualifying: false, repeatCount: 0,
          meta: { label, confidence: Math.round(sim * 100) / 100, model: 'faceres', facultyIds: [...new Set(v.faculty.map((f) => f.userId))].join(',').slice(0, 300), durationSec: 0 },
        });
      }
    }
    const counts = v.present ? { qualifyingCount: await db().count('violations', { attemptId: attempt._id, qualifying: true }) } : {};
    return { authorized: v.present, faculty: v.present ? [...new Set(v.faculty.map((f) => f.name))] : [], votes: v.votes, needed: v.needed, frameAuthorized: frame.authorized, ...counts };
  });
  res.json(out);
});

// POST /api/attempts/:id/identity { face: { descriptor, real, live, score } }
// Sent by the student's browser about once a minute while exactly ONE face is visible. The
// server compares it with that student's own registration only (1:1). Every decision goes to
// identity_events; the timeline gets IDENTITY_MISMATCH after 2 consecutive mismatches and
// IDENTITY_UNCERTAIN after 3 consecutive uncertain checks (each at most once per 5 minutes),
// and the first in-exam IDENTITY_VERIFIED. None of these is counted as a violation.
const identityState = new Map(); // attemptId -> { last, mismatch, uncertain, lastEvent: {type: ms}, verifiedLogged }
router.post('/:id/identity', requireRole('student'), async (req, res) => {
  const now = Date.now();
  const key = `${str(req.params.id, 64)}:${req.user._id}`; // per attempt AND user (ownership is checked below)
  const st = identityState.get(key) || { last: 0, mismatch: 0, uncertain: 0, lastEvent: {}, verifiedLogged: false };
  if (now - st.last < 10000) throw new HttpError(429, 'Too many identity checks');
  st.last = now;
  identityState.set(key, st);
  if (identityState.size > 20000) identityState.delete(identityState.keys().next().value);
  const out = await withLiveAttempt(req, async (attempt) => {
    const exam = await db().findOne('exams', { _id: attempt.examId });
    if (!examSettings(exam).vision.enabled) return { enabled: false };
    const enrolment = await enrolmentOf(attempt.studentId);
    const t = templateOf(enrolment);
    if (!t) return { enabled: false };
    const r = decideIdentity(req.body?.face, t);
    if (r.decision === 'unreadable') throw bad('The face could not be measured');
    const nowIso = new Date(now).toISOString();
    await db().insert('identityEvents', {
      _id: newId(), userId: attempt.studentId, registrationNumber: enrolment.registrationNumber, examId: attempt.examId, attemptId: attempt._id, phase: 'in-exam',
      decision: r.decision, similarity: r.similarity ?? null, realScore: r.real ?? null, liveScore: r.live ?? null, samples: 1, createdAt: nowIso,
    });
    st.mismatch = r.decision === 'mismatch' ? st.mismatch + 1 : 0;
    st.uncertain = ['uncertain', 'spoof_suspected'].includes(r.decision) ? st.uncertain + 1 : 0;
    const due = (type) => now - (st.lastEvent[type] || 0) > 5 * 60000;
    let recorded = null;
    if (st.mismatch >= 2 && due('IDENTITY_MISMATCH')) recorded = 'mismatch';
    else if (st.uncertain >= 3 && due('IDENTITY_UNCERTAIN')) recorded = r.decision;
    else if (r.decision === 'verified' && !st.verifiedLogged) recorded = 'verified';
    if (recorded) {
      await recordIdentity(attempt, { ...r, decision: recorded }, 'in-exam', nowIso);
      st.lastEvent[IDENTITY_EVENT_TYPE[recorded]] = now;
      if (recorded === 'verified') st.verifiedLogged = true;
    }
    // Only the decision is returned (no similarity), so the endpoint cannot be used to tune a
    // fake face against the template.
    return { enabled: true, decision: r.decision, recorded: Boolean(recorded) };
  });
  res.json(out);
});

// ---------- Faculty review of flagged attempts (audit history) ----------
router.patch('/:id/review', requireRole('admin'), async (req, res) => {
  const attempt = await loadAttempt(req);
  const status = str(req.body?.status, 30);
  if (!['pending', 'no_concern', 'concern_noted'].includes(status)) throw bad('Review status must be pending, no_concern or concern_noted');
  const note = str(req.body?.note, 2000);
  const entry = { status, note, by: req.user.name, byId: req.user._id, at: new Date().toISOString() };
  const review = { status, note, reviewedBy: req.user.name, reviewedAt: entry.at, history: [...(attempt.review?.history || []), entry] };
  const updated = await db().update('attempts', attempt._id, { review });
  await audit(req, 'attempt.reviewed', { type: 'attempt', id: attempt._id, name: `${attempt.studentName || ''} — ${attempt.examTitle}` }, { status, note: note || undefined });
  res.json({ review: updated.review });
});

export default router;
