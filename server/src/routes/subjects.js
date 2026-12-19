// Subject catalogue (departments → specializations → subjects) and faculty subject assignments.
//
//   GET  /api/subjects/catalogue            staff: departments with specializations and subjects
//                                           (+ how many faculty teach each subject)
//   GET  /api/subjects/mine                 faculty: the subjects assigned to them (exam creation);
//                                           management: every active subject
//   GET  /api/subjects/:id/faculty          staff: faculty assigned to one subject
//   POST/PATCH specializations | subjects   MANAGEMENT only
//   GET  /api/subjects/faculty              MANAGEMENT: faculty with department, specialization, subjects
//                                           (filters: departmentId, specializationId, subjectId, q, status)
//   PUT  /api/subjects/faculty/:id          MANAGEMENT: set a faculty member's department,
//                                           specialization and subject list
//   DELETE /api/subjects/faculty/:id/subjects/:subjectId   MANAGEMENT: remove one assignment
//
// Faculty can read but never change assignments (their own or anyone else's). Departments are
// added with the existing academic-structure API. Entries are deactivated, never deleted.
import { Router } from 'express';
import { db } from '../db/index.js';
import { isManagement, requireManagement, requireRole } from '../middleware/auth.js';
import { audit } from '../services/audit.js';
import { accountStatus } from '../services/users.js';
import { nameKey } from '../config/subjectCatalogue.js';
import { HttpError, bad, newId, notFound, str } from '../util.js';

const router = Router();
const staff = requireRole('admin'); // faculty and management

const bySort = (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || String(a.name).localeCompare(String(b.name));
const subjectView = (s, deps, specs, count) => ({
  _id: s._id, code: s.code, name: s.name, description: s.description || '', active: s.active !== false,
  departmentId: s.departmentId, departmentCode: deps[s.departmentId]?.code, departmentName: deps[s.departmentId]?.name,
  specializationId: s.specializationId || null, specializationName: specs[s.specializationId]?.name || null,
  ...(count !== undefined ? { facultyCount: count } : {}),
});
async function lookups() {
  const [departments, specializations] = await Promise.all([db().find('departments'), db().find('specializations')]);
  return { deps: Object.fromEntries(departments.map((d) => [d._id, d])), specs: Object.fromEntries(specializations.map((x) => [x._id, x])), departments, specializations };
}

router.get('/catalogue', staff, async (req, res) => {
  const includeInactive = req.query.includeInactive === 'true';
  const { departments, specializations, deps, specs } = await lookups();
  const subjects = await db().find('subjects');
  const counts = {};
  for (const a of await db().find('facultySubjects')) counts[a.subjectId] = (counts[a.subjectId] || 0) + 1;
  const live = (x) => includeInactive || x.active !== false;
  res.json({
    departments: departments.filter(live).sort(bySort).map((d) => ({
      _id: d._id, code: d.code, name: d.name, active: d.active !== false,
      specializations: specializations.filter((x) => x.departmentId === d._id && live(x)).sort(bySort).map((x) => ({ _id: x._id, name: x.name, active: x.active !== false })),
      subjects: subjects.filter((x) => x.departmentId === d._id && live(x)).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })).map((x) => subjectView(x, deps, specs, counts[x._id] || 0)),
    })),
    totals: { departments: departments.filter(live).length, specializations: specializations.filter(live).length, subjects: subjects.filter(live).length, assignments: Object.values(counts).reduce((a, b) => a + b, 0) },
  });
});

// Subjects the signed-in staff member may create exams for.
export async function authorizedSubjects(user) {
  const { deps, specs } = await lookups();
  if (isManagement(user)) return (await db().find('subjects')).filter((x) => x.active !== false).map((x) => subjectView(x, deps, specs));
  const ids = (await db().find('facultySubjects', { facultyId: user._id })).map((a) => a.subjectId);
  if (!ids.length) return [];
  return (await db().find('subjects', { _id: { $in: ids } })).filter((x) => x.active !== false).sort((a, b) => a.name.localeCompare(b.name)).map((x) => subjectView(x, deps, specs));
}

router.get('/mine', staff, async (req, res) => {
  res.json({ scope: isManagement(req.user) ? 'all' : 'assigned', subjects: await authorizedSubjects(req.user) });
});

// GET /api/subjects/student — the signed-in STUDENT's department and its active subjects,
// with how many published exams each subject has for the student (department rule applied).
// The department is read from the student's account on every request, so a change made by
// authorized staff shows immediately. Students cannot choose another department here.
router.get('/student', requireRole('student'), async (req, res) => {
  const depId = req.user.departmentId || null;
  const dep = depId ? await db().findOne('departments', { _id: depId }) : null;
  if (!dep) return res.json({ department: null, subjects: [] });
  const [subjects, specializations, exams] = await Promise.all([
    db().find('subjects', { departmentId: dep._id }),
    db().find('specializations', { departmentId: dep._id }),
    db().find('exams', { status: 'published', departmentId: dep._id }),
  ]);
  const specName = Object.fromEntries(specializations.map((x) => [x._id, x.name]));
  const examCount = {};
  for (const e of exams) if (e.subjectId) examCount[e.subjectId] = (examCount[e.subjectId] || 0) + 1;
  res.json({
    department: { _id: dep._id, code: dep.code, name: dep.name },
    subjects: subjects.filter((x) => x.active !== false)
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
      .map((x) => ({ _id: x._id, code: x.code, name: x.name, specializationName: specName[x.specializationId] || null, examCount: examCount[x._id] || 0 })),
  });
});

router.get('/:id/faculty', staff, async (req, res) => {
  const s = await db().findOne('subjects', { _id: str(req.params.id, 64) });
  if (!s) throw notFound('Subject');
  const rows = await db().find('facultySubjects', { subjectId: s._id });
  const users = rows.length ? await db().find('users', { _id: { $in: rows.map((r) => r.facultyId) } }) : [];
  res.json({ subject: { _id: s._id, code: s.code, name: s.name }, faculty: users.map((u) => ({ _id: u._id, name: u.name, employeeId: u.employeeId || null, designation: u.designation || null, status: accountStatus(u) })) });
});

// ---------------- management: catalogue ----------------
const dup = (what) => new HttpError(409, `${what} already exists`);

router.post('/specializations', requireManagement, async (req, res) => {
  const dep = await db().findOne('departments', { _id: str(req.body?.departmentId, 64) });
  if (!dep) throw bad('Choose a department', { fields: { departmentId: 'Choose a department' } });
  const name = str(req.body?.name, 160);
  if (name.length < 2) throw bad('Enter the specialization name', { fields: { name: 'Enter the specialization name' } });
  if (await db().findOne('specializations', { departmentId: dep._id, nameKey: nameKey(name) })) throw dup(`The specialization "${name}" in ${dep.code}`);
  const now = new Date().toISOString();
  const doc = { _id: newId(), departmentId: dep._id, name, nameKey: nameKey(name), active: true, sortOrder: await db().count('specializations', { departmentId: dep._id }), createdAt: now, updatedAt: now };
  await db().insert('specializations', doc).catch((e) => { if (e?.duplicateKey) throw dup('This specialization'); throw e; });
  await audit(req, 'catalogue.specialization.created', { type: 'specialization', id: doc._id, name }, { department: dep.code });
  res.status(201).json(doc);
});

router.patch('/specializations/:id', requireManagement, async (req, res) => {
  const sp = await db().findOne('specializations', { _id: str(req.params.id, 64) });
  if (!sp) throw notFound('Specialization');
  const patch = { updatedAt: new Date().toISOString() };
  if (req.body?.name !== undefined) {
    const name = str(req.body.name, 160);
    if (name.length < 2) throw bad('Enter the specialization name');
    const other = await db().findOne('specializations', { departmentId: sp.departmentId, nameKey: nameKey(name) });
    if (other && other._id !== sp._id) throw dup(`The specialization "${name}"`);
    Object.assign(patch, { name, nameKey: nameKey(name) });
  }
  if (req.body?.active !== undefined) patch.active = req.body.active === true;
  const saved = await db().update('specializations', sp._id, patch);
  await audit(req, 'catalogue.specialization.updated', { type: 'specialization', id: sp._id, name: saved.name }, patch);
  res.json(saved);
});

async function cleanSubject(body, current = null) {
  const departmentId = body?.departmentId !== undefined ? str(body.departmentId, 64) : current?.departmentId;
  const dep = departmentId ? await db().findOne('departments', { _id: departmentId }) : null;
  if (!dep) throw bad('Choose a department', { fields: { departmentId: 'Choose a department' } });
  const name = body?.name !== undefined ? str(body.name, 160) : current?.name;
  if (!name || name.length < 2) throw bad('Enter the subject name', { fields: { name: 'Enter the subject name' } });
  let specializationId = body?.specializationId !== undefined ? (str(body.specializationId, 64) || null) : (current?.specializationId || null);
  if (specializationId) {
    const sp = await db().findOne('specializations', { _id: specializationId });
    if (!sp || sp.departmentId !== dep._id) throw bad('Choose a specialization of the same department', { fields: { specializationId: 'Not a specialization of this department' } });
  } else specializationId = null;
  let code = body?.code !== undefined ? str(body.code, 24).toUpperCase() : current?.code;
  if (!code) { // next free code in the department, e.g. CSE-41
    const used = new Set((await db().find('subjects')).map((x) => x.code));
    let n = (await db().count('subjects', { departmentId: dep._id })) + 1;
    do { code = `${dep.code}-${String(n).padStart(2, '0')}`; n += 1; } while (used.has(code));
  }
  if (!/^[A-Z0-9][A-Z0-9-]{1,23}$/.test(code)) throw bad('Subject code: 2–24 capital letters, digits or hyphens', { fields: { code: 'Use capital letters, digits or hyphens' } });
  const byName = await db().findOne('subjects', { departmentId: dep._id, nameKey: nameKey(name) });
  if (byName && byName._id !== current?._id) throw new HttpError(409, `${dep.code} already has the subject "${byName.name}" (${byName.code})`, { fields: { name: 'This subject already exists in the department' } });
  const byCode = await db().findOne('subjects', { code });
  if (byCode && byCode._id !== current?._id) throw new HttpError(409, `Subject code ${code} is already used by "${byCode.name}"`, { fields: { code: 'This code is already used' } });
  return { departmentId: dep._id, specializationId, code, name, nameKey: nameKey(name), description: body?.description !== undefined ? str(body.description, 500) : (current?.description || '') };
}

router.post('/subjects', requireManagement, async (req, res) => {
  const fields = await cleanSubject(req.body);
  const now = new Date().toISOString();
  const doc = { _id: newId(), ...fields, active: true, createdBy: req.user.name, createdAt: now, updatedAt: now };
  await db().insert('subjects', doc).catch((e) => { if (e?.duplicateKey) throw dup('This subject'); throw e; });
  await audit(req, 'catalogue.subject.created', { type: 'subject', id: doc._id, name: doc.name }, { code: doc.code });
  const { deps, specs } = await lookups();
  res.status(201).json(subjectView(doc, deps, specs, 0));
});

router.patch('/subjects/:id', requireManagement, async (req, res) => {
  const cur = await db().findOne('subjects', { _id: str(req.params.id, 64) });
  if (!cur) throw notFound('Subject');
  const patch = { updatedAt: new Date().toISOString() };
  if (['name', 'code', 'departmentId', 'specializationId', 'description'].some((k) => req.body?.[k] !== undefined)) {
    const fields = await cleanSubject(req.body, cur);
    if (fields.departmentId !== cur.departmentId && (await db().count('exams', { subjectId: cur._id })) > 0) throw new HttpError(409, 'Exams already use this subject, so it cannot move to another department. Create a new subject instead.');
    Object.assign(patch, fields);
  }
  if (req.body?.active !== undefined) patch.active = req.body.active === true;
  const saved = await db().update('subjects', cur._id, patch);
  await audit(req, 'catalogue.subject.updated', { type: 'subject', id: cur._id, name: saved.name }, { ...patch, updatedAt: undefined, nameKey: undefined });
  const { deps, specs } = await lookups();
  res.json(subjectView(saved, deps, specs, await db().count('facultySubjects', { subjectId: cur._id })));
});

// ---------------- management: faculty allocation ----------------
async function facultyRow(u, { deps, specs }, subjectsById) {
  const subs = (await db().find('facultySubjects', { facultyId: u._id })).map((a) => subjectsById[a.subjectId]).filter(Boolean);
  return {
    _id: u._id, name: u.name, email: u.email, employeeId: u.employeeId || null, designation: u.designation || null, status: accountStatus(u), demo: Boolean(u.demo),
    departmentId: u.departmentId || null, departmentCode: deps[u.departmentId]?.code || null, departmentName: deps[u.departmentId]?.name || null,
    specializationId: u.specializationId || null, specializationName: specs[u.specializationId]?.name || null,
    subjects: subs.sort((a, b) => a.name.localeCompare(b.name)).map((x) => ({ _id: x._id, code: x.code, name: x.name, departmentCode: deps[x.departmentId]?.code, active: x.active !== false })),
  };
}

router.get('/faculty', requireManagement, async (req, res) => {
  const L = await lookups();
  const subjectsById = Object.fromEntries((await db().find('subjects')).map((x) => [x._id, x]));
  let users = await db().find('users', { role: 'admin' }, { sort: { name: 1 } });
  const q = str(req.query.q, 80).toLowerCase();
  if (q) users = users.filter((u) => [u.name, u.employeeId, u.email].some((v) => String(v || '').toLowerCase().includes(q)));
  if (req.query.departmentId) users = users.filter((u) => u.departmentId === String(req.query.departmentId));
  if (req.query.specializationId) users = users.filter((u) => u.specializationId === String(req.query.specializationId));
  if (req.query.status) users = users.filter((u) => accountStatus(u) === String(req.query.status));
  if (req.query.subjectId) {
    const ids = new Set((await db().find('facultySubjects', { subjectId: String(req.query.subjectId) })).map((a) => a.facultyId));
    users = users.filter((u) => ids.has(u._id));
  }
  res.json({ faculty: await Promise.all(users.map((u) => facultyRow(u, L, subjectsById))) });
});

// PUT { departmentId?, specializationId?, subjectIds: [] } — the complete subject list.
router.put('/faculty/:id', requireManagement, async (req, res) => {
  const u = await db().findOne('users', { _id: str(req.params.id, 64) });
  if (!u || u.role !== 'admin') throw notFound('Faculty member'); // students and management cannot hold teaching assignments
  const patch = {};
  if (req.body?.departmentId !== undefined) {
    const dep = await db().findOne('departments', { _id: str(req.body.departmentId, 64) });
    if (!dep) throw bad('Choose a department', { fields: { departmentId: 'Choose a department' } });
    patch.departmentId = dep._id;
  }
  const depId = patch.departmentId ?? u.departmentId;
  if (req.body?.specializationId !== undefined) {
    const spId = str(req.body.specializationId, 64) || null;
    if (spId) {
      const sp = await db().findOne('specializations', { _id: spId });
      if (!sp || sp.departmentId !== depId) throw bad('Choose a specialization of the faculty member\'s department', { fields: { specializationId: 'Not a specialization of this department' } });
    }
    patch.specializationId = spId;
  } else if (patch.departmentId && patch.departmentId !== u.departmentId && u.specializationId) {
    patch.specializationId = null; // a specialization belongs to the previous department
  }
  let addIds = [], removeIds = [];
  if (req.body?.subjectIds !== undefined) {
    if (!Array.isArray(req.body.subjectIds) || req.body.subjectIds.length > 60) throw bad('subjectIds must be a list (at most 60 subjects)');
    const wanted = [...new Set(req.body.subjectIds.map((x) => str(x, 64)).filter(Boolean))];
    const found = wanted.length ? await db().find('subjects', { _id: { $in: wanted } }) : [];
    if (found.length !== wanted.length) throw bad('One of the subjects does not exist');
    const current = await db().find('facultySubjects', { facultyId: u._id });
    const have = new Set(current.map((a) => a.subjectId));
    const inactive = found.filter((x) => x.active === false && !have.has(x._id));
    if (inactive.length) throw bad(`"${inactive[0].name}" is deactivated and cannot be newly assigned`);
    addIds = wanted.filter((x) => !have.has(x));
    removeIds = current.filter((a) => !wanted.includes(a.subjectId));
  }
  const now = new Date().toISOString();
  await db().transaction(async () => {
    await db().lock('users', u._id);
    if (Object.keys(patch).length) await db().update('users', u._id, { ...patch, updatedAt: now });
    for (const a of removeIds) await db().remove('facultySubjects', a._id);
    for (const subjectId of addIds) {
      if (await db().findOne('facultySubjects', { facultyId: u._id, subjectId })) continue; // never a duplicate assignment
      await db().insert('facultySubjects', { _id: newId(), facultyId: u._id, subjectId, assignedById: req.user._id, assignedByName: req.user.name, assignedAt: now });
    }
  });
  if (Object.keys(patch).length || addIds.length || removeIds.length) {
    await audit(req, 'faculty.subjects.updated', { type: 'user', id: u._id, name: u.name }, { ...patch, added: addIds.length, removed: removeIds.length });
  }
  const L = await lookups();
  const subjectsById = Object.fromEntries((await db().find('subjects')).map((x) => [x._id, x]));
  res.json(await facultyRow(await db().findOne('users', { _id: u._id }), L, subjectsById));
});

router.delete('/faculty/:id/subjects/:subjectId', requireManagement, async (req, res) => {
  const a = await db().findOne('facultySubjects', { facultyId: str(req.params.id, 64), subjectId: str(req.params.subjectId, 64) });
  if (!a) throw notFound('Assignment');
  await db().remove('facultySubjects', a._id);
  const u = await db().findOne('users', { _id: a.facultyId });
  await audit(req, 'faculty.subjects.removed', { type: 'user', id: a.facultyId, name: u?.name }, { subjectId: a.subjectId });
  res.json({ ok: true });
});

export default router;
