// Faculty proctoring dashboard data with search and filters (SRS FR-12).
import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole } from '../middleware/auth.js';
import { QUALIFYING_TYPES, VIOLATION_TYPES } from '../constants.js';
import { inScope, scopeClause, scopeOf } from '../services/access.js';
import { bad, notFound, str } from '../util.js';
import { audit } from '../services/audit.js';

// Confirmed vs uncertain: browser events and sustained camera checks are rule-based
// detections; object detections below 60 % confidence are shown as uncertain.
export function certainty(v) {
  const c = v.meta?.confidence;
  if ((v.type === 'PHONE_DETECTED' || v.type === 'PROHIBITED_OBJECT') && Number.isFinite(c) && c < 0.6) return 'uncertain';
  if (VIOLATION_TYPES[v.type]?.severity === 'info') return 'info';
  return 'confirmed';
}

const router = Router();
router.use(requireRole('admin'));

router.get('/', async (req, res) => {
  const filter = {};
  for (const k of ['examId', 'type', 'severity', 'attemptId', 'studentId', 'source']) if (req.query[k]) filter[k] = String(req.query[k]);
  if (req.query.qualifying === 'true') filter.qualifying = true;
  if (req.query.qualifying === 'false') filter.qualifying = false;
  const scope = await scopeOf(req);
  const attempts = await db().find('attempts', scopeClause(scope));
  if (scope) filter.attemptId = filter.attemptId ? (attempts.some((a) => a._id === filter.attemptId) ? filter.attemptId : '__none__') : { $in: attempts.map((a) => a._id) };
  const [violations, users, exams] = await Promise.all([
    db().find('violations', filter, { sort: { timestamp: -1 } }),
    db().find('users', { role: 'student' }),
    db().find('exams'),
  ]);
  const user = Object.fromEntries(users.map((u) => [u._id, u]));
  const examTitle = Object.fromEntries(exams.map((e) => [e._id, e.title]));
  const attempt = Object.fromEntries(attempts.map((a) => [a._id, a]));
  const q = String(req.query.q || '').trim().toLowerCase();
  const from = req.query.from ? new Date(String(req.query.from)) : null;
  const to = req.query.to ? new Date(`${req.query.to}T23:59:59.999`) : null;

  const rows = violations
    .map((v) => ({
      ...v,
      studentName: user[v.studentId]?.name || 'Unknown',
      studentCode: user[v.studentId]?.studentId || '',
      examTitle: examTitle[v.examId] || attempt[v.attemptId]?.examTitle || 'Deleted exam',
      attemptStatus: attempt[v.attemptId]?.status,
      attemptNumber: attempt[v.attemptId]?.attemptNumber,
      attemptFlagged: Boolean(attempt[v.attemptId]?.flagged),
      source: v.source || 'browser',
      certainty: certainty(v),
      reviewStatus: v.reviewStatus || null,
    }))
    .filter((v) => req.query.flagged !== 'true' || v.attemptFlagged)
    .filter((v) => !q || `${v.studentName} ${v.studentCode} ${v.examTitle} ${v.description}`.toLowerCase().includes(q))
    .filter((v) => (!from || new Date(v.timestamp) >= from) && (!to || new Date(v.timestamp) <= to));

  // Per-attempt summary for the review table.
  const byAttempt = new Map();
  for (const v of rows) {
    const s = byAttempt.get(v.attemptId) || {
      attemptId: v.attemptId, studentName: v.studentName, studentCode: v.studentCode, examTitle: v.examTitle,
      attemptStatus: v.attemptStatus, total: 0, types: {}, high: 0, first: v.timestamp, last: v.timestamp,
      flagged: v.attemptFlagged, escalationLevel: attempt[v.attemptId]?.escalationLevel || 0,
      reviewStatus: attempt[v.attemptId]?.review?.status || null, escalationHistory: attempt[v.attemptId]?.escalationHistory || [],
    };
    s.total += 1;
    s.types[v.type] = (s.types[v.type] || 0) + 1;
    if (v.severity === 'high') s.high += 1;
    if (v.timestamp < s.first) s.first = v.timestamp;
    if (v.timestamp > s.last) s.last = v.timestamp;
    byAttempt.set(v.attemptId, s);
  }
  if (req.query.review === 'unreviewed') rows.splice(0, rows.length, ...rows.filter((v) => v.qualifying && !v.reviewStatus));
  res.json({ violations: rows, attempts: [...byAttempt.values()].sort((a, b) => Number(b.flagged) - Number(a.flagged) || b.total - a.total), types: VIOLATION_TYPES, qualifyingTypes: [...QUALIFYING_TYPES] });
});

// PATCH /api/violations/:id/review { status: 'confirmed' | 'dismissed' | 'unreviewed', note }
// Per-event review by faculty with access to the attempt (recorded in the audit log).
router.patch('/:id/review', async (req, res) => {
  const v = await db().findOne('violations', { _id: str(req.params.id, 64) });
  if (!v) throw notFound('Event');
  const attempt = await db().findOne('attempts', { _id: v.attemptId });
  if (!attempt || !inScope(await scopeOf(req), attempt)) throw notFound('Event');
  const status = str(req.body?.status, 16);
  if (!['confirmed', 'dismissed', 'unreviewed'].includes(status)) throw bad('Status must be confirmed, dismissed or unreviewed');
  const note = str(req.body?.note, 500) || null;
  const at = new Date().toISOString();
  const patch = status === 'unreviewed'
    ? { reviewStatus: null, reviewedById: null, reviewedByName: null, reviewedAt: null, reviewNote: null }
    : { reviewStatus: status, reviewedById: req.user._id, reviewedByName: req.user.name, reviewedAt: at, reviewNote: note };
  const updated = await db().update('violations', v._id, patch);
  await audit(req, 'event.reviewed', { type: 'violation', id: v._id, name: `${attempt.studentName || ''} — ${VIOLATION_TYPES[v.type]?.label || v.type}` }, { status, note: note || undefined });
  res.json({ ...updated, certainty: certainty(updated) });
});

export default router;
