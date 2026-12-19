// Academic structure (departments → sections, batches) stored in MySQL and managed by
// administrators. Every department/section/batch choice in the app comes from here; the UI
// never hard-codes these lists.
import { db } from '../db/index.js';
import { bad } from '../util.js';

const bySort = (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || String(a.name || a.label).localeCompare(String(b.name || b.label));

export async function loadStructure({ includeInactive = false } = {}) {
  const [departments, sections, batches] = await Promise.all([db().find('departments'), db().find('sections'), db().find('batches')]);
  const live = (x) => includeInactive || x.active !== false;
  return {
    departments: departments.filter(live).sort(bySort).map((d) => ({
      _id: d._id, code: d.code, name: d.name, active: d.active !== false,
      sections: sections.filter((s) => s.departmentId === d._id && live(s)).sort(bySort).map((s) => ({ _id: s._id, name: s.name, active: s.active !== false })),
    })),
    batches: batches.filter(live).sort((a, b) => (b.startYear ?? 0) - (a.startYear ?? 0)).map((b) => ({ _id: b._id, label: b.label, startYear: b.startYear, endYear: b.endYear, active: b.active !== false })),
  };
}

// Validates a department/section/batch selection against the database. Returns the ids plus
// the display names (used for attempt snapshots). Field errors use the form's field names.
export async function resolveAcademic(input = {}, { requireActive = true, required = ['departmentId', 'sectionId', 'batchId'] } = {}) {
  const errors = {};
  const id = (v) => (typeof v === 'string' && v.length <= 64 ? v.trim() : '');
  const departmentId = id(input.departmentId);
  const sectionId = id(input.sectionId);
  const batchId = id(input.batchId);
  const [dep, sec, bat] = await Promise.all([
    departmentId ? db().findOne('departments', { _id: departmentId }) : null,
    sectionId ? db().findOne('sections', { _id: sectionId }) : null,
    batchId ? db().findOne('batches', { _id: batchId }) : null,
  ]);
  const usable = (x) => x && (!requireActive || x.active !== false);
  if (required.includes('departmentId') || departmentId) {
    if (!departmentId) errors.departmentId = 'Select your department';
    else if (!usable(dep)) errors.departmentId = 'Select a valid department';
  }
  if (required.includes('sectionId') || sectionId) {
    if (!sectionId) errors.sectionId = 'Select your section';
    else if (!usable(sec) || (dep && sec.departmentId !== dep._id)) errors.sectionId = 'Select a section of the chosen department';
  }
  if (required.includes('batchId') || batchId) {
    if (!batchId) errors.batchId = 'Select your batch (academic year)';
    else if (!usable(bat)) errors.batchId = 'Select a valid batch';
  }
  const fields = Object.keys(errors);
  if (fields.length) throw bad(errors[fields[0]], { fields: errors });
  return {
    departmentId: dep?._id || null, sectionId: sec?._id || null, batchId: bat?._id || null,
    departmentName: dep?.name || null, departmentCode: dep?.code || null, sectionName: sec?.name || null, batchLabel: bat?.label || null,
  };
}

export const profileComplete = (u) => u.role !== 'student' || Boolean(u.departmentId && u.sectionId && u.batchId);

// Display names for a user's current academic details (null when not set).
export async function academicView(u) {
  if (!u?.departmentId && !u?.sectionId && !u?.batchId) return null;
  const [dep, sec, bat] = await Promise.all([
    u.departmentId ? db().findOne('departments', { _id: u.departmentId }) : null,
    u.sectionId ? db().findOne('sections', { _id: u.sectionId }) : null,
    u.batchId ? db().findOne('batches', { _id: u.batchId }) : null,
  ]);
  return {
    departmentId: dep?._id || null, departmentCode: dep?.code || null, departmentName: dep?.name || null,
    sectionId: sec?._id || null, sectionName: sec?.name || null, batchId: bat?._id || null, batchLabel: bat?.label || null,
  };
}

// Patch that changes a student's academic details and keeps the previous values in
// academicHistory. Exam attempts keep their own snapshot, so past results stay with the
// class the student was in at the time.
export function academicChangePatch(user, next, by) {
  const changed = ['departmentId', 'sectionId', 'batchId'].some((k) => (user[k] || null) !== (next[k] || null));
  const now = new Date().toISOString();
  const patch = { departmentId: next.departmentId, sectionId: next.sectionId, batchId: next.batchId, updatedAt: now };
  if (!user.profileCompletedAt) patch.profileCompletedAt = now;
  if (changed && (user.departmentId || user.sectionId || user.batchId)) {
    patch.academicHistory = [...(user.academicHistory || []), { departmentId: user.departmentId || null, sectionId: user.sectionId || null, batchId: user.batchId || null, until: now, changedBy: by }].slice(-50);
  }
  return patch;
}
