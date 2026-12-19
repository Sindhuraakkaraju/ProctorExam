import crypto from 'node:crypto';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { db, isProduction } from '../db/index.js';
import { demoAccountsBlocked, isStaff, jwtSecret, requireAuth } from '../middleware/auth.js';
import { SESSION_HOURS } from '../constants.js';
import { HttpError, bad, newId, publicUser, str } from '../util.js';
import {
  ACCOUNT_STATUS, accountStatus, createUser, findByIdentifier, hashPassword, maskMobile, normEmail, validateRegistration, verifyLogin,
} from '../services/users.js';
import { poolCompare } from '../services/passwordPool.js';
import { validateConfirmPassword, validatePassword } from '../../../shared/validation.mjs';
import { academicView, profileComplete, resolveAcademic } from '../services/academic.js';
import { describeScope } from '../services/access.js';
import { photoUpdatedAt, savePhoto, validatePhoto } from '../services/photos.js';
import { audit } from '../services/audit.js';
import { notify, notifyManagement, prefsFor } from '../services/notify.js';
import { appUrl, queueEmail } from '../services/mailer.js';

const router = Router();
const WINDOW_MS = 10 * 60 * 1000;
const RESET_MINUTES = 30;

// Simple in-memory throttles (per process). Behind a proxy set TRUST_PROXY so req.ip is real.
const loginFailures = new Map(); // `${identifier}|${ip}` -> { count, first }
const registrations = new Map(); // ip -> timestamps
const resetRequests = new Map(); // ip -> timestamps

export const registrationEnabled = () =>
  process.env.ALLOW_STUDENT_REGISTRATION ? process.env.ALLOW_STUDENT_REGISTRATION === 'true' : true;
// Rejected faculty may correct and resubmit their registration unless this is set to false.
export const facultyResubmissionAllowed = () => process.env.FACULTY_RESUBMISSION !== 'false';

const ua = (req) => str(req.headers['user-agent'], 255) || null;
const ip = (req) => (req.ip ? String(req.ip).slice(0, 64) : null);

// What the signed-in user's own browser needs to know about the account (never secrets).
export async function userView(user) {
  const photoAt = await photoUpdatedAt(user._id);
  return {
    ...publicUser(user),
    mobileMasked: maskMobile(user),
    academic: await academicView(user),
    profileComplete: profileComplete(user),
    hasPhoto: Boolean(photoAt),
    photoUpdatedAt: photoAt, // changes when the photo is replaced, so avatars reload
    notificationPrefs: prefsFor(user),
    theme: user.theme || null, // null = never chosen: the browser's saved choice stays
    ...(isStaff(user) ? { access: await describeScope(user) } : {}),
  };
}

async function issueSession(user, req) {
  const sid = newId();
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 3600 * 1000).toISOString();
  await db().insert('sessions', { _id: sid, userId: user._id, createdAt: now, expiresAt, ip: ip(req), userAgent: ua(req), lastSeenAt: now });
  const token = jwt.sign({ sub: user._id, sid, role: user.role }, jwtSecret(), { expiresIn: `${SESSION_HOURS}h` });
  return { token, user: await userView(user), expiresAt };
}

const loginEvent = (req, user, success, reason) =>
  db().insert('loginEvents', { _id: newId(), userId: user?._id || null, success, reason: reason || null, ip: ip(req), userAgent: ua(req), createdAt: new Date().toISOString() }).catch(() => {});

const PORTAL_ROLE = { student: 'student', faculty: 'admin', management: 'management' };
const PORTAL_NAME = { student: 'Student', admin: 'Faculty', management: 'Management' };

// POST /api/auth/login  { identifier, password, portal: 'student'|'faculty'|'management' }
// `identifier` may be an email address, username, student ID or employee ID (any letter case).
router.post('/login', async (req, res) => {
  const body = req.body || {};
  const raw = [body.identifier, body.username, body.email].find((v) => typeof v === 'string' && v.trim());
  const identifier = raw ? raw.trim().slice(0, 254) : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!identifier || !password) throw bad('Enter your email, username or ID and your password');
  if (password.length > 200) throw new HttpError(401, 'Incorrect email/username or password');

  const key = `${normEmail(identifier)}|${req.ip}`;
  const f = loginFailures.get(key);
  if (f && f.count >= 10 && Date.now() - f.first < WINDOW_MS) {
    throw new HttpError(429, 'Too many failed sign-in attempts. Please wait 10 minutes and try again.');
  }

  const user = await verifyLogin(identifier, password);
  if (!user) {
    const entry = f && Date.now() - f.first < WINDOW_MS ? f : { count: 0, first: Date.now() };
    entry.count += 1;
    loginFailures.set(key, entry);
    // Record the failure against the account (if it exists) for its owner's security page;
    // after 5 failures in the window the owner gets a security alert (once per window).
    const target = await findByIdentifier(identifier);
    if (target) {
      await loginEvent(req, target, false, 'wrong-password');
      if (entry.count === 5) {
        await notify(target, { category: 'security', type: 'security-failed-logins', title: 'Several failed sign-in attempts', body: `There were ${entry.count} failed sign-in attempts on your account in the last few minutes. If this was not you, change your password.`, link: '/settings/security', email: true });
      }
    }
    // Same message whether the account does not exist or the password is wrong.
    throw new HttpError(401, 'Incorrect email/username or password');
  }
  loginFailures.delete(key);
  // Status is checked only AFTER the password is verified, so it is never revealed to
  // someone who does not know the password.
  const status = accountStatus(user);
  if (status === ACCOUNT_STATUS.PENDING) throw new HttpError(403, 'Your faculty registration is awaiting approval by management. You can sign in once it has been approved.', { code: 'ACCOUNT_PENDING' });
  if (status === ACCOUNT_STATUS.REJECTED) throw new HttpError(403, `Your faculty registration was not approved.${facultyResubmissionAllowed() ? ' You can correct and resubmit it.' : ' Contact your institution.'}`, { code: 'ACCOUNT_REJECTED', resubmit: facultyResubmissionAllowed(), note: user.statusHistory?.slice(-1)[0]?.note || null });
  if (status !== ACCOUNT_STATUS.ACTIVE) throw new HttpError(403, 'This account is suspended. Contact your institution\'s management.', { code: 'ACCOUNT_DISABLED' });
  if (user.demo && demoAccountsBlocked()) { await loginEvent(req, user, false, 'demo-disabled'); throw new HttpError(403, 'Demo accounts are disabled on this server.', { code: 'DEMO_DISABLED' }); }
  // Separate Student / Faculty / Management sign-in: the chosen side must match the role
  // (checked after the password, so it reveals nothing to someone without it).
  const portal = PORTAL_ROLE[body.portal] ? body.portal : null;
  if (portal && PORTAL_ROLE[portal] !== user.role) {
    const right = Object.keys(PORTAL_ROLE).find((p) => PORTAL_ROLE[p] === user.role);
    throw new HttpError(403, `This is a ${PORTAL_NAME[user.role].toLowerCase()} account. Use ${PORTAL_NAME[user.role]} sign-in.`, { code: 'WRONG_PORTAL', portal: right });
  }
  await loginEvent(req, user, true, null);
  const now = new Date().toISOString();
  await db().update('users', user._id, { lastLoginAt: now });
  res.json(await issueSession({ ...user, lastLoginAt: now }, req));
});

// POST /api/auth/register
//   Students: { accountType: 'student', name, email, studentId, departmentId, sectionId, batchId, mobileCountry, mobileNumber, password, confirmPassword }
//   Faculty:  { accountType: 'teacher', name, email, employeeId, designation, departmentId, mobileCountry, mobileNumber, password, confirmPassword }
//   A profile photo is optional for both (faculty add theirs in Settings after approval); if one
//   is sent anyway it is validated and saved as before.
// Students are active immediately and signed in. Faculty get the faculty role in PENDING
// status: no session is issued and every API rejects them until MANAGEMENT approves the
// account. Any `role`/`status` in the body is ignored; management accounts cannot be created here.
router.post('/register', async (req, res) => {
  if (!registrationEnabled()) throw new HttpError(403, 'Self-registration is disabled. Ask your institution for an account.');
  const now = Date.now();
  const recent = (registrations.get(req.ip) || []).filter((t) => now - t < 60 * 60 * 1000);
  if (recent.length >= (isProduction() ? 10 : 200)) throw new HttpError(429, 'Too many registrations from this network. Try again later.');

  // Collect ALL field errors (account fields, academic details, photo) so the form can show them together.
  let input;
  let academic;
  let photo = null;
  const fieldErrors = {};
  try { input = validateRegistration(req.body); } catch (err) { if (!err.details?.fields) throw err; Object.assign(fieldErrors, err.details.fields); }
  const isTeacher = req.body?.accountType === 'teacher';
  try {
    academic = await resolveAcademic(req.body, { required: isTeacher ? ['departmentId'] : ['departmentId', 'sectionId', 'batchId'] });
  } catch (err) { if (!err.details?.fields) throw err; Object.assign(fieldErrors, err.details.fields); }
  if (req.body?.photo) {
    try { photo = validatePhoto(req.body.photo); } catch (err) { Object.assign(fieldErrors, err.details?.fields || { photo: err.message }); }
  }
  if (Object.keys(fieldErrors).length) throw bad(Object.values(fieldErrors)[0], { fields: fieldErrors });
  const teacher = input.accountType === 'teacher';
  const nowIso = new Date().toISOString();
  let user;
  try {
    user = await createUser(teacher ? {
      name: input.name,
      username: input.email, // faculty sign in with their email or employee ID
      email: input.email,
      employeeId: input.employeeId,
      role: 'admin',
      status: ACCOUNT_STATUS.PENDING,
      mobile: input.mobile,
      password: input.password,
      // Faculty start with no data access; management decides the scope on approval.
      extra: { registeredVia: 'self-registration', designation: input.designation, accessScope: 'assigned', departmentId: academic.departmentId, statusHistory: [{ status: ACCOUNT_STATUS.PENDING, at: nowIso, by: 'self-registration' }] },
    } : {
      name: input.name,
      username: input.studentId.toLowerCase(), // a registered student's username is their student ID
      email: input.email,
      studentId: input.studentId,
      role: 'student',
      mobile: input.mobile,
      password: input.password,
      extra: { registeredVia: 'self-registration', departmentId: academic.departmentId, sectionId: academic.sectionId, batchId: academic.batchId, profileCompletedAt: nowIso },
    });
  } catch (err) {
    if (err.status === 409 && err.details?.field === 'username') {
      throw new HttpError(409, teacher ? 'An account with this email already exists' : 'An account with this student ID already exists', { field: teacher ? 'email' : 'studentId', fields: { [teacher ? 'email' : 'studentId']: teacher ? 'An account with this email already exists' : 'An account with this student ID already exists' } });
    }
    if (err.status === 409 && err.details?.field) throw new HttpError(409, err.message, { ...err.details, fields: { [err.details.field]: err.message } });
    throw err;
  }
  if (photo) await savePhoto(user._id, photo);
  recent.push(now);
  registrations.set(req.ip, recent);
  if (teacher) {
    await audit({ ip: req.ip, user: null }, 'faculty.registered', { type: 'user', id: user._id, name: user.name, actorName: user.name }, { employeeId: user.employeeId, email: user.email });
    await notifyManagement({ category: 'pendingFaculty', type: 'faculty-pending', title: 'New faculty registration to review', body: `${user.name} (${user.employeeId}, ${input.designation}) registered and is waiting for approval.`, link: '/management/approvals', email: true });
    return res.status(201).json({
      pending: true,
      accountType: 'teacher',
      message: 'Your faculty registration has been submitted. Management must approve it before you can sign in; you will receive an email when it is decided.',
      user: publicUser(user),
    });
  }
  res.status(201).json({ ...(await issueSession(user, req)), accountType: 'student', message: 'Your student account has been created.' });
});

// POST /api/auth/resubmit — a REJECTED faculty registration is corrected and sent back to
// management (proves ownership with the account password). { identifier, password, name?, designation?, departmentId?, photo? }
router.post('/resubmit', async (req, res) => {
  if (!facultyResubmissionAllowed()) throw new HttpError(403, 'Resubmitting a rejected registration is not allowed here. Contact your institution.');
  const identifier = str(req.body?.identifier, 254);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const user = identifier && password ? await verifyLogin(identifier, password) : null;
  if (!user || user.role !== 'admin' || accountStatus(user) !== ACCOUNT_STATUS.REJECTED) throw new HttpError(401, 'Incorrect email/employee ID or password, or this registration is not awaiting resubmission.');
  const patch = {};
  const fieldErrors = {};
  const { validateDesignation, validateName } = await import('../../../shared/validation.mjs');
  if (req.body?.name !== undefined) { const e = validateName(req.body.name); if (e) fieldErrors.name = e; else patch.name = str(req.body.name, 120); }
  if (req.body?.designation !== undefined) { const e = validateDesignation(req.body.designation); if (e) fieldErrors.designation = e; else patch.designation = str(req.body.designation, 80); }
  if (req.body?.departmentId) { try { patch.departmentId = (await resolveAcademic(req.body, { required: ['departmentId'] })).departmentId; } catch (err) { Object.assign(fieldErrors, err.details?.fields || { departmentId: err.message }); } }
  let photo = null;
  if (req.body?.photo) { try { photo = validatePhoto(req.body.photo); } catch (err) { Object.assign(fieldErrors, err.details?.fields || { photo: err.message }); } }
  if (Object.keys(fieldErrors).length) throw bad(Object.values(fieldErrors)[0], { fields: fieldErrors });
  const at = new Date().toISOString();
  await db().update('users', user._id, { ...patch, status: ACCOUNT_STATUS.PENDING, statusHistory: [...(user.statusHistory || []), { status: ACCOUNT_STATUS.PENDING, at, by: 'resubmitted by the applicant' }], updatedAt: at });
  if (photo) await savePhoto(user._id, photo);
  await audit({ ip: req.ip }, 'faculty.resubmitted', { type: 'user', id: user._id, name: patch.name || user.name, actorName: user.name });
  await notifyManagement({ category: 'pendingFaculty', type: 'faculty-pending', title: 'Faculty registration resubmitted', body: `${patch.name || user.name} (${user.employeeId || user.email}) corrected and resubmitted their registration.`, link: '/management/approvals', email: true });
  res.json({ ok: true, message: 'Your registration was resubmitted for approval.' });
});

// ---------- Forgot / reset password ----------
// POST /api/auth/forgot { email } — always the same answer (never reveals whether the email
// belongs to an account). When it does, a single-use link valid for 30 minutes is emailed to
// that registered address. Only a SHA-256 hash of the token is stored.
const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
router.post('/forgot', async (req, res) => {
  const now = Date.now();
  const recent = (resetRequests.get(req.ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  if (recent.length >= 5) throw new HttpError(429, 'Too many password reset requests. Please wait 15 minutes.');
  recent.push(now);
  resetRequests.set(req.ip, recent);
  const email = normEmail(req.body?.email);
  const answer = { ok: true, message: 'If an account uses this email address, a password reset link has been sent to it. The link is valid for 30 minutes.' };
  if (!email || !email.includes('@')) throw bad('Enter the email address of your account', { fields: { email: 'Enter the email address of your account' } });
  const user = await db().findOne('users', { email });
  if (!user || ![ACCOUNT_STATUS.ACTIVE].includes(accountStatus(user)) || (user.demo && demoAccountsBlocked())) return res.json(answer);
  // At most 3 live tokens per account per hour; older unused tokens stay valid until they expire.
  const live = (await db().find('passwordResets', { userId: user._id })).filter((r) => !r.usedAt && new Date(r.createdAt).getTime() > now - 3600000);
  if (live.length >= 3) return res.json(answer);
  const token = crypto.randomBytes(32).toString('base64url');
  await db().insert('passwordResets', { _id: newId(), userId: user._id, tokenHash: tokenHash(token), expiresAt: new Date(now + RESET_MINUTES * 60000).toISOString(), usedAt: null, ip: ip(req), createdAt: new Date(now).toISOString() });
  const link = `${appUrl()}/reset-password?token=${token}`;
  await queueEmail({ userId: user._id, kind: 'password-reset', to: user.email, subject: 'Reset your ProctorExam password', paragraphs: [`Hello ${user.name},`, `Someone (hopefully you) asked to reset the password of your ProctorExam account. The link below is valid for ${RESET_MINUTES} minutes and can be used once.`, 'If you did not ask for this, ignore this email — your password stays the same.'], button: { label: 'Choose a new password', url: link } });
  // Development without SMTP: print the link to the server console (never in production).
  if (!isProduction() && !process.env.SMTP_HOST) console.log(`[mail] Email not configured — development password reset link for ${user.email}: ${link}`);
  await audit({ ip: req.ip, user: null }, 'password.reset-requested', { type: 'user', id: user._id, name: user.name, actorName: user.name });
  res.json(answer);
});

async function findReset(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const r = await db().findOne('passwordResets', { tokenHash: tokenHash(token) });
  if (!r || r.usedAt || new Date(r.expiresAt) < new Date()) return null;
  return r;
}

// GET /api/auth/reset/check?token=… → whether the link is still usable (no account details).
router.get('/reset/check', async (req, res) => res.json({ valid: Boolean(await findReset(String(req.query.token || ''))) }));

// POST /api/auth/reset { token, password, confirmPassword }
router.post('/reset', async (req, res) => {
  const r = await findReset(req.body?.token);
  if (!r) throw bad('This reset link is invalid, already used or expired. Request a new one.', { code: 'RESET_INVALID' });
  const user = await db().findOne('users', { _id: r.userId });
  if (!user) throw bad('This reset link is invalid. Request a new one.', { code: 'RESET_INVALID' });
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const pwError = validatePassword(password, { email: user.email, studentId: user.studentId || user.employeeId, username: user.username });
  const cError = validateConfirmPassword(password, req.body?.confirmPassword);
  if (pwError || cError) throw bad(pwError || cError, { fields: { ...(pwError ? { password: pwError } : {}), ...(cError ? { confirmPassword: cError } : {}) } });
  if (await poolCompare(password, user.passwordHash)) throw bad('Choose a password different from your current one', { fields: { password: 'Choose a password different from your current one' } });
  const at = new Date().toISOString();
  await db().transaction(async () => {
    await db().update('passwordResets', r._id, { usedAt: at });
    await db().update('users', user._id, { passwordHash: await hashPassword(password), passwordChangedAt: at });
    await db().removeMany('sessions', { userId: user._id }); // every device must sign in again
  });
  // Other outstanding links for this account stop working too.
  for (const other of await db().find('passwordResets', { userId: user._id })) if (!other.usedAt) await db().update('passwordResets', other._id, { usedAt: at });
  await notify(user, { category: 'security', type: 'security-password-reset', title: 'Your password was reset', body: 'The password of your ProctorExam account was reset using an emailed link, and all devices were signed out. If this was not you, contact your institution immediately.', link: '/settings/security', email: true });
  await audit({ ip: req.ip, user: null }, 'password.reset', { type: 'user', id: user._id, name: user.name, actorName: user.name });
  res.json({ ok: true, message: 'Your password has been changed. Sign in with the new password.' });
});

// ---------- Signed-in account ----------
router.get('/me', requireAuth, async (req, res) => res.json({ user: await userView(req.user) }));

router.post('/logout', requireAuth, async (req, res) => {
  await db().remove('sessions', req.sessionId);
  res.json({ ok: true });
});

// POST /api/auth/change-password { currentPassword, newPassword, confirmPassword, signOutOthers }
router.post('/change-password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body || {};
  const u = req.user;
  const fields = {};
  if (typeof currentPassword !== 'string' || !currentPassword) fields.currentPassword = 'Enter your current password';
  const pwError = validatePassword(newPassword, { email: u.email, studentId: u.studentId || u.employeeId, username: u.username });
  if (pwError) fields.newPassword = pwError;
  const cError = validateConfirmPassword(newPassword, confirmPassword);
  if (cError) fields.confirmPassword = cError;
  if (Object.keys(fields).length) throw bad(Object.values(fields)[0], { fields });
  if (!(await poolCompare(currentPassword, u.passwordHash))) {
    await loginEvent(req, u, false, 'change-password-wrong-current');
    throw bad('Your current password is incorrect', { fields: { currentPassword: 'Your current password is incorrect' } });
  }
  if (await poolCompare(newPassword, u.passwordHash)) throw bad('The new password must be different from your current password', { fields: { newPassword: 'The new password must be different from your current password' } });
  const at = new Date().toISOString();
  await db().update('users', u._id, { passwordHash: await hashPassword(newPassword), passwordChangedAt: at });
  // By default every OTHER device is signed out; this session stays signed in.
  let signedOut = 0;
  if (req.body?.signOutOthers !== false) {
    const others = (await db().find('sessions', { userId: u._id })).filter((s) => s._id !== req.sessionId);
    for (const s of others) await db().remove('sessions', s._id);
    signedOut = others.length;
  }
  await notify(u, { category: 'security', type: 'security-password-changed', title: 'Your password was changed', body: 'The password of your ProctorExam account was just changed. If this was not you, reset it immediately and contact your institution.', link: '/settings/security', email: true });
  await audit(req, 'password.changed', { type: 'user', id: u._id, name: u.name }, { otherSessionsSignedOut: signedOut });
  res.json({ ok: true, signedOut, message: signedOut ? `Password changed. ${signedOut} other device${signedOut === 1 ? '' : 's'} signed out.` : 'Password changed.' });
});

// GET /api/auth/sessions — this account's active sessions (current one marked).
router.get('/sessions', requireAuth, async (req, res) => {
  const now = new Date();
  const rows = (await db().find('sessions', { userId: req.user._id }, { sort: { createdAt: -1 } })).filter((s) => new Date(s.expiresAt) > now);
  res.json(rows.map((s) => ({ _id: s._id, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt || s.createdAt, expiresAt: s.expiresAt, ip: s.ip || null, userAgent: s.userAgent || null, current: s._id === req.sessionId })));
});

router.delete('/sessions/:id', requireAuth, async (req, res) => {
  const s = await db().findOne('sessions', { _id: str(req.params.id, 64) });
  if (!s || s.userId !== req.user._id) throw new HttpError(404, 'Session not found');
  await db().remove('sessions', s._id);
  await audit(req, 'session.revoked', { type: 'session', id: s._id, name: req.user.name });
  res.json({ ok: true, current: s._id === req.sessionId });
});

// POST /api/auth/logout-all { keepCurrent } — sign out every device.
router.post('/logout-all', requireAuth, async (req, res) => {
  const keep = req.body?.keepCurrent === true;
  const rows = (await db().find('sessions', { userId: req.user._id })).filter((s) => !keep || s._id !== req.sessionId);
  for (const s of rows) await db().remove('sessions', s._id);
  await audit(req, 'session.logout-all', { type: 'user', id: req.user._id, name: req.user.name }, { sessions: rows.length, keptCurrent: keep });
  res.json({ ok: true, signedOut: rows.length });
});

// GET /api/auth/activity — recent sign-ins and security alerts for this account.
router.get('/activity', requireAuth, async (req, res) => {
  const events = await db().find('loginEvents', { userId: req.user._id }, { sort: { createdAt: -1 }, limit: 30 });
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const recentFails = events.filter((e) => !e.success && e.createdAt >= since).length;
  const alerts = [];
  if (recentFails) alerts.push({ level: recentFails >= 5 ? 'high' : 'medium', text: `${recentFails} failed sign-in attempt${recentFails === 1 ? '' : 's'} in the last 30 days.` });
  const ips = new Set(events.filter((e) => e.success).map((e) => e.ip).filter(Boolean));
  if (ips.size > 3) alerts.push({ level: 'low', text: `Signed in from ${ips.size} different network addresses recently. Review your active sessions.` });
  if (!req.user.passwordChangedAt || new Date(req.user.passwordChangedAt) < new Date(Date.now() - 365 * 86400000)) alerts.push({ level: 'low', text: 'Your password has not been changed for over a year.' });
  const pending = await db().findOne('accountRequests', { userId: req.user._id, status: 'open' });
  res.json({
    logins: events.map((e) => ({ at: e.createdAt, success: Boolean(e.success), reason: e.reason || null, ip: e.ip, userAgent: e.userAgent })),
    alerts,
    passwordChangedAt: req.user.passwordChangedAt || null,
    deactivationRequest: pending ? { createdAt: pending.createdAt, status: pending.status } : null,
  });
});

export default router;
