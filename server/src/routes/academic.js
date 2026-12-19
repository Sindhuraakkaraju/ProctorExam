// Academic structure: departments → sections, and batches.
//   GET  /api/academic/structure         public (registration form): active entries only
//   GET  /api/academic/structure/manage  administrators: everything incl. inactive + usage counts
//   POST/PATCH departments | sections | batches   administrators with all-department access
// Entries in use are deactivated rather than deleted, so historical results keep their names.
import { Router } from 'express';
import { db } from '../db/index.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { requireAllAccess } from '../services/access.js';
import { loadStructure } from '../services/academic.js';
import { HttpError, bad, newId, notFound, str } from '../util.js';

const router = Router();

router.get('/structure', async (_req, res) => res.json(await loadStructure()));

const admin = [requireAuth, requireRole('admin'), requireAllAccess];

router.get('/structure/manage', ...admin, async (_req, res) => {
  const s = await loadStructure({ includeInactive: true });
  const usage = async (field, id) => (await db().count('users', { [field]: id, role: 'student' })) + (await db().count('attempts', { [field]: id }));
  for (const d of s.departments) {
    d.inUse = await usage('departmentId', d._id);
    for (const sec of d.sections) sec.inUse = await usage('sectionId', sec._id);
  }
  for (const b of s.batches) b.inUse = await usage('batchId', b._id);
  res.json(s);
});

const dup = (err, what) => {
  if (err?.duplicateKey) throw new HttpError(409, `${what} already exists`);
  throw err;
};

router.post('/departments', ...admin, async (req, res) => {
  const code = str(req.body?.code, 20).toUpperCase();
  const name = str(req.body?.name, 120);
  if (!/^[A-Z][A-Z0-9&-]{1,19}$/.test(code)) throw bad('Department code must be 2–20 capital letters/digits, e.g. CSE', { fields: { code: 'Use 2–20 capital letters or digits, e.g. CSE' } });
  if (name.length < 2) throw bad('Department name is required', { fields: { name: 'Enter the full department name' } });
  if (await db().findOne('departments', { code })) throw new HttpError(409, `A department with code ${code} already exists`, { fields: { code: 'This code is already used' } });
  const now = new Date().toISOString();
  const doc = { _id: newId(), code, name, active: true, sortOrder: await db().count('departments'), createdAt: now, updatedAt: now };
  await db().insert('departments', doc).catch((e) => dup(e, 'This department'));
  res.status(201).json(doc);
});

router.patch('/departments/:id', ...admin, async (req, res) => {
  const d = await db().findOne('departments', { _id: req.params.id });
  if (!d) throw notFound('Department');
  const patch = { updatedAt: new Date().toISOString() };
  if (req.body?.name !== undefined) {
    const name = str(req.body.name, 120);
    if (name.length < 2) throw bad('Department name is required');
    patch.name = name;
  }
  if (req.body?.active !== undefined) patch.active = req.body.active === true;
  res.json(await db().update('departments', d._id, patch));
});

router.post('/sections', ...admin, async (req, res) => {
  const dep = await db().findOne('departments', { _id: str(req.body?.departmentId, 64) });
  if (!dep) throw bad('Choose a department');
  const name = str(req.body?.name, 20).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{0,9}$/.test(name)) throw bad('Section name must be 1–10 letters/digits, e.g. A', { fields: { name: 'Use 1–10 letters or digits, e.g. A' } });
  if (await db().findOne('sections', { departmentId: dep._id, name })) throw new HttpError(409, `${dep.code} already has a section ${name}`);
  const now = new Date().toISOString();
  const doc = { _id: newId(), departmentId: dep._id, name, active: true, sortOrder: await db().count('sections', { departmentId: dep._id }), createdAt: now, updatedAt: now };
  await db().insert('sections', doc).catch((e) => dup(e, 'This section'));
  res.status(201).json(doc);
});

router.patch('/sections/:id', ...admin, async (req, res) => {
  const s = await db().findOne('sections', { _id: req.params.id });
  if (!s) throw notFound('Section');
  if (req.body?.active === undefined) throw bad('Nothing to change');
  res.json(await db().update('sections', s._id, { active: req.body.active === true, updatedAt: new Date().toISOString() }));
});

router.post('/batches', ...admin, async (req, res) => {
  const startYear = Number.parseInt(req.body?.startYear, 10);
  const endYear = Number.parseInt(req.body?.endYear, 10);
  if (!(startYear >= 2000 && startYear <= 2100) || !(endYear > startYear && endYear - startYear <= 6)) throw bad('Enter a start year and an end year (1–6 years later), e.g. 2024 and 2028');
  const label = `${startYear}-${endYear}`;
  if (await db().findOne('batches', { label })) throw new HttpError(409, `Batch ${label} already exists`);
  const now = new Date().toISOString();
  const doc = { _id: newId(), label, startYear, endYear, active: true, createdAt: now, updatedAt: now };
  await db().insert('batches', doc).catch((e) => dup(e, 'This batch'));
  res.status(201).json(doc);
});

router.patch('/batches/:id', ...admin, async (req, res) => {
  const b = await db().findOne('batches', { _id: req.params.id });
  if (!b) throw notFound('Batch');
  if (req.body?.active === undefined) throw bad('Nothing to change');
  res.json(await db().update('batches', b._id, { active: req.body.active === true, updatedAt: new Date().toISOString() }));
});

export default router;
