// Faculty account administration, used by MANAGEMENT only (routes/management.js and the
// older /api/users/faculty endpoints). Every decision is stored in the account's
// statusHistory and in the audit log, and the faculty member is notified.
import { db } from '../db/index.js';
import { HttpError, bad, newId, str } from '../util.js';
import { ACCOUNT_STATUS, accountStatus, maskMobile } from './users.js';
import { academicView, resolveAcademic } from './academic.js';
import { describeScope } from './access.js';
import { hasPhoto } from './photos.js';
import { audit } from './audit.js';
import { notify } from './notify.js';
import { invalidateTemplates } from './faceRecognition.js';

export async function facultyView(u, { detail = false } = {}) {
  const enrol = await db().findOne('faceEnrollments', { userId: u._id });
  const base = {
    _id: u._id, name: u.name, username: u.username, email: u.email || null, employeeId: u.employeeId || null, designation: u.designation || null,
    status: accountStatus(u), role: u.role, demo: Boolean(u.demo),
    homeDepartment: (await academicView(u))?.departmentName || null, homeDepartmentId: u.departmentId || null,
    access: await describeScope(u),
    hasPhoto: await hasPhoto(u._id),
    biometric: enrol ? enrol.status : 'not-enrolled',
    mobileMasked: maskMobile(u), registeredVia: u.registeredVia || 'administrator', createdAt: u.createdAt,
    approvedBy: u.approvedBy || null, approvedAt: u.approvedAt || null, lastLoginAt: u.lastLoginAt || null,
    statusHistory: u.statusHistory || [],
    examsCreated: await db().count('exams', { createdBy: u._id }),
  };
  if (!detail) return base;
  const [logins, actions] = await Promise.all([
    db().find('loginEvents', { userId: u._id }, { sort: { createdAt: -1 }, limit: 15 }),
    db().find('auditLogs', { $or: [{ actorId: u._id }, { targetId: u._id }] }, { sort: { createdAt: -1 }, limit: 40 }),
  ]);
  const exams = await db().find('exams', { createdBy: u._id }, { sort: { createdAt: -1 }, limit: 20 });
  return {
    ...base,
    activity: {
      logins: logins.map((e) => ({ at: e.createdAt, success: Boolean(e.success), ip: e.ip })),
      exams: exams.map((e) => ({ _id: e._id, title: e.title, status: e.status, createdAt: e.createdAt })),
      reviews: await db().count('auditLogs', { actorId: u._id, action: 'attempt.reviewed' }),
      log: actions.map((a) => ({ at: a.createdAt, action: a.action, actor: a.actorName, target: a.targetName, details: a.details })),
    },
  };
}

// Validates { accessScope: 'all' | 'assigned', assignments: [{ departmentId, sectionId? }] }.
export async function validateAccess(body) {
  const accessScope = body?.accessScope === 'all' ? 'all' : body?.accessScope === 'assigned' ? 'assigned' : null;
  if (!accessScope) throw bad('Choose the data access: all departments, or assigned departments/sections', { fields: { accessScope: 'Choose an access level' } });
  const assignments = [];
  if (accessScope === 'assigned') {
    const list = Array.isArray(body.assignments) ? body.assignments.slice(0, 100) : [];
    if (!list.length) throw bad('Assign at least one department (or section)', { fields: { assignments: 'Assign at least one department' } });
    for (const a of list) {
      const r = await resolveAcademic(a, { required: ['departmentId'] });
      if (!assignments.some((x) => x.departmentId === r.departmentId && x.sectionId === r.sectionId)) assignments.push({ departmentId: r.departmentId, sectionId: r.sectionId });
    }
  }
  return { accessScope, assignments };
}

export async function saveAccess(target, access, by) {
  await db().transaction(async () => {
    await db().removeMany('facultyAssignments', { facultyId: target._id });
    const at = new Date().toISOString();
    for (const a of access.assignments) await db().insert('facultyAssignments', { _id: newId(), facultyId: target._id, departmentId: a.departmentId, sectionId: a.sectionId, assignedBy: by.name, assignedAt: at });
    await db().update('users', target._id, { accessScope: access.accessScope, updatedAt: at });
  });
}

// action: approve | reject | suspend (= disable) | reactivate (= enable) | revoke | set-access
const TRANSITIONS = {
  approve: [[ACCOUNT_STATUS.PENDING, ACCOUNT_STATUS.REJECTED], ACCOUNT_STATUS.ACTIVE],
  reject: [[ACCOUNT_STATUS.PENDING], ACCOUNT_STATUS.REJECTED],
  suspend: [[ACCOUNT_STATUS.ACTIVE], ACCOUNT_STATUS.DISABLED],
  reactivate: [[ACCOUNT_STATUS.DISABLED], ACCOUNT_STATUS.ACTIVE],
};
const ALIASES = { disable: 'suspend', enable: 'reactivate' };

export async function applyFacultyAction(req, targetId, body = {}) {
  const target = await db().findOne('users', { _id: str(targetId, 64), role: 'admin' });
  if (!target) throw new HttpError(404, 'Faculty account not found');
  if (target._id === req.user._id) throw new HttpError(400, 'You cannot change your own account.');
  const action = ALIASES[str(body.action, 20)] || str(body.action, 20);
  const note = str(body.note, 500) || undefined;
  const from = accountStatus(target);
  const at = new Date().toISOString();

  if (action === 'set-access' || action === 'revoke') {
    // revoke: keep the account but remove all data access and sign it out everywhere.
    const access = action === 'revoke' ? { accessScope: 'assigned', assignments: [] } : await validateAccess(body);
    await saveAccess(target, access, req.user);
    await db().removeMany('sessions', { userId: target._id }); // new scope applies from the next sign-in
    await audit(req, action === 'revoke' ? 'faculty.access-revoked' : 'faculty.access-changed', { type: 'user', id: target._id, name: target.name }, { accessScope: access.accessScope, assignments: access.assignments.length, note });
    if (action === 'revoke') await notify(target, { category: 'facultyRegistration', type: 'faculty-access-revoked', title: 'Your data access was revoked', body: `Management removed your access to student data${note ? `: ${note}` : '.'} Contact management if you think this is a mistake.`, email: true });
    return facultyView(await db().findOne('users', { _id: target._id }));
  }
  if (!TRANSITIONS[action]) throw bad('Action must be approve, reject, suspend, reactivate, revoke or set-access');
  const [allowedFrom, to] = TRANSITIONS[action];
  if (!allowedFrom.includes(from)) throw new HttpError(409, `Cannot ${action} an account that is ${from}.`);
  if (action === 'reject' && !note) throw bad('Give a reason for the rejection (the applicant sees it)', { fields: { note: 'Give a reason for the rejection' } });
  const entry = { status: to, at, by: req.user.name, byId: req.user._id, action, note };
  const patch = { status: to, statusHistory: [...(target.statusHistory || []), entry], updatedAt: at };
  // Approval must say what the new faculty member may see (no silent all-department access).
  const access = action === 'approve' ? await validateAccess(body) : null;
  if (action === 'approve') Object.assign(patch, { approvedBy: req.user.name, approvedById: req.user._id, approvedAt: at });
  await db().transaction(async () => {
    await db().update('users', target._id, patch);
    if (access) await saveAccess(target, access, req.user);
  });
  if (to !== ACCOUNT_STATUS.ACTIVE) {
    await db().removeMany('sessions', { userId: target._id }); // sign them out everywhere
    invalidateTemplates(); // a suspended member is no longer recognised as authorized faculty
  }
  await audit(req, `faculty.${action}`, { type: 'user', id: target._id, name: target.name }, { from, to, note, ...(access ? { accessScope: access.accessScope, assignments: access.assignments.length } : {}) });
  const updated = await db().findOne('users', { _id: target._id });
  const messages = {
    approve: ['Your faculty account was approved', `Management approved your ProctorExam faculty account${note ? ` (${note})` : ''}. You can now sign in on the Faculty side.`, '/login?portal=faculty'],
    reject: ['Your faculty registration was not approved', `Reason: ${note}. ${process.env.FACULTY_RESUBMISSION === 'false' ? 'Contact your institution for help.' : 'You can correct the details and resubmit the registration from the sign-in page.'}`, '/login?portal=faculty'],
    suspend: ['Your faculty account was suspended', `Management suspended your account${note ? `: ${note}` : '.'} Contact management for details.`, null],
    reactivate: ['Your faculty account was reactivated', 'Management reactivated your account. You can sign in again.', '/login?portal=faculty'],
  };
  const [title, text, link] = messages[action];
  await notify(updated, { category: 'facultyRegistration', type: `faculty-${action}`, title, body: text, link, email: true });
  return facultyView(updated);
}
