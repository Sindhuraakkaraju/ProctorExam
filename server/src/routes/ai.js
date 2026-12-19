import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole, isStaff } from '../middleware/auth.js';
import { HttpError, bad, notFound, str } from '../util.js';
import { liveExamPolicy } from './chat.js';
import { examReport, studentAnalytics } from '../services/analytics.js';
import { checkConnection, generateCodingProblem, generateQuestions, geminiStatus, summarizeExamReport, summarizeStudent } from '../services/gemini.js';
import { SUPPORTED_LANGUAGES } from '../constants.js';
import { inScope, scopeClause, scopeOf } from '../services/access.js';

const router = Router();

router.get('/status', (_req, res) => res.json(geminiStatus()));

// Faculty: verify the key/model with a real minimal request (never returns the key).
router.post('/check', requireRole('admin'), async (_req, res) => res.json(await checkConnection()));

// Drafts only: questions are returned for faculty review and are NOT saved automatically.
router.post('/generate-questions', requireRole('admin'), async (req, res) => {
  const subject = str(req.body?.subject, 120);
  const topic = str(req.body?.topic, 80);
  const difficulty = ['easy', 'medium', 'hard'].includes(req.body?.difficulty) ? req.body.difficulty : 'medium';
  const count = Math.min(10, Math.max(1, Number.parseInt(req.body?.count, 10) || 5));
  if (!subject || !topic) throw bad('Subject and topic are required');
  res.json({ questions: await generateQuestions({ subject, topic, difficulty, count }), reviewRequired: true });
});

// Coding problem draft incl. hidden tests and a reference solution. Returned for faculty
// review only; tests should be verified by running the reference solution (exams/verify-coding).
router.post('/generate-coding', requireRole('admin'), async (req, res) => {
  const topic = str(req.body?.topic, 80);
  const difficulty = ['easy', 'medium', 'hard'].includes(req.body?.difficulty) ? req.body.difficulty : 'medium';
  const language = SUPPORTED_LANGUAGES.includes(req.body?.language) ? req.body.language : 'python';
  if (!topic) throw bad('Topic is required');
  res.json({ draft: await generateCodingProblem({ topic, difficulty, language }), reviewRequired: true, verified: false });
});

router.post('/student-summary', async (req, res) => {
  let student = req.user;
  const live = await liveExamPolicy(req.user);
  if (live && live.policy === 'disabled') throw new HttpError(403, 'AI features are disabled while you are taking an exam.', { code: 'EXAM_RESTRICTED' });
  let extra = {};
  if (isStaff(req.user)) {
    student = await db().findOne('users', { _id: str(req.body?.studentId, 100), role: 'student' });
    if (!student) throw notFound('Candidate');
    const scope = await scopeOf(req);
    if (scope && !inScope(scope, student) && !(await db().count('attempts', { studentId: student._id, ...scopeClause(scope) }))) throw notFound('Candidate');
    extra = scopeClause(scope);
  }
  const analytics = await studentAnalytics(student._id, extra);
  if (!analytics.completedExams) throw bad('No completed exams yet — complete an exam to get an AI summary.');
  res.json(await summarizeStudent(student.name, analytics));
});

router.post('/exam-summary', requireRole('admin'), async (req, res) => {
  const report = await examReport(str(req.body?.examId, 100), await scopeOf(req));
  if (!report) throw notFound('Exam');
  if (!report.summary.attempts) throw bad('No submitted attempts for this exam yet.');
  res.json(await summarizeExamReport(report));
});

export default router;
