// Candidate management (faculty only).
import { Router } from 'express';
import { db } from '../db/index.js';
import { requireManagement, requireRole } from '../middleware/auth.js';
import { applyFacultyAction, facultyView } from '../services/facultyAdmin.js';
import { audit } from '../services/audit.js';
import { HttpError, bad, newId, notFound, pct, publicUser, round2, str } from '../util.js';
import { validateEmail, validateName, validateStudentId } from '../../../shared/validation.mjs';
import { createUser, normEmail, normStudentId, validatePassword } from '../services/users.js';
import { studentAnalytics } from '../services/analytics.js';
import { academicChangePatch, academicView, resolveAcademic } from '../services/academic.js';
import { assertInScope, inScope, isAllAccess, scopeClause, scopeOf } from '../services/access.js';

const router = Router();
router.use(requireRole('admin'));

const names = async () => {
  const [deps, secs, bats] = await Promise.all([db().find('departments'), db().find('sections'), db().find('batches')]);
  const m = (list, f) => Object.fromEntries(list.map((x) => [x._id, x[f]]));
  return { dep: m(deps, 'code'), depName: m(deps, 'name'), sec: m(secs, 'name'), bat: m(bats, 'label') };
};

// Candidates visible to this faculty member (scope: current department/section).
// Filters: departmentId, sectionId, batchId, q (name / student ID / email), profile=incomplete.
router.get('/', async (req, res) => {
  const scope = await scopeOf(req);
  const f = { role: 'student', ...scopeClause(scope) };
  for (const k of ['departmentId', 'sectionId', 'batchId']) if (req.query[k]) f[k] = String(req.query[k]);
  const q = str(req.query.q, 80);
  if (q) f.$and = [{ $or: [{ name: { $like: q } }, { studentId: { $like: q } }, { email: { $like: q } }] }];
  const students = await db().find('users', f, { sort: { studentId: 1 } });
  const ids = students.map((s) => s._id);
  const attempts = ids.length ? await db().find('attempts', { status: 'submitted', studentId: { $in: ids }, ...scopeClause(scope) }) : [];
  const n = await names();
  res.json(
    students
      .filter((s) => req.query.profile !== 'incomplete' || !(s.departmentId && s.sectionId && s.batchId))
      .map((s) => {
        const mine = attempts.filter((a) => a.studentId === s._id);
        const correct = mine.reduce((x, a) => x + a.correctCount, 0);
        const attempted = mine.reduce((x, a) => x + a.correctCount + a.incorrectCount, 0);
        return {
          ...publicUser(s),
          department: n.dep[s.departmentId] || null, departmentName: n.depName[s.departmentId] || null, section: n.sec[s.sectionId] || null, batch: n.bat[s.batchId] || null,
          profileComplete: Boolean(s.departmentId && s.sectionId && s.batchId),
          completedExams: mine.length,
          averageScore: mine.length ? round2(mine.reduce((x, a) => x + a.percentage, 0) / mine.length) : null,
          accuracy: attempted ? pct(correct, attempted) : null,
          violations: mine.reduce((x, a) => x + (a.violationCount || 0), 0),
          lastActivity: mine.map((a) => a.submittedAt).sort().pop() || null,
        };
      })
  );
});

// Faculty-created candidate accounts (always role "student"). Email is optional here.
router.post('/', async (req, res) => {
  const name = str(req.body?.name, 120);
  const studentId = normStudentId(req.body?.studentId);
  const email = normEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const fieldError = validateName(name) || validateStudentId(studentId) || (email ? validateEmail(email) : null);
  if (fieldError) throw bad(fieldError);
  const pwError = validatePassword(password, { email, studentId });
  if (pwError) throw bad(pwError);
  // Academic details are optional here (the student completes them at first sign-in), but
  // faculty with assigned access may only create students in their own departments/sections.
  const scope = await scopeOf(req);
  const academic = await resolveAcademic(req.body, { required: scope ? ['departmentId', 'sectionId', 'batchId'] : [] });
  if (scope) assertInScope(scope, academic);
  const now = new Date().toISOString();
  const extra = academic.departmentId && academic.sectionId && academic.batchId
    ? { departmentId: academic.departmentId, sectionId: academic.sectionId, batchId: academic.batchId, profileCompletedAt: now, createdByFaculty: req.user._id }
    : { createdByFaculty: req.user._id };
  const user = await createUser({ name, username: studentId.toLowerCase(), email, studentId, role: 'student', password, extra });
  await audit(req, 'student.created', { type: 'user', id: user._id, name: user.name }, { studentId: user.studentId });
  res.status(201).json(publicUser(user));
});

// ---------- Faculty accounts and approval (MANAGEMENT only) ----------
// Kept for older clients; the management console uses /api/management/faculty.
router.get('/faculty', requireManagement, async (_req, res) => {
  const faculty = await db().find('users', { role: 'admin' }, { sort: { createdAt: -1 } });
  res.json(await Promise.all(faculty.map((u) => facultyView(u))));
});

// PATCH /api/users/faculty/:id  { action: 'approve' | 'reject' | 'suspend' | 'reactivate' | 'revoke' | 'set-access', note?, accessScope?, assignments? }
router.patch('/faculty/:id', requireManagement, async (req, res) => {
  res.json(await applyFacultyAction(req, req.params.id, req.body));
});

// A student is visible to scoped faculty if their CURRENT class is in scope, or if any of
// their attempts was taken while in a class that is in scope (historical results).
async function visibleStudent(req) {
  const user = await db().findOne('users', { _id: req.params.id, role: 'student' });
  if (!user) throw notFound('Candidate');
  const scope = await scopeOf(req);
  if (scope && !inScope(scope, user) && !(await db().count('attempts', { studentId: user._id, ...scopeClause(scope) }))) throw notFound('Candidate');
  return { user, scope };
}

router.get('/:id', async (req, res) => {
  const { user, scope } = await visibleStudent(req);
  const n = await names();
  res.json({
    user: { ...publicUser(user), profileComplete: Boolean(user.departmentId && user.sectionId && user.batchId) },
    academic: await academicView(user),
    academicHistory: (user.academicHistory || []).map((h) => ({ ...h, department: n.dep[h.departmentId] || null, section: n.sec[h.sectionId] || null, batch: n.bat[h.batchId] || null })),
    analytics: await studentAnalytics(user._id, scopeClause(scope)),
    scoped: Boolean(scope),
  });
});

// Faculty correct a student's department/section/batch (kept in academicHistory). Scoped
// faculty can only move students within their own scope.
router.patch('/:id/academic', async (req, res) => {
  const { user, scope } = await visibleStudent(req);
  const academic = await resolveAcademic(req.body);
  if (scope) { assertInScope(scope, user); assertInScope(scope, academic); }
  const updated = await db().update('users', user._id, academicChangePatch(user, academic, req.user.name));
  await audit(req, 'student.academic-changed', { type: 'user', id: user._id, name: user.name }, { departmentId: academic.departmentId, sectionId: academic.sectionId, batchId: academic.batchId });
  res.json({ user: publicUser(updated), academic: await academicView(updated) });
});

router.delete('/:id', async (req, res) => {
  const { user, scope } = await visibleStudent(req);
  if (scope && !inScope(scope, user)) throw notFound('Candidate');
  const attempts = await db().count('attempts', { studentId: user._id });
  if (attempts > 0) throw new HttpError(409, `This candidate has ${attempts} exam attempt(s). Records are kept for audit, so the account cannot be deleted.`);
  await db().removeMany('sessions', { userId: user._id });
  await db().remove('users', user._id);
  await audit(req, 'student.deleted', { type: 'user', id: user._id, name: user.name }, { studentId: user.studentId });
  res.json({ ok: true });
});

export { isAllAccess };
export default router;
