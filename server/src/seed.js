import './config.js';
import { fileURLToPath } from 'node:url';
import { db, initDb } from './db/index.js';
import { newId } from './util.js';
import { seedExams } from './seedData.js';
import { ensureDemoRoleUsers, ensureDemoUsers, markLegacyDemoAccounts, migrateUserKeys } from './services/users.js';
import { examSettings } from './constants.js';
import { nameKey } from './config/subjectCatalogue.js';

// Inserts demo users and sample exams. Never inserts attempts or statistics: all scores
// and analytics come from real exam attempts.
// Safety rules:
//   - Only MISSING demo accounts are created; existing accounts are never modified.
//   - Sample exams are inserted only when there are no exams.
//   - In production, demo accounts (with publicly known passwords) are only created when
//     SEED_DEMO_DATA=true. Otherwise create a faculty account with `npm run create-admin`.
//   - `npm run seed` (reset) is refused in production unless --force is passed.
export function shouldSeedDemoData() {
  if (process.env.SEED_DEMO_DATA === 'true') return true;
  if (process.env.SEED_DEMO_DATA === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

// Prepares the database on every startup. Safe to run repeatedly:
//   1. migrateUserKeys  — adds normalised login keys to accounts from older versions
//   2. ensureDemoUsers  — ONCE per database: creates only the demo accounts that are MISSING
//                         (development, or SEED_DEMO_DATA=true); recorded in meta/demo-accounts
//   3. sample exams     — inserted only when there are no exams at all
// Nothing existing is overwritten.
export async function seed({ reset = false } = {}) {
  const store = db();
  if (reset) await store.dropAll();
  await migrateUserKeys();
  // Accounts from older versions' demo seeding that still have their PUBLIC password are
  // marked as demo accounts (so they are refused at sign-in in production). Once per database.
  if (!(await store.findOne('meta', { _id: 'legacy-demo-marked' }))) {
    const marked = await markLegacyDemoAccounts();
    await store.insert('meta', { _id: 'legacy-demo-marked', at: new Date().toISOString(), marked });
    if (marked && process.env.NODE_ENV === 'production') console.warn(`[seed] ${marked} account(s) still use a public demo password and are now refused at sign-in in production. Create real accounts (npm run create-admin / create-management).`);
  }
  if (!shouldSeedDemoData()) {
    if ((await store.count('users', { role: 'management' })) === 0) {
      console.warn('[seed] No management account exists, so nobody can approve faculty registrations. Create one: npm run create-management -- --username <name> --email <email> --password <password>');
    }
    return false;
  }
  // Demo accounts are provisioned once per database. A marker document records it, so
  // accounts an administrator later deletes are not re-created on the next start.
  let createdUsers = [];
  if (!(await store.findOne('meta', { _id: 'demo-accounts' }))) {
    createdUsers = await ensureDemoUsers();
    await store.insert('meta', { _id: 'demo-accounts', provisionedAt: new Date().toISOString(), created: createdUsers.map((u) => u.username) });
  }
  // One demo account per role (student / faculty / management) and a pending faculty
  // registration for the approval demonstration — also provisioned once per database.
  if (!(await store.findOne('meta', { _id: 'demo-accounts-roles' }))) {
    const more = await ensureDemoRoleUsers();
    createdUsers = [...createdUsers, ...more];
    await store.insert('meta', { _id: 'demo-accounts-roles', provisionedAt: new Date().toISOString(), created: more.map((u) => u.username) });
  }
  // Demo faculty accounts get a set of CSE catalogue subjects (management assigns subjects to
  // real faculty), so the demo accounts can create exams. Once per database; demo accounts only.
  if (!(await store.findOne('meta', { _id: 'demo-subject-assignments' }))) {
    const done = await assignDemoSubjects(store);
    await store.insert('meta', { _id: 'demo-subject-assignments', at: new Date().toISOString(), assigned: done });
  }
  // The original demo samples are added to a database with no exams of its own (the
  // department sample exams added by migration 2026-11-30-02 do not count).
  const deptSamples = new Set((await store.findOne('meta', { _id: 'department-sample-exams' }))?.examIds || []);
  if ((await store.find('exams')).some((e) => !deptSamples.has(e._id))) return createdUsers.length > 0;

  const now = new Date().toISOString();
  const admin = (await store.find('users', { role: 'admin' }, { sort: { createdAt: 1 }, limit: 1 }))[0];
  const cse = await store.findOne('departments', { code: 'CSE' });
  const cseSubjects = cse ? await store.find('subjects', { departmentId: cse._id }) : [];
  const SAMPLE_ALIAS = { dbms: 'database management systems', programming: 'programming for problem solving' };
  for (const { questions, ...exam } of seedExams) {
    const examId = newId();
    const k = SAMPLE_ALIAS[nameKey(exam.subject)] || nameKey(exam.subject);
    const linked = cseSubjects.find((x) => x.nameKey === k);
    if (linked) Object.assign(exam, { subjectId: linked._id, departmentId: cse._id });
    const qs = questions.map((qq, i) => ({ _id: newId(), examId, order: i, ...qq }));
    // The exam row must exist before its questions (foreign key questions.exam_id).
    await store.transaction(async () => {
      await store.insert('exams', {
        _id: examId,
        ...exam,
        instructions: '',
        ...examSettings(exam),
        maxAttempts: exam.maxAttempts || 1,
        requireMedia: true,
        status: 'published',
        scheduledAt: null,
        totalMarks: qs.reduce((s, x) => s + x.marks, 0),
        questionCount: qs.length,
        createdBy: admin?._id || null,
        createdAt: now,
        updatedAt: now,
      });
      await store.insertMany('questions', qs);
    });
  }
  console.log(`[seed] Inserted ${seedExams.length} sample exams.`);
  return true;
}

const DEMO_SUBJECTS = ['Programming for Problem Solving', 'Python Programming', 'Java Programming', 'Data Structures', 'Design and Analysis of Algorithms', 'Database Management Systems', 'Operating Systems', 'Computer Networks'];
async function assignDemoSubjects(store) {
  const cse = await store.findOne('departments', { code: 'CSE' });
  if (!cse) return 0;
  const subjects = (await store.find('subjects', { departmentId: cse._id })).filter((x) => DEMO_SUBJECTS.includes(x.name));
  const spec = await store.findOne('specializations', { departmentId: cse._id, nameKey: 'theory and algorithms' });
  let n = 0;
  for (const u of await store.find('users', { role: 'admin' })) {
    if (!u.demo) continue;
    if (!u.departmentId || !u.specializationId) await store.update('users', u._id, { departmentId: u.departmentId || cse._id, specializationId: u.specializationId || spec?._id || null });
    for (const sub of subjects) {
      if (await store.findOne('facultySubjects', { facultyId: u._id, subjectId: sub._id })) continue;
      await store.insert('facultySubjects', { _id: newId(), facultyId: u._id, subjectId: sub._id, assignedById: null, assignedByName: 'Demo data', assignedAt: new Date().toISOString() });
      n += 1;
    }
  }
  return n;
}

// CLI: `npm run seed` resets the database and re-seeds.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const reset = process.argv.includes('--reset');
  if (reset && process.env.NODE_ENV === 'production' && !process.argv.includes('--force')) {
    console.error('[seed] Refusing to reset a production database. Pass --force if you really mean it.');
    process.exit(1);
  }
  await initDb();
  if (reset) console.warn(`[seed] RESETTING ${db().description}: all data will be deleted.`);
  const done = await seed({ reset });
  if (!done) console.log('[seed] Nothing seeded (database already has users or seeding is disabled).');
  await db().close();
}
