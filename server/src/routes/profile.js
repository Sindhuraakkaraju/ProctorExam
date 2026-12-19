// The signed-in user's own profile and settings.
//   GET  /api/profile                 → account, academic details, photo flag, preferences
//   PUT  /api/profile                 → permitted fields only (see EDITABLE below)
//   PUT  /api/profile/academic        → students set department/section/batch ONCE (older accounts)
//   PUT/DELETE /api/profile/photo     → own profile photo
//   GET  /api/profile/photo/:userId   → a photo the viewer is allowed to see
//   PUT  /api/profile/preferences     → theme and notification preferences
//   POST /api/profile/deactivation    → ask management to deactivate the account
// Protected identifiers (registration number, employee ID, username), the role, the account
// status and data-access scope can never be changed here.
import { Router } from 'express';
import { profilePhotoReference } from '../services/photoFace.js';
import { db } from '../db/index.js';
import { isStaff, requireRole } from '../middleware/auth.js';
import { HttpError, bad, forbidden, newId, notFound, str } from '../util.js';
import { validateDesignation, validateEmail, validateName } from '../../../shared/validation.mjs';
import { academicChangePatch, profileComplete, resolveAcademic } from '../services/academic.js';
import { assertUnique, encryptedMobileFields, normEmail, parseMobile } from '../services/users.js';
import { poolCompare } from '../services/passwordPool.js';
import { photoOf, removePhoto, savePhoto, validatePhoto } from '../services/photos.js';
import { inScope, loadScope } from '../services/access.js';
import { audit } from '../services/audit.js';
import { NOTIFICATION_CATEGORIES, notify, notifyManagement, prefsFor } from '../services/notify.js';
import { userView } from './auth.js';

const router = Router();

router.get('/', async (req, res) => res.json({ user: await userView(req.user) }));

// PUT /api/profile { name, email, currentPassword (needed to change the email), mobileCountry,
//   mobileNumber, designation (faculty/management), branch, yearOfStudy, semester (students) }
router.put('/', async (req, res) => {
  const u = req.user;
  const b = req.body || {};
  const fields = {};
  const patch = {};
  const changed = [];
  if (b.name !== undefined) {
    const e = validateName(b.name);
    if (e) fields.name = e; else if (str(b.name, 120) !== u.name) { patch.name = str(b.name, 120); changed.push('name'); }
  }
  if (b.email !== undefined) {
    const email = normEmail(b.email);
    const e = validateEmail(email);
    if (e) fields.email = e;
    else if (email !== u.email) {
      if (typeof b.currentPassword !== 'string' || !(await poolCompare(b.currentPassword, u.passwordHash))) fields.currentPassword = 'Enter your current password to change your email address';
      else {
        try { await assertUnique({ email }, u._id); patch.email = email; changed.push('email'); } catch (err) { fields.email = err.message; }
      }
    }
  }
  if (b.mobileNumber !== undefined && b.mobileNumber !== '') {
    const m = parseMobile(b.mobileCountry, b.mobileNumber);
    if (m.error) fields[m.field] = m.error; else { Object.assign(patch, encryptedMobileFields(m)); changed.push('mobile'); }
  }
  if (isStaff(u) && b.designation !== undefined) {
    const e = validateDesignation(b.designation, { required: false });
    if (e) fields.designation = e; else if (str(b.designation, 80) !== (u.designation || '')) { patch.designation = str(b.designation, 80) || null; changed.push('designation'); }
  }
  if (u.role === 'student') {
    if (b.branch !== undefined) {
      const v = str(b.branch, 120);
      if (v && !/^[\p{L}\p{M}][\p{L}\p{M} .,&()'’/-]*$/u.test(v)) fields.branch = 'Branch may contain letters, spaces and . , & ( ) / - only';
      else if (v !== (u.branch || '')) { patch.branch = v || null; changed.push('branch'); }
    }
    if (b.yearOfStudy !== undefined && b.yearOfStudy !== '' && b.yearOfStudy !== null) {
      const y = Number(b.yearOfStudy);
      if (!Number.isInteger(y) || y < 1 || y > 6) fields.yearOfStudy = 'Year of study must be 1 to 6'; else if (y !== u.yearOfStudy) { patch.yearOfStudy = y; changed.push('yearOfStudy'); }
    }
    if (b.semester !== undefined && b.semester !== '' && b.semester !== null) {
      const sem = Number(b.semester);
      if (!Number.isInteger(sem) || sem < 1 || sem > 12) fields.semester = 'Semester must be 1 to 12'; else if (sem !== u.semester) { patch.semester = sem; changed.push('semester'); }
    }
  }
  // Anything else in the body (role, status, studentId, employeeId, accessScope…) is ignored.
  if (Object.keys(fields).length) throw bad(Object.values(fields)[0], { fields });
  if (!changed.length) return res.json({ user: await userView(u), changed });
  patch.updatedAt = new Date().toISOString();
  const updated = await db().update('users', u._id, patch);
  await audit(req, 'profile.updated', { type: 'user', id: u._id, name: updated.name }, { fields: changed });
  if (changed.includes('email')) {
    await notify({ ...u }, { category: 'security', type: 'security-email-changed', title: 'Your account email was changed', body: `The email address of your ProctorExam account was changed to ${patch.email}. If this was not you, contact your institution immediately.`, email: true });
  }
  res.json({ user: await userView(updated), changed });
});

router.put('/academic', requireRole('student'), async (req, res) => {
  if (profileComplete(req.user)) {
    throw new HttpError(409, 'Your academic details are already saved. Ask your faculty if they need to be corrected.', { code: 'PROFILE_LOCKED' });
  }
  const academic = await resolveAcademic(req.body);
  const updated = await db().update('users', req.user._id, academicChangePatch(req.user, academic, 'student (profile completion)'));
  res.json({ user: await userView(updated) });
});

router.put('/photo', async (req, res) => {
  const photo = validatePhoto(req.body?.photo);
  await savePhoto(req.user._id, photo);
  await audit(req, 'profile.photo-updated', { type: 'user', id: req.user._id, name: req.user.name });
  // Students: prepare the hall-ticket face reference from the new photo now, in the background,
  // so identity verification at exam time does not have to compute it (never blocks this request).
  if (req.user.role === 'student') profilePhotoReference(req.user._id).catch(() => {});
  res.json({ ok: true, user: await userView(req.user) });
});

router.delete('/photo', async (req, res) => {
  if (req.user.role === 'admin' && req.user.status !== 'active') throw forbidden();
  await removePhoto(req.user._id);
  await audit(req, 'profile.photo-removed', { type: 'user', id: req.user._id, name: req.user.name });
  res.json({ ok: true, user: await userView(req.user) });
});

// Who may see a person's photo: themselves; management (everyone); faculty: students they
// have access to, and other faculty; students: only themselves.
router.get('/photo/:userId', async (req, res) => {
  const id = str(req.params.userId, 64);
  const viewer = req.user;
  let allowed = id === viewer._id || viewer.role === 'management';
  if (!allowed && viewer.role === 'admin') {
    const target = await db().findOne('users', { _id: id });
    if (target && target.role !== 'student') allowed = true;
    else if (target) allowed = inScope(await loadScope(viewer), target);
  }
  if (!allowed) throw notFound('Photo');
  const data = await photoOf(id);
  if (!data) throw notFound('Photo');
  const m = /^data:([^;]+);base64,(.*)$/.exec(data);
  res.set('Cache-Control', 'private, max-age=300');
  res.type(m[1]).send(Buffer.from(m[2], 'base64'));
});

// PUT /api/profile/preferences { theme?: 'light'|'dark'|'system', notifications?: { category: bool } }
router.put('/preferences', async (req, res) => {
  const patch = {};
  const theme = req.body?.theme;
  if (theme !== undefined) {
    if (!['light', 'dark', 'system'].includes(theme)) throw bad('Theme must be light, dark or system');
    patch.theme = theme;
  }
  const n = req.body?.notifications;
  if (n && typeof n === 'object') {
    const current = prefsFor(req.user);
    const next = { ...(req.user.notificationPrefs || {}) };
    for (const [k, v] of Object.entries(n)) {
      const c = NOTIFICATION_CATEGORIES[k];
      if (!c || !(k in current)) continue; // not a category for this role
      if (c.essential) continue; // essential notifications cannot be switched off
      next[k] = Boolean(v);
    }
    patch.notificationPrefs = next;
  }
  if (!Object.keys(patch).length) throw bad('Nothing to update');
  const updated = await db().update('users', req.user._id, { ...patch, updatedAt: new Date().toISOString() });
  if (patch.notificationPrefs) await audit(req, 'profile.notification-preferences', { type: 'user', id: req.user._id, name: req.user.name }, { prefs: prefsFor(updated) });
  res.json({ user: await userView(updated) });
});

// POST /api/profile/deactivation { reason } — a request to management (the account stays
// active until management decides; exam records are always kept).
router.post('/deactivation', async (req, res) => {
  if (req.user.role === 'management') throw bad('Management accounts are deactivated by another management user.');
  const open = await db().findOne('accountRequests', { userId: req.user._id, status: 'open' });
  if (open) throw new HttpError(409, 'You already have an open deactivation request.');
  const reason = str(req.body?.reason, 1000);
  if (reason.length < 5) throw bad('Tell management briefly why (at least 5 characters)', { fields: { reason: 'Tell management briefly why (at least 5 characters)' } });
  const row = { _id: newId(), userId: req.user._id, type: 'deactivation', reason, status: 'open', createdAt: new Date().toISOString() };
  await db().insert('accountRequests', row);
  await audit(req, 'account.deactivation-requested', { type: 'user', id: req.user._id, name: req.user.name });
  await notifyManagement({ category: 'pendingFaculty', type: 'account-request', title: 'Account deactivation request', body: `${req.user.name} (${req.user.role === 'student' ? req.user.studentId : req.user.employeeId || req.user.email}) asked for their account to be deactivated.`, link: '/management/requests' });
  res.status(201).json({ ok: true, request: { createdAt: row.createdAt, status: row.status } });
});

router.delete('/deactivation', async (req, res) => {
  const open = await db().findOne('accountRequests', { userId: req.user._id, status: 'open' });
  if (!open) throw notFound('Open request');
  await db().update('accountRequests', open._id, { status: 'withdrawn', resolvedAt: new Date().toISOString(), resolvedByName: req.user.name });
  res.json({ ok: true });
});

// ---------- In-app notifications ----------
router.get('/notifications', async (req, res) => {
  const rows = await db().find('notifications', { userId: req.user._id }, { sort: { createdAt: -1 }, limit: 40 });
  res.json({ items: rows.map(({ _id, type, title, body, link, readAt, createdAt }) => ({ _id, type, title, body, link, read: Boolean(readAt), createdAt })), unread: await db().count('notifications', { userId: req.user._id, readAt: null }) });
});
router.post('/notifications/read', async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 200).map((x) => str(x, 64)) : null;
  const rows = await db().find('notifications', { userId: req.user._id, readAt: null });
  const at = new Date().toISOString();
  for (const r of rows) if (!ids || ids.includes(r._id)) await db().update('notifications', r._id, { readAt: at });
  res.json({ ok: true });
});

export default router;
