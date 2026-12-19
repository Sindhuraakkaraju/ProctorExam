// Faculty data-access scope (server-side; every results/analytics/proctoring/candidate
// endpoint uses this).
//   accessScope "all"      → every department (administrators). Faculty who existed before
//                             scoping was introduced were given "all" by migration 02, so
//                             nobody lost access they already had.
//   accessScope "assigned" → only students/attempts in the departments (optionally sections)
//                             listed in faculty_assignments. No assignments = no student data.
// Attempts are matched on their own department/section SNAPSHOT, so historical results stay
// visible to the faculty of the class the student was in when they took the exam. Attempts
// with no academic details (from before this feature) are visible to "all" access only.
import { db } from '../db/index.js';
import { forbidden } from '../util.js';

export const isAllAccess = (user) => user?.role === 'management' || (user?.role === 'admin' && (user.accessScope === 'all' || !user.accessScope));

export async function loadScope(user) {
  if (isAllAccess(user)) return null; // unrestricted
  const assignments = user?.role === 'admin' ? await db().find('facultyAssignments', { facultyId: user._id }) : [];
  return { assignments: assignments.map((a) => ({ departmentId: a.departmentId, sectionId: a.sectionId || null })) };
}

// Cached per request.
export async function scopeOf(req) {
  if (req._scope === undefined) req._scope = await loadScope(req.user);
  return req._scope;
}

// Filter clause for records that carry departmentId/sectionId (attempts, users).
export function scopeClause(scope) {
  if (!scope) return {};
  return { $or: scope.assignments.map((a) => (a.sectionId ? { departmentId: a.departmentId, sectionId: a.sectionId } : { departmentId: a.departmentId })) };
}

export function inScope(scope, rec) {
  if (!scope) return true;
  if (!rec?.departmentId) return false;
  return scope.assignments.some((a) => a.departmentId === rec.departmentId && (!a.sectionId || a.sectionId === rec.sectionId));
}

export function assertInScope(scope, rec) {
  if (!inScope(scope, rec)) throw forbidden();
}

export const requireAllAccess = (req, _res, next) => {
  if (!isAllAccess(req.user)) throw forbidden();
  next();
};

export async function describeScope(user) {
  const scope = await loadScope(user);
  if (!scope) return { accessScope: 'all', assignments: [] };
  const deps = Object.fromEntries((await db().find('departments')).map((d) => [d._id, d]));
  const secs = Object.fromEntries((await db().find('sections')).map((s) => [s._id, s]));
  return {
    accessScope: 'assigned',
    assignments: scope.assignments.map((a) => ({ ...a, departmentCode: deps[a.departmentId]?.code, departmentName: deps[a.departmentId]?.name, sectionName: a.sectionId ? secs[a.sectionId]?.name : null })),
  };
}
