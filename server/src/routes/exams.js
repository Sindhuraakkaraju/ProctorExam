import { Router } from 'express';
import { db } from '../db/index.js';
import { requireExecutor } from '../services/execution/index.js';
import { allTests, overallStatus, runTests } from '../services/execution/grader.js';
import { requireRole, isStaff, isManagement } from '../middleware/auth.js';
import { canStudentSeeExam } from '../services/studentAccess.js';
import { HttpError, bad, newId, notFound, round2, str } from '../util.js';
import { AI_ASSISTANCE_POLICIES, DEFAULT_VIOLATION_POLICY, DEFAULT_VISION, DIFFICULTIES, QUESTION_TYPES, SUPPORTED_LANGUAGES, examSettings } from '../constants.js';

const router = Router();

const num = (v, d) => (v === undefined || v === null || v === '' ? d : Number(v));

function validateMcq(q, n, base) {
  if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) throw bad(`${n}: between 2 and 6 options are required`);
  const options = q.options.map((o) => str(o, 500));
  if (options.some((o) => !o)) throw bad(`${n}: every option must be filled in`);
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw bad(`${n}: options must be different from each other`);
  const correctAnswer = Number(q.correctAnswer);
  if (q.correctAnswer === null || q.correctAnswer === '' || !Number.isInteger(correctAnswer) || correctAnswer < 0 || correctAnswer >= options.length) throw bad(`${n}: select the correct answer`);
  return { ...base, type: 'mcq', options, correctAnswer, explanation: str(q.explanation, 2000) };
}

function validateCases(list, label, n, { min, requireOutput = true }) {
  if (!Array.isArray(list)) list = [];
  if (list.length < min) throw bad(`${n}: at least ${min} ${label} required`);
  if (list.length > 50) throw bad(`${n}: at most 50 ${label} allowed`);
  return list.map((t, i) => {
    const input = typeof t?.input === 'string' ? t.input.slice(0, 20000) : '';
    const output = typeof t?.output === 'string' ? t.output.slice(0, 20000) : '';
    if (requireOutput && !output.trim()) throw bad(`${n}: ${label} ${i + 1} needs an expected output`);
    return { input, output, ...(t?.explanation !== undefined ? { explanation: str(t.explanation, 1000) } : {}) };
  });
}

function validateCoding(q, n, base) {
  const title = str(q.title, 200);
  if (!title) throw bad(`${n}: problem title is required`);
  const languages = Array.isArray(q.languages) ? [...new Set(q.languages.filter((l) => SUPPORTED_LANGUAGES.includes(l)))] : [];
  if (!languages.length) throw bad(`${n}: select at least one programming language`);
  const timeLimitSec = num(q.timeLimitSec, 2);
  if (!(timeLimitSec >= 1 && timeLimitSec <= 10)) throw bad(`${n}: time limit must be between 1 and 10 seconds`);
  const memoryLimitMb = num(q.memoryLimitMb, 128);
  if (!Number.isInteger(memoryLimitMb) || memoryLimitMb < 32 || memoryLimitMb > 512) throw bad(`${n}: memory limit must be 32–512 MB`);
  const starterCode = {};
  for (const l of languages) starterCode[l] = typeof q.starterCode?.[l] === 'string' ? q.starterCode[l].slice(0, 20000) : '';
  return {
    ...base, type: 'coding', title,
    inputFormat: str(q.inputFormat, 2000), outputFormat: str(q.outputFormat, 2000), constraints: str(q.constraints, 2000),
    examples: validateCases(q.examples, 'example(s)', n, { min: 1 }),
    hiddenTests: validateCases(q.hiddenTests, 'hidden test case(s)', n, { min: 1 }),
    languages, starterCode, timeLimitSec, memoryLimitMb,
  };
}

function validateQuestion(q, i) {
  const n = `Question ${i + 1}`;
  const type = q?.type || 'mcq';
  if (!QUESTION_TYPES.includes(type)) throw bad(`${n}: unknown question type`);
  const questionText = str(q?.questionText, 10000);
  if (!questionText) throw bad(`${n}: ${type === 'coding' ? 'problem statement' : 'question text'} is required`);
  const marks = Number(q.marks);
  if (!Number.isFinite(marks) || marks <= 0 || marks > 100) throw bad(`${n}: marks must be a positive number up to 100`);
  const topic = str(q.topic, 80);
  if (!topic) throw bad(`${n}: topic is required`);
  const difficulty = DIFFICULTIES.includes(q.difficulty) ? q.difficulty : 'medium';
  const base = { _id: typeof q._id === 'string' ? q._id : undefined, questionText, marks: round2(marks), topic, difficulty };
  return type === 'coding' ? validateCoding(q, n, base) : validateMcq(q, n, base);
}

function validatePolicy(p = {}) {
  const d = DEFAULT_VIOLATION_POLICY;
  const out = {};
  // autoSubmitAt: qualifying violations that submit the attempt automatically (0 = never).
  const auto = num(p.autoSubmitAt, d.autoSubmitAt);
  if (!Number.isInteger(auto) || auto === 1 || auto < 0 || auto > 20) throw bad('Automatic submission must be after 2–20 qualifying violations, or 0 to turn it off');
  out.autoSubmitAt = auto;
  for (const k of ['warnAt', 'reminderAt', 'strongWarningAt', 'flagAt']) {
    const v = num(p[k], d[k]);
    if (!Number.isInteger(v) || v < 1 || v > 100) throw bad('Violation thresholds must be whole numbers between 1 and 100');
    out[k] = v;
  }
  if (auto > 0) out.flagAt = auto; // one number everywhere: the attempt is flagged when it is auto-submitted
  if (!(out.warnAt <= out.reminderAt && out.reminderAt <= out.strongWarningAt)) throw bad('Violation thresholds must increase: warning ≤ reminder ≤ strong warning');
  const dedupe = num(p.dedupeSeconds, d.dedupeSeconds);
  if (!Number.isInteger(dedupe) || dedupe < 0 || dedupe > 300) throw bad('Duplicate-event window must be 0–300 seconds');
  out.dedupeSeconds = dedupe;
  return out;
}
const PHONE_MODELS = ['yolox-s', 'yolox-tiny'];
function validateVision(v = {}) {
  const d = DEFAULT_VISION;
  const out = {};
  for (const [k, def] of Object.entries(d)) {
    if (typeof def === 'boolean') out[k] = v[k] === undefined ? def : v[k] === true;
    else if (typeof def === 'string') out[k] = v[k] === undefined || v[k] === null || v[k] === '' ? def : String(v[k]);
    else {
      const x = num(v[k], def);
      if (!Number.isFinite(x) || x < 0 || x > 10000) throw bad(`Invalid proctoring setting: ${k}`);
      out[k] = x;
    }
  }
  if (out.minFaceConfidence > 1 || out.minPhoneConfidence > 1) throw bad('Confidence thresholds must be between 0 and 1');
  if (out.minPhoneConfidence < 0.1) throw bad('Phone confidence threshold must be at least 0.1');
  if (!Number.isInteger(out.phoneWindow) || out.phoneWindow < 1 || out.phoneWindow > 10) throw bad('Phone detection window must be 1–10 rounds');
  if (!Number.isInteger(out.phoneHits) || out.phoneHits < 1 || out.phoneHits > out.phoneWindow) throw bad('Required phone detections must be between 1 and the window size');
  if (out.phoneIntervalMs < 500) throw bad('Phone check interval must be at least 500 ms');
  if (out.intervalMs < 300) throw bad('Vision check interval must be at least 300 ms');
  if (out.gazeHorizontalThreshold <= 0 || out.gazeHorizontalThreshold > 1 || out.gazeVerticalThreshold <= 0 || out.gazeVerticalThreshold > 1) throw bad('Gaze thresholds must be between 0 and 1 (fraction of the eye width)');
  if (out.gazeAwaySeconds < 1 || out.lookAwaySeconds < 1) throw bad('Look-away durations must be at least 1 second (single frames are never counted)');
  if (out.glanceSeconds >= out.gazeAwaySeconds) throw bad('A glance must be shorter than a sustained look-away');
  if (!Number.isInteger(out.repeatedGlances) || out.repeatedGlances < 2) throw bad('Repeated glances must be a whole number of at least 2');
  if (!PHONE_MODELS.includes(out.phoneModel)) throw bad(`Phone detection model must be one of: ${PHONE_MODELS.join(', ')}`);
  if (out.cameraLostSeconds < 3) throw bad('Camera-loss grace period must be at least 3 seconds');
  if (out.gazeHeadCompensation > 0.1) throw bad('Head-turn compensation must be between 0 and 0.1');
  if (out.minEyeWidthPx > 200) throw bad('Minimum eye width must be between 0 and 200 pixels');
  if (out.calibrationSeconds < 3 || out.calibrationSeconds > 60) throw bad('Calibration time must be 3–60 seconds');
  return out;
}

function validateExam(body) {
  const title = str(body?.title, 200);
  if (!title) throw bad('Exam title is required');
  const duration = Number(body.duration);
  if (!Number.isInteger(duration) || duration < 1 || duration > 300) throw bad('Duration must be a whole number of minutes between 1 and 300');
  const passPercentage = num(body.passPercentage, 40);
  if (!Number.isFinite(passPercentage) || passPercentage < 0 || passPercentage > 100) throw bad('Pass percentage must be between 0 and 100');
  const maxAttempts = num(body.maxAttempts, 1);
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) throw bad('Maximum attempts must be between 1 and 10');
  let scheduledAt = null;
  if (body.scheduledAt) {
    const d = new Date(body.scheduledAt);
    if (Number.isNaN(d.getTime())) throw bad('Scheduled date/time is invalid');
    scheduledAt = d.toISOString();
  }
  const status = body.status === 'published' ? 'published' : 'draft';
  const questions = Array.isArray(body.questions) ? body.questions.map(validateQuestion) : [];
  if (questions.length > 200) throw bad('An exam can have at most 200 questions');
  if (status === 'published' && questions.length === 0) throw bad('Add at least one question before publishing');
  const codeSubmissionLimit = num(body.codeSubmissionLimit, 5);
  if (!Number.isInteger(codeSubmissionLimit) || codeSubmissionLimit < 1 || codeSubmissionLimit > 50) throw bad('Code submission limit must be between 1 and 50');
  const aiAssistance = AI_ASSISTANCE_POLICIES.includes(body.aiAssistance) ? body.aiAssistance : 'disabled';
  return {
    exam: {
      title, subject: str(body.subject, 120), description: str(body.description, 2000), instructions: str(body.instructions, 4000),
      duration, passPercentage, maxAttempts, requireMedia: body.requireMedia !== false, status, scheduledAt,
      aiAssistance, aiCodeFeedback: body.aiCodeFeedback === true, codeSubmissionLimit,
      violationPolicy: validatePolicy(body.violationPolicy), vision: validateVision(body.vision),
    },
    questions,
  };
}

async function saveQuestions(examId, questions) {
  const existing = await db().find('questions', { examId });
  const keep = new Set();
  const saved = [];
  for (const [order, q] of questions.entries()) {
    const { _id, ...fields } = q;
    if (_id && existing.some((e) => e._id === _id)) {
      keep.add(_id);
      saved.push(await db().update('questions', _id, { ...fields, order }));
    } else {
      saved.push(await db().insert('questions', { _id: newId(), examId, order, ...fields }));
    }
  }
  for (const e of existing) if (!keep.has(e._id)) await db().remove('questions', e._id);
  return saved;
}

const totals = (questions) => ({ totalMarks: round2(questions.reduce((s, q) => s + q.marks, 0)), questionCount: questions.length });

// List exams. Faculty: all exams with counts. Student: published exams with their own attempt status.
router.get('/', async (req, res) => {
  const exams = await db().find('exams', {}, { sort: { createdAt: 1 } });
  if (isStaff(req.user)) {
    const attempts = await db().find('attempts');
    return res.json(exams.map((e) => {
      const mine = attempts.filter((a) => a.examId === e._id);
      return { ...e, attemptCount: mine.length, submittedCount: mine.filter((a) => a.status === 'submitted').length };
    }));
  }
  const attempts = await db().find('attempts', { studentId: req.user._id });
  const codingQs = await db().find('questions', { type: 'coding' });
  const now = new Date();
  res.json(
    // Published exams of the student's own department (plus exams not linked to any department,
    // and any exam the student still has an attempt in progress for).
    exams.filter((e) => canStudentSeeExam(e, req.user, { hasOpenAttempt: attempts.some((a) => a.examId === e._id && a.status === 'in_progress') })).map((e) => {
      const mine = attempts.filter((a) => a.examId === e._id).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
      const inProgress = mine.find((a) => a.status === 'in_progress');
      const upcoming = e.scheduledAt && new Date(e.scheduledAt) > now;
      return {
        _id: e._id, title: e.title, subject: e.subject, subjectId: e.subjectId || null, departmentId: e.departmentId || null, description: e.description, duration: e.duration,
        totalMarks: e.totalMarks, questionCount: e.questionCount, scheduledAt: e.scheduledAt, maxAttempts: e.maxAttempts,
        passPercentage: e.passPercentage, requireMedia: e.requireMedia,
        codingCount: codingQs.filter((q) => q.examId === e._id).length,
        attemptsUsed: mine.length,
        inProgressAttemptId: inProgress?._id || null,
        lastSubmitted: mine.find((a) => a.status === 'submitted')
          ? (({ _id, percentage, submittedAt }) => ({ _id, percentage, submittedAt }))(mine.find((a) => a.status === 'submitted'))
          : null,
        availability: inProgress ? 'in_progress' : upcoming ? 'upcoming' : mine.length >= e.maxAttempts ? 'completed' : 'available',
      };
    })
  );
});

router.get('/:id', async (req, res) => {
  const exam = await db().findOne('exams', { _id: req.params.id });
  if (!exam) throw notFound('Exam');
  if (isStaff(req.user)) {
    const questions = await db().find('questions', { examId: exam._id }, { sort: { order: 1 } });
    const attemptCount = await db().count('attempts', { examId: exam._id });
    return res.json({ ...exam, ...examSettings(exam), questions, attemptCount });
  }
  if (exam.status !== 'published') throw notFound('Exam');
  // Another department's exam is reported as not found (its existence is not revealed).
  const hasOpenAttempt = Boolean(await db().findOne('attempts', { studentId: req.user._id, examId: exam._id, status: 'in_progress' }));
  if (!canStudentSeeExam(exam, req.user, { hasOpenAttempt })) throw notFound('Exam');
  const { createdBy, ...safe } = exam;
  const questions = await db().find('questions', { examId: exam._id });
  res.json({ ...safe, ...examSettings(exam), codingCount: questions.filter((q) => q.type === 'coding').length }); // students never receive questions here; they arrive with an attempt, without answers
});

// Subject of an exam: a catalogue subject the signed-in faculty member is ASSIGNED to
// (management: any active subject). The exam is associated with the subject and its department;
// the free-text `subject` column keeps the subject name for existing reports and analytics.
// current: the exam being edited — keeping its existing subject needs no new authorization
// (exams created before the catalogue may have no subject at all).
async function examSubject(req, current = null) {
  const subjectId = str(req.body?.subjectId, 64);
  if (!subjectId) {
    if (current) return { subjectId: current.subjectId || null, departmentId: current.departmentId || null, subject: current.subjectId ? current.subject : str(req.body?.subject, 120) };
    throw bad('Choose the subject of this exam (one of your assigned subjects)', { fields: { subjectId: 'Choose one of your assigned subjects' } });
  }
  if (current && subjectId === current.subjectId) return { subjectId, departmentId: current.departmentId, subject: current.subject };
  const s = await db().findOne('subjects', { _id: subjectId });
  if (!s || s.active === false) throw bad('This subject does not exist or is deactivated', { fields: { subjectId: 'Choose an active subject' } });
  if (!isManagement(req.user) && !(await db().findOne('facultySubjects', { facultyId: req.user._id, subjectId }))) {
    throw new HttpError(403, `You are not assigned to "${s.name}". Management assigns subjects to faculty.`, { code: 'SUBJECT_NOT_ASSIGNED', fields: { subjectId: 'Not one of your assigned subjects' } });
  }
  return { subjectId: s._id, departmentId: s.departmentId, subject: s.name };
}

router.post('/', requireRole('admin'), async (req, res) => {
  const { exam: fields, questions } = validateExam(req.body);
  const exam = { ...fields, ...(await examSubject(req)) };
  const now = new Date().toISOString();
  const doc = { _id: newId(), ...exam, ...totals(questions), createdBy: req.user._id, createdAt: now, updatedAt: now };
  // Exam and questions are written in one transaction: either all are saved or none.
  const saved = await db().transaction(async () => {
    await db().insert('exams', doc);
    return saveQuestions(doc._id, questions);
  });
  res.status(201).json({ ...doc, questions: saved });
});

// Runs a reference solution against every example and hidden test of a (draft) coding
// question so faculty can confirm the expected outputs are correct before publishing.
router.post('/verify-coding', requireRole('admin'), async (req, res) => {
  const q = validateQuestion({ ...req.body?.question, type: 'coding' }, 0);
  const language = str(req.body?.solution?.language, 20);
  const code = typeof req.body?.solution?.code === 'string' ? req.body.solution.code : '';
  if (!SUPPORTED_LANGUAGES.includes(language)) throw bad('Choose the reference solution language');
  if (!code.trim()) throw bad('Paste a reference solution to verify the test cases');
  const executor = requireExecutor();
  const results = await runTests(executor, { language, code, question: q, tests: allTests(q) });
  res.json({
    status: overallStatus(results),
    allPassed: results.every((r) => r.passed),
    results: results.map((r) => ({ name: r.name, hidden: r.hidden, passed: r.passed, status: r.status, input: r.input, expected: r.expected, stdout: r.stdout, stderr: r.stderr, compileOutput: r.compileOutput, message: r.message })),
  });
});

const questionKey = (q) => JSON.stringify({ ...q, _id: undefined, examId: undefined, order: undefined });

router.put('/:id', requireRole('admin'), async (req, res) => {
  const current = await db().findOne('exams', { _id: req.params.id });
  if (!current) throw notFound('Exam');
  const { exam: fields, questions } = validateExam(req.body);
  const exam = { ...fields, ...(await examSubject(req, current)) };
  // Protect live attempts: questions cannot change while a candidate is mid-exam.
  const live = await db().count('attempts', { examId: current._id, status: 'in_progress' });
  if (live > 0) {
    const before = (await db().find('questions', { examId: current._id }, { sort: { order: 1 } })).map((q) => questionKey(validateQuestion(q, 0)));
    const after = questions.map(questionKey);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      throw new HttpError(409, `${live} candidate(s) are taking this exam right now. Questions cannot be changed until their attempts are submitted; exam details can still be edited.`);
    }
  }
  const { saved, updated } = await db().transaction(async () => {
    const savedQuestions = await saveQuestions(current._id, questions);
    return { saved: savedQuestions, updated: await db().update('exams', current._id, { ...exam, ...totals(savedQuestions), updatedAt: new Date().toISOString() }) };
  });
  res.json({ ...updated, questions: saved });
});

router.patch('/:id/status', requireRole('admin'), async (req, res) => {
  const exam = await db().findOne('exams', { _id: req.params.id });
  if (!exam) throw notFound('Exam');
  const status = req.body?.status;
  if (!['published', 'draft'].includes(status)) throw bad('Status must be "published" or "draft"');
  if (status === 'published' && !exam.questionCount) throw bad('Add at least one question before publishing');
  res.json(await db().update('exams', exam._id, { status, updatedAt: new Date().toISOString() }));
});

router.delete('/:id', requireRole('admin'), async (req, res) => {
  const exam = await db().findOne('exams', { _id: req.params.id });
  if (!exam) throw notFound('Exam');
  const attempts = await db().count('attempts', { examId: exam._id });
  if (attempts > 0) throw new HttpError(409, `This exam has ${attempts} attempt(s). Unpublish it instead so results and proctoring records are preserved.`);
  await db().transaction(async () => {
    await db().removeMany('questions', { examId: exam._id });
    await db().remove('exams', exam._id);
  });
  res.json({ ok: true });
});

export default router;
