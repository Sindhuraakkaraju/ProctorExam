import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole } from '../middleware/auth.js';
import { notFound } from '../util.js';
import { examReport, overview, studentAnalytics } from '../services/analytics.js';
import { sweepExpiredAttempts } from './attempts.js';
import { scopeOf } from '../services/access.js';

const router = Router();

router.get('/me', requireRole('student'), async (req, res) => {
  await sweepExpiredAttempts();
  res.json(await studentAnalytics(req.user._id));
});

router.get('/overview', requireRole('admin'), async (req, res) => {
  await sweepExpiredAttempts();
  res.json(await overview(await scopeOf(req)));
});

router.get('/exams/:id', requireRole('admin'), async (req, res) => {
  const report = await examReport(req.params.id, await scopeOf(req));
  if (!report) throw notFound('Exam');
  res.json(report);
});

// Cross-exam summary for the faculty analytics page.
router.get('/exams', requireRole('admin'), async (req, res) => {
  const scope = await scopeOf(req);
  const exams = await db().find('exams', {}, { sort: { createdAt: 1 } });
  const reports = await Promise.all(exams.map((e) => examReport(e._id, scope)));
  res.json(reports.map((r) => ({ exam: r.exam, summary: r.summary, topicPerformance: r.topicPerformance })));
});

export default router;
