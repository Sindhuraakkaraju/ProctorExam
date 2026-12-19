// Examination report PDFs and their email delivery status.
//   GET  /api/reports/attempt/:id/pdf     the report (student: own; faculty: in scope; management: all)
//   GET  /api/reports                     delivery list (faculty/management, scoped)
//   POST /api/reports/attempt/:id/resend  queue the email again (faculty/management, scoped)
import { Router } from 'express';
import { db } from '../db/index.js';
import { isStaff, requireRole } from '../middleware/auth.js';
import { HttpError, forbidden, notFound, str } from '../util.js';
import { inScope, scopeClause, scopeOf } from '../services/access.js';
import { buildReportPdf, reportFileName, requeueReport } from '../services/reports.js';
import { emailStatus } from '../services/mailer.js';
import { audit } from '../services/audit.js';

const router = Router();

async function visibleAttempt(req) {
  const a = await db().findOne('attempts', { _id: str(req.params.id, 64) });
  if (!a) throw notFound('Attempt');
  if (isStaff(req.user)) { if (!inScope(await scopeOf(req), a)) throw notFound('Attempt'); } else if (a.studentId !== req.user._id) throw forbidden();
  if (a.status !== 'submitted') throw new HttpError(409, 'The report is available after the exam has been submitted.');
  return a;
}

router.get('/attempt/:id/pdf', async (req, res) => {
  const a = await visibleAttempt(req);
  const pdf = await buildReportPdf(a);
  res.set('Content-Disposition', `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${reportFileName(a)}"`);
  res.set('Cache-Control', 'private, no-store');
  res.type('application/pdf').send(pdf);
});

router.get('/', requireRole('admin'), async (req, res) => {
  const f = { ...scopeClause(await scopeOf(req)) };
  const status = str(req.query.status, 16);
  if (status) f.status = status;
  if (req.query.examId) f.examId = str(String(req.query.examId), 64);
  const q = str(req.query.q, 80);
  if (q) f.$and = [{ $or: [{ studentName: { $like: q } }, { examTitle: { $like: q } }, { toEmail: { $like: q } }] }];
  const pageSize = Math.min(100, Math.max(10, Number.parseInt(req.query.pageSize, 10) || 25));
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const base = { ...scopeClause(await scopeOf(req)) };
  const [total, rows, ...counts] = await Promise.all([
    db().count('reportDeliveries', f),
    db().find('reportDeliveries', f, { sort: { createdAt: -1 }, limit: pageSize, offset: (page - 1) * pageSize }),
    ...['pending', 'sent', 'failed', 'skipped'].map((s) => db().count('reportDeliveries', { ...base, status: s })),
  ]);
  res.json({
    rows: rows.map(({ _id, attemptId, studentName, examTitle, toEmail, status: st, attempts, lastError, sentAt, createdAt, updatedAt }) => ({ _id, attemptId, studentName, examTitle, toEmail, status: st, attempts, lastError, sentAt, createdAt, updatedAt })),
    total, page, pages: Math.max(1, Math.ceil(total / pageSize)),
    counts: { pending: counts[0], sent: counts[1], failed: counts[2], skipped: counts[3] },
    email: emailStatus(),
  });
});

router.post('/attempt/:id/resend', requireRole('admin'), async (req, res) => {
  const a = await visibleAttempt(req);
  const existing = await db().findOne('reportDeliveries', { attemptId: a._id });
  if (existing?.status === 'sent') throw new HttpError(409, 'This report was already emailed. Duplicate report emails are not sent.');
  if (existing?.status === 'pending') throw new HttpError(409, 'This report is already queued for sending.');
  const row = await requeueReport(a);
  await audit(req, 'report.resend', { type: 'attempt', id: a._id, name: `${a.studentName || ''} — ${a.examTitle}` });
  res.json({ ok: true, status: row.status, message: row.status === 'pending' ? (emailStatus().configured ? 'The report will be emailed within a minute.' : 'Queued. It will be sent once email (SMTP) is configured on the server.') : row.lastError });
});

export default router;
