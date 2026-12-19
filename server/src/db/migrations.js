// Versioned DATA migrations. Each runs exactly once per database, inside a transaction, and
// is recorded in the schema_migrations table (collection "migrations"). They only ADD or
// fill in information; nothing existing is deleted or overwritten. Schema changes (new
// tables/columns/indexes) are applied before these by mysqlStore.syncSchema().
//
// Add new migrations at the END with a new, later id. Never edit one that has shipped.
import { DEFAULT_DEPARTMENTS, DEFAULT_SECTIONS, defaultBatches } from '../config/academicDefaults.js';
import { examSettings, isQualifying } from '../constants.js';
import { DEPARTMENT_EXAMS, DEPARTMENT_EXAM_MIN_QUESTIONS, DEPARTMENT_EXAM_TARGET, SAMPLE_INSTRUCTIONS } from '../config/departmentExams.js';
import { SUBJECT_CATALOGUE, nameKey } from '../config/subjectCatalogue.js';
import { newId } from '../util.js';

export const MIGRATIONS = [
  {
    id: '2026-10-22-01-academic-structure-defaults',
    description: 'Insert the default departments, sections and batches when none exist',
    async up(store) {
      if ((await store.count('departments')) > 0) return 'departments already configured — left unchanged';
      const now = new Date().toISOString();
      for (const [i, d] of DEFAULT_DEPARTMENTS.entries()) {
        const id = newId();
        await store.insert('departments', { _id: id, code: d.code, name: d.name, active: true, sortOrder: i, createdAt: now, updatedAt: now });
        for (const [j, name] of DEFAULT_SECTIONS.entries()) {
          await store.insert('sections', { _id: newId(), departmentId: id, name, active: true, sortOrder: j, createdAt: now, updatedAt: now });
        }
      }
      if ((await store.count('batches')) === 0) {
        for (const b of defaultBatches()) await store.insert('batches', { _id: newId(), ...b, active: true, createdAt: now, updatedAt: now });
      }
      return `${DEFAULT_DEPARTMENTS.length} departments × ${DEFAULT_SECTIONS.length} sections, ${defaultBatches().length} batches`;
    },
  },
  {
    id: '2026-10-22-02-faculty-access-scope',
    description: 'Existing active faculty keep access to all departments; other faculty accounts get assigned-only access',
    async up(store) {
      let all = 0;
      let assigned = 0;
      for (const u of await store.find('users', { role: 'admin' })) {
        if (u.accessScope) continue;
        const active = !u.status || u.status === 'active';
        await store.update('users', u._id, { accessScope: active ? 'all' : 'assigned' });
        if (active) all += 1; else assigned += 1;
      }
      return `${all} faculty kept all-department access, ${assigned} set to assigned-only`;
    },
  },
  {
    id: '2026-10-22-03-attempt-snapshots',
    description: 'Store the student name, roll number and academic details on each existing attempt; attempts already in progress keep the old (no automatic submission) rule',
    async up(store) {
      const users = Object.fromEntries((await store.find('users', { role: 'student' })).map((u) => [u._id, u]));
      let n = 0;
      for (const a of await store.find('attempts')) {
        const u = users[a.studentId] || {};
        const qualifying = (await store.find('violations', { attemptId: a._id })).filter((v) => isQualifying(v.type)).length;
        const patch = { qualifyingViolationCount: a.qualifyingViolationCount ?? qualifying };
        if (!a.studentName && u.name) patch.studentName = u.name;
        if (!a.studentCode && u.studentId) patch.studentCode = u.studentId;
        if (a.status === 'in_progress' && a.autoSubmitAt === undefined) patch.autoSubmitAt = 0; // started under the previous rules
        await store.update('attempts', a._id, patch);
        n += 1;
      }
      return `${n} attempts updated`;
    },
  },
  {
    id: '2026-10-22-04-violation-qualifying-flag',
    description: 'Mark existing proctoring events as qualifying or informational under the current policy',
    async up(store) {
      let n = 0;
      for (const v of await store.find('violations')) {
        if (v.qualifying !== undefined) continue;
        await store.update('violations', v._id, { qualifying: isQualifying(v.type) });
        n += 1;
      }
      return `${n} events classified`;
    },
  },
  {
    id: '2026-10-22-05-phone-detection-model',
    description: 'Exams still on the previous phone-detection defaults (YOLOX-Tiny, confidence 0.45) move to the more accurate YOLOX-S at 0.35; exams with custom phone settings are not changed',
    async up(store) {
      let n = 0;
      for (const e of await store.find('exams')) {
        const v = e.vision;
        if (!v || typeof v !== 'object' || v.phoneModel !== undefined) continue;
        if (v.minPhoneConfidence !== undefined && v.minPhoneConfidence !== 0.45) continue; // customised by faculty
        await store.update('exams', e._id, { vision: { ...v, phoneModel: 'yolox-s', minPhoneConfidence: 0.35 } });
        n += 1;
      }
      return `${n} exams updated`;
    },
  },
  {
    id: '2026-11-05-01-report-emails-start',
    description: 'Start emailing PDF result reports for exams submitted from now on (earlier results are not emailed retroactively)',
    async up(store) {
      if (await store.findOne('meta', { _id: 'report-emails-since' })) return 'already set';
      const since = new Date().toISOString();
      await store.insert('meta', { _id: 'report-emails-since', since });
      return `reports for submissions after ${since}`;
    },
  },
  {
    id: '2026-11-28-01-subject-catalogue',
    description: 'Add the engineering departments, specializations and subject catalogue (only missing entries; existing departments are reused by code or name)',
    async up(store) {
      const now = new Date().toISOString();
      const deps = await store.find('departments');
      let addedDeps = 0, addedSpecs = 0, addedSubjects = 0;
      const usedCodes = new Set((await store.find('subjects')).map((x) => x.code));
      for (const entry of SUBJECT_CATALOGUE) {
        let dep = deps.find((d) => d.code === entry.code) || deps.find((d) => nameKey(d.name) === nameKey(entry.name));
        if (!dep) {
          dep = { _id: newId(), code: entry.code, name: entry.name, active: true, sortOrder: deps.length, createdAt: now, updatedAt: now };
          await store.insert('departments', dep);
          deps.push(dep);
          addedDeps += 1;
          // the same default sections as the original departments, so students can register
          for (const [j, name] of DEFAULT_SECTIONS.entries()) await store.insert('sections', { _id: newId(), departmentId: dep._id, name, active: true, sortOrder: j, createdAt: now, updatedAt: now });
        }
        const specs = await store.find('specializations', { departmentId: dep._id });
        const specOf = {};
        for (const [i, [specName, members]] of Object.entries(entry.specializations || {}).entries()) {
          let sp = specs.find((x) => x.nameKey === nameKey(specName));
          if (!sp) {
            sp = { _id: newId(), departmentId: dep._id, name: specName, nameKey: nameKey(specName), active: true, sortOrder: specs.length + i, createdAt: now, updatedAt: now };
            await store.insert('specializations', sp);
            addedSpecs += 1;
          }
          for (const m of members) specOf[nameKey(m)] ||= sp._id;
        }
        const existing = new Set((await store.find('subjects', { departmentId: dep._id })).map((x) => x.nameKey));
        let seq = 1;
        for (const name of entry.subjects) {
          const key = nameKey(name);
          if (existing.has(key)) continue;
          let code;
          do { code = `${dep.code}-${String(seq).padStart(2, '0')}`; seq += 1; } while (usedCodes.has(code));
          usedCodes.add(code);
          existing.add(key);
          await store.insert('subjects', { _id: newId(), departmentId: dep._id, specializationId: specOf[key] || null, code, name, nameKey: key, description: '', active: true, createdBy: 'catalogue', createdAt: now, updatedAt: now });
          addedSubjects += 1;
        }
      }
      return `${addedDeps} departments, ${addedSpecs} specializations, ${addedSubjects} subjects added`;
    },
  },
  {
    id: '2026-11-28-02-link-exam-subjects',
    description: 'Link existing exams to catalogue subjects where the subject name matches unambiguously (the free-text subject is kept)',
    async up(store) {
      const ALIASES = { dbms: 'database management systems', os: 'operating systems', cn: 'computer networks', dsa: 'data structures', ds: 'data structures', oop: 'object oriented programming', oops: 'object oriented programming', ai: 'artificial intelligence', ml: 'machine learning' };
      const subjects = await store.find('subjects');
      const users = Object.fromEntries((await store.find('users', { role: 'admin' })).map((u) => [u._id, u]));
      let linked = 0, left = 0;
      for (const e of await store.find('exams')) {
        if (e.subjectId || !e.subject) continue;
        const key = ALIASES[nameKey(e.subject)] || nameKey(e.subject);
        const candidates = subjects.filter((x) => x.nameKey === key);
        const home = users[e.createdBy]?.departmentId;
        // Same name in several departments (e.g. Data Structures in CSE and IT): the creator's
        // department, else the department most of the exam's candidates belong to; otherwise
        // the exam stays unlinked (management/faculty can choose the subject when editing).
        let pick = candidates.find((x) => x.departmentId === home) || (candidates.length === 1 ? candidates[0] : null);
        if (!pick && candidates.length > 1) {
          const tally = {};
          for (const a of await store.find('attempts', { examId: e._id })) if (a.departmentId) tally[a.departmentId] = (tally[a.departmentId] || 0) + 1;
          const top = Object.entries(tally).sort((x, y) => y[1] - x[1])[0]?.[0];
          pick = candidates.find((x) => x.departmentId === top) || null;
        }
        if (!pick) { left += 1; continue; }
        await store.update('exams', e._id, { subjectId: pick._id, departmentId: pick.departmentId });
        linked += 1;
      }
      return `${linked} exams linked, ${left} left with their free-text subject only`;
    },
  },
  {
    id: '2026-11-30-01-link-sample-exams',
    description: 'Link the built-in sample exams (demo data) to their CSE catalogue subjects so they follow the department rule for students',
    async up(store) {
      // Exactly the sample exams created by the demo seed (title AND original subject), only
      // when still unlinked. "Quick Demo Quiz" (mixed topics) stays a general exam.
      const SAMPLES = [
        ['Data Structures and Algorithms', 'Data Structures', 'Data Structures'],
        ['Database Management Systems', 'DBMS', 'Database Management Systems'],
        ['Computer Networks', 'Computer Networks', 'Computer Networks'],
        ['Programming Fundamentals (MCQ + Coding)', 'Programming', 'Programming for Problem Solving'],
      ];
      const cse = await store.findOne('departments', { code: 'CSE' });
      if (!cse) return 'no CSE department';
      const subjects = await store.find('subjects', { departmentId: cse._id });
      let linked = 0;
      for (const e of await store.find('exams')) {
        if (e.subjectId || e.departmentId) continue;
        const hit = SAMPLES.find(([title, subject]) => e.title === title && e.subject === subject);
        const sub = hit && subjects.find((x) => x.name === hit[2]);
        if (!sub) continue;
        await store.update('exams', e._id, { subjectId: sub._id, departmentId: cse._id });
        linked += 1;
      }
      return `${linked} sample exams linked to CSE subjects`;
    },
  },
  {
    id: '2026-11-30-02-department-sample-exams',
    description: 'Add published sample examinations (with questions) so every department has at least 5 examinations of its own subjects',
    async up(store) {
      // Only departments with fewer than 5 suitable published examinations get samples, and only enough
      // to reach 5. A sample is skipped when an exam with the same title already exists in that
      // department. Recorded as a migration, so it never runs again on restart; the inserted ids
      // are kept in meta 'department-sample-exams' (the demo seed uses it to tell them apart).
      const now = new Date().toISOString();
      const exams = await store.find('exams');
      const inserted = [];
      for (const [code, list] of Object.entries(DEPARTMENT_EXAMS)) {
        const dept = await store.findOne('departments', { code });
        if (!dept) continue;
        const own = exams.filter((e) => e.departmentId === dept._id);
        // "Suitable" = published with at least 5 questions (quick 1-question test exams do not count).
        let have = own.filter((e) => e.status === 'published' && (e.questionCount || 0) >= DEPARTMENT_EXAM_MIN_QUESTIONS).length;
        const titles = new Set(own.map((e) => e.title.trim().toLowerCase()));
        const subjects = await store.find('subjects', { departmentId: dept._id });
        for (const { questions, ...exam } of list) {
          if (have >= DEPARTMENT_EXAM_TARGET) break;
          if (titles.has(exam.title.toLowerCase())) continue;
          const sub = subjects.find((x) => x.nameKey === nameKey(exam.subject) && x.active !== false);
          if (!sub) continue;
          const examId = newId();
          const qs = questions.map((qq, i) => ({ _id: newId(), examId, order: i, ...qq }));
          await store.insert('exams', {
            _id: examId, title: exam.title, subject: sub.name, subjectId: sub._id, departmentId: dept._id,
            description: exam.description, instructions: SAMPLE_INSTRUCTIONS({ ...exam, questions }),
            duration: exam.duration, passPercentage: 40, ...examSettings({}), maxAttempts: 3, requireMedia: true,
            status: 'published', scheduledAt: null, totalMarks: qs.reduce((s2, x) => s2 + x.marks, 0), questionCount: qs.length,
            createdBy: null, createdAt: now, updatedAt: now,
          });
          await store.insertMany('questions', qs);
          inserted.push(examId);
          titles.add(exam.title.toLowerCase());
          have += 1;
        }
      }
      const prev = await store.findOne('meta', { _id: 'department-sample-exams' });
      if (prev) await store.update('meta', prev._id, { examIds: [...(prev.examIds || []), ...inserted] });
      else await store.insert('meta', { _id: 'department-sample-exams', at: now, examIds: inserted });
      return `${inserted.length} department sample exams added`;
    },
  },
];

// Applies pending migrations in order. Returns [{ id, description, result }] of those applied.
export async function runMigrations(store, { dryRun = false, log = console.log } = {}) {
  const done = new Set((await store.find('migrations')).map((m) => m._id));
  const applied = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    if (dryRun) { applied.push({ id: m.id, description: m.description, result: 'pending' }); continue; }
    const result = await store.transaction(async () => {
      const r = await m.up(store);
      await store.insert('migrations', { _id: m.id, description: m.description, appliedAt: new Date().toISOString() });
      return r;
    });
    log(`[db] Migration ${m.id} applied: ${m.description}${result ? ` (${result})` : ''}`);
    applied.push({ id: m.id, description: m.description, result });
  }
  return applied;
}

export async function migrationStatus(store) {
  const done = Object.fromEntries((await store.find('migrations')).map((m) => [m._id, m]));
  return MIGRATIONS.map((m) => ({ id: m.id, description: m.description, appliedAt: done[m.id]?.appliedAt || null }));
}
