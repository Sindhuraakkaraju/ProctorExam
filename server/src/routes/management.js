// Management (institution authority) console. Every endpoint requires role "management".
import { Router } from 'express';
import { db } from '../db/index.js';
import { requireManagement } from '../middleware/auth.js';
import { HttpError, bad, newId, notFound, str } from '../util.js';
import { ACCOUNT_STATUS, accountStatus } from '../services/users.js';
import { applyFacultyAction, facultyView } from '../services/facultyAdmin.js';
import { audit } from '../services/audit.js';
import { notify } from '../services/notify.js';
import { emailStatus } from '../services/mailer.js';
import { managementOverview } from '../services/insights.js';

const router = Router();
router.use(requireManagement);

// GET /api/management/overview?from=&to=&departmentId= — institution-wide figures and charts.
router.get('/overview', async (req, res) => res.json(await managementOverview(req.query)));

// GET /api/management/faculty?status=&q=&departmentId=
router.get('/faculty', async (req, res) => {
  const f = { role: 'admin' };
  const status = str(req.query.status, 20);
  if (req.query.departmentId) f.departmentId = String(req.query.departmentId);
  const q = str(req.query.q, 80);
  if (q) f.$or = [{ name: { $like: q } }, { email: { $like: q } }, { employeeId: { $like: q } }, { designation: { $like: q } }];
  let rows = await db().find('users', f, { sort: { createdAt: -1 } });
  if (status) rows = rows.filter((u) => accountStatus(u) === status);
  const list = await Promise.all(rows.map((u) => facultyView(u)));
  const all = await db().find('users', { role: 'admin' });
  const counts = { all: all.length };
  for (const s of Object.values(ACCOUNT_STATUS)) counts[s] = all.filter((u) => accountStatus(u) === s).length;
  res.json({ faculty: list, counts });
});

router.get('/faculty/:id', async (req, res) => {
  const u = await db().findOne('users', { _id: str(req.params.id, 64), role: 'admin' });
  if (!u) throw notFound('Faculty account');
  res.json(await facultyView(u, { detail: true }));
});

// PATCH /api/management/faculty/:id { action: approve|reject|suspend|reactivate|revoke|set-access, note, accessScope, assignments }
router.patch('/faculty/:id', async (req, res) => res.json(await applyFacultyAction(req, req.params.id, req.body)));

// ---------- Account requests (deactivation) ----------
router.get('/requests', async (req, res) => {
  const status = str(req.query.status, 16) || 'open';
  const rows = await db().find('accountRequests', status === 'all' ? {} : { status }, { sort: { createdAt: -1 }, limit: 200 });
  const out = [];
  for (const r of rows) {
    const u = await db().findOne('users', { _id: r.userId });
    out.push({ ...r, user: u ? { _id: u._id, name: u.name, role: u.role, email: u.email, studentId: u.studentId || null, employeeId: u.employeeId || null, status: accountStatus(u) } : null });
  }
  res.json(out);
});

// PATCH /api/management/requests/:id { decision: 'approve'|'decline', note }
// Approving a deactivation disables the account (records and results are kept).
router.patch('/requests/:id', async (req, res) => {
  const r = await db().findOne('accountRequests', { _id: str(req.params.id, 64) });
  if (!r) throw notFound('Request');
  if (r.status !== 'open') throw new HttpError(409, 'This request was already decided.');
  const decision = str(req.body?.decision, 10);
  if (!['approve', 'decline'].includes(decision)) throw bad('Decision must be approve or decline');
  const u = await db().findOne('users', { _id: r.userId });
  if (!u) throw notFound('Account');
  if (u._id === req.user._id) throw bad('You cannot decide your own request.');
  const at = new Date().toISOString();
  const note = str(req.body?.note, 500) || null;
  await db().update('accountRequests', r._id, { status: decision === 'approve' ? 'approved' : 'declined', resolvedById: req.user._id, resolvedByName: req.user.name, resolvedAt: at, note });
  if (decision === 'approve') {
    await db().update('users', u._id, { status: ACCOUNT_STATUS.DISABLED, statusHistory: [...(u.statusHistory || []), { status: ACCOUNT_STATUS.DISABLED, at, by: req.user.name, byId: req.user._id, action: 'deactivated-on-request', note }] });
    await db().removeMany('sessions', { userId: u._id });
  }
  await audit(req, `account.deactivation-${decision === 'approve' ? 'approved' : 'declined'}`, { type: 'user', id: u._id, name: u.name }, { note });
  await notify(u, { category: 'security', type: 'account-request', title: decision === 'approve' ? 'Your account was deactivated' : 'Your deactivation request was declined', body: decision === 'approve' ? 'Management deactivated your account as you requested. Your examination records are kept by the institution.' : `Management declined your deactivation request${note ? `: ${note}` : '.'}`, email: true });
  res.json({ ok: true });
});

// ---------- Audit log ----------
router.get('/audit', async (req, res) => {
  const f = {};
  const action = str(req.query.action, 60);
  if (action) f.action = { $like: action };
  const q = str(req.query.q, 80);
  if (q) f.$or = [{ actorName: { $like: q } }, { targetName: { $like: q } }];
  const pageSize = Math.min(100, Math.max(10, Number.parseInt(req.query.pageSize, 10) || 50));
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const [total, rows] = await Promise.all([db().count('auditLogs', f), db().find('auditLogs', f, { sort: { createdAt: -1 }, limit: pageSize, offset: (page - 1) * pageSize })]);
  res.json({ rows, total, page, pages: Math.max(1, Math.ceil(total / pageSize)) });
});

// ---------- Announcements ----------
router.post('/announcements', async (req, res) => {
  const title = str(req.body?.title, 200);
  const body = str(req.body?.body, 4000);
  const audience = ['all', 'students', 'faculty'].includes(req.body?.audience) ? req.body.audience : 'all';
  const fields = {};
  if (title.length < 3) fields.title = 'Enter a title (at least 3 characters)';
  if (body.length < 3) fields.body = 'Enter the announcement text';
  if (Object.keys(fields).length) throw bad(Object.values(fields)[0], { fields });
  const row = { _id: newId(), title, body, audience, createdById: req.user._id, createdByName: req.user.name, createdAt: new Date().toISOString() };
  await db().insert('announcements', row);
  const roles = audience === 'students' ? ['student'] : audience === 'faculty' ? ['admin'] : ['student', 'admin', 'management'];
  const users = (await db().find('users', { role: { $in: roles } })).filter((u) => accountStatus(u) === 'active' && u._id !== req.user._id);
  for (const u of users) await notify(u, { category: 'announcements', type: 'announcement', title: `Announcement: ${title}`, body, link: '/notifications', email: req.body?.email === true });
  await audit(req, 'announcement.created', { type: 'announcement', id: row._id, name: title }, { audience, recipients: users.length, email: req.body?.email === true });
  res.status(201).json({ ...row, recipients: users.length });
});

// ---------- Email delivery statistics ----------
router.get('/email', async (_req, res) => {
  const count = async (c, status) => db().count(c, status ? { status } : {});
  const statuses = ['pending', 'sent', 'failed', 'skipped'];
  const reports = Object.fromEntries(await Promise.all(statuses.map(async (s) => [s, await count('reportDeliveries', s)])));
  const messages = Object.fromEntries(await Promise.all(statuses.slice(0, 3).map(async (s) => [s, await count('emailMessages', s)])));
  const failures = await db().find('reportDeliveries', { status: 'failed' }, { sort: { updatedAt: -1 }, limit: 20 });
  res.json({ email: emailStatus(), reports, messages, recentFailures: failures.map((f) => ({ attemptId: f.attemptId, studentName: f.studentName, examTitle: f.examTitle, toEmail: f.toEmail, lastError: f.lastError, attempts: f.attempts, updatedAt: f.updatedAt })) });
});

export default router;
