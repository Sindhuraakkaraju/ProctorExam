// Demo data for presentations:   npm run demo:data          (add)
//                                npm run demo:data -- --remove   (remove everything it added)
//
// Adds clearly marked demo faculty and students (emails @demo.college.edu, roll numbers
// 22xxx..), two demo exams, and lets every demo student TAKE those exams through the real
// API (start → answers → proctoring events → submit), so all results, analytics and
// proctoring timelines are produced by the application itself — nothing is written as a
// fake score.
//
// Safety: never changes or deletes existing records. An account whose username, email or
// roll number already exists is skipped. Everything created is listed in the record
// meta/demo-data, and --remove deletes exactly those records (and the demo students'
// attempts), nothing else. Uses the database configured in server/.env.
import '../config.js';
import { db, initDb, closeDb } from '../db/index.js';
import { createApp } from '../app.js';
import { createUser, hashPassword, userKeys } from '../services/users.js';
import { seedExams } from '../seedData.js';
import { examSettings } from '../constants.js';
import { newId } from '../util.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FACULTY_PASSWORD = 'Faculty#2026';
const STUDENT_PASSWORD = 'Student#2026';
const MARK = 'demo-data';

const FACULTY = [
  { name: 'Lakshmi Iyer', email: 'lakshmi.iyer@demo.college.edu', title: 'Administrator — all departments', access: 'all' },
  { name: 'Ravi Kumar', email: 'ravi.kumar@demo.college.edu', title: 'CSE faculty — all CSE sections', access: [{ dep: 'CSE' }] },
  { name: 'Meera Nair', email: 'meera.nair@demo.college.edu', title: 'ECE faculty — section A only', access: [{ dep: 'ECE', sec: 'A' }] },
];
// ability: probability of answering correctly; events: proctoring events during the first exam
const STUDENTS = [
  { name: 'Aarav Sharma', roll: '22CSA01', dep: 'CSE', sec: 'A', ability: 0.9 },
  { name: 'Diya Patel', roll: '22CSA02', dep: 'CSE', sec: 'A', ability: 0.75, events: ['TAB_SWITCH'] },
  { name: 'Kabir Reddy', roll: '22CSA03', dep: 'CSE', sec: 'A', ability: 0.55 },
  { name: 'Ananya Rao', roll: '22CSB01', dep: 'CSE', sec: 'B', ability: 0.85 },
  { name: 'Rohan Gupta', roll: '22CSB02', dep: 'CSE', sec: 'B', ability: 0.5, events: ['TAB_SWITCH', 'WINDOW_BLUR', 'PHONE_DETECTED'] }, // reaches 3 → submitted automatically
  { name: 'Sneha Iyer', roll: '22CSB03', dep: 'CSE', sec: 'B', ability: 0.7 },
  { name: 'Vikram Singh', roll: '22ECA01', dep: 'ECE', sec: 'A', ability: 0.65, events: ['WINDOW_BLUR'] },
  { name: 'Pooja Menon', roll: '22ECA02', dep: 'ECE', sec: 'A', ability: 0.8 },
  { name: 'Arjun Das', roll: '22ECA03', dep: 'ECE', sec: 'A', ability: 0.4 },
  { name: 'Nisha Verma', roll: '22ITA01', dep: 'IT', sec: 'A', ability: 0.95 },
  { name: 'Karthik Joshi', roll: '22ITA02', dep: 'IT', sec: 'A', ability: 0.6, events: ['NO_FACE'] },
  { name: 'Fatima Khan', roll: '22ITA03', dep: 'IT', sec: 'A', ability: 0.7 },
];
const EXAMS = ['Data Structures and Algorithms', 'Database Management Systems'];

// deterministic pseudo-random numbers, so every run produces the same demo results
let seed = 20261103;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

async function structure() {
  const deps = await db().find('departments', {});
  const secs = await db().find('sections', {});
  const batches = (await db().find('batches', {}, { sort: { label: -1 } })).filter((b) => b.active !== false);
  const dep = (code) => deps.find((d) => d.code === code && d.active !== false);
  const sec = (depId, name) => secs.find((s) => s.departmentId === depId && s.name === name && s.active !== false);
  return { dep, sec, batch: batches[Math.min(1, batches.length - 1)] };
}

async function exists({ username, email, studentId }) {
  const k = userKeys({ username, email, studentId });
  return (await db().findOne('users', { usernameKey: k.usernameKey }))
    || (k.email && (await db().findOne('users', { email: k.email })))
    || (k.studentIdKey && (await db().findOne('users', { studentIdKey: k.studentIdKey })));
}

async function add() {
  if (await db().findOne('meta', { _id: MARK })) {
    console.log('Demo data is already loaded (run with --remove first to load it again).');
    return printLogins();
  }
  const S = await structure();
  if (!S.batch) throw new Error('No academic batches exist. Start the server once (it creates the default academic structure) and try again.');
  const created = { users: [], exams: [], skipped: [] };
  const now = new Date().toISOString();
  const facultyHash = await hashPassword(FACULTY_PASSWORD);
  const studentHash = await hashPassword(STUDENT_PASSWORD);

  for (const f of FACULTY) {
    const username = f.email.split('@')[0];
    if (await exists({ username, email: f.email })) { created.skipped.push(f.email); continue; }
    const assignments = f.access === 'all' ? [] : f.access.map((a) => ({ departmentId: S.dep(a.dep)?._id, sectionId: a.sec ? S.sec(S.dep(a.dep)?._id, a.sec)?._id || null : null })).filter((a) => a.departmentId);
    const u = await createUser({ name: f.name, username, email: f.email, role: 'admin', status: 'active', passwordHash: facultyHash,
      extra: { accessScope: f.access === 'all' ? 'all' : 'assigned', departmentId: f.access === 'all' ? null : assignments[0]?.departmentId || null, approvedBy: 'demo data', approvedAt: now, demo: true } });
    for (const a of assignments) await db().insert('facultyAssignments', { _id: newId(), facultyId: u._id, departmentId: a.departmentId, sectionId: a.sectionId, assignedBy: 'demo data', assignedAt: now });
    created.users.push(u._id);
  }
  const students = [];
  for (const s of STUDENTS) {
    const email = `${s.roll.toLowerCase()}@demo.college.edu`;
    const d = S.dep(s.dep);
    const sc = d && S.sec(d._id, s.sec);
    if (!d || !sc) { created.skipped.push(`${s.roll} (no ${s.dep}-${s.sec} in your academic structure)`); continue; }
    if (await exists({ username: s.roll.toLowerCase(), email, studentId: s.roll })) { created.skipped.push(s.roll); continue; }
    const u = await createUser({ name: s.name, username: s.roll.toLowerCase(), email, studentId: s.roll, role: 'student', passwordHash: studentHash,
      extra: { departmentId: d._id, sectionId: sc._id, batchId: S.batch._id, profileCompletedAt: now, demo: true } });
    created.users.push(u._id);
    students.push({ ...s, user: u });
  }

  // Demo exams: copies of the sample exams, marked "(demo)" so real exams' reports stay clean.
  const owner = (await db().find('users', { role: 'admin', email: FACULTY[0].email }))[0] || (await db().find('users', { role: 'admin' }, { limit: 1 }))[0];
  const exams = [];
  for (const title of EXAMS) {
    const src = seedExams.find((e) => e.title === title);
    if (!src) continue;
    const { questions, ...exam } = src;
    const examId = newId();
    await db().transaction(async () => {
      await db().insert('exams', { _id: examId, ...exam, title: `${title} (demo)`, instructions: '', ...examSettings(exam), duration: 20, maxAttempts: 1, status: 'published', createdBy: owner?._id || null, createdAt: now, updatedAt: now });
      await db().insertMany('questions', questions.map((q, i) => ({ _id: newId(), examId, order: i, ...q })));
    });
    created.exams.push(examId);
    exams.push(examId);
  }
  await db().insert('meta', { _id: MARK, createdAt: now, users: created.users, exams: created.exams });

  // Every demo student takes the demo exams through the real HTTP API.
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (method, path, token, body) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  let taken = 0, auto = 0;
  // Hall ticket: each demo student gets a sample portrait (COCO, CC BY — see
  // server/test/assets/faces/ATTRIBUTION.md) as profile photo and passes the live face check
  // with frames of that face (descriptors computed with the server's own face model).
  const { analyzePhoto } = await import('../services/photoFace.js');
  const FACES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../test/assets/faces');
  const faceJpg = (f) => `data:image/jpeg;base64,${fs.readFileSync(path.join(FACES, f)).toString('base64')}`;
  const live = [];
  for (const f of ['p1-live1.jpg', 'p1-live2.jpg', 'p1-live3.jpg']) live.push({ descriptor: Array.from((await analyzePhoto(faceJpg(f))).descriptor, (x) => Math.round(x * 1e5) / 1e5), score: 0.97, real: 0.9, live: 0.92 });
  try {
    for (const s of students) {
      const login = await call('POST', '/auth/login', null, { identifier: s.roll, password: STUDENT_PASSWORD, portal: 'student' });
      if (!login.body.token) throw new Error(`Demo sign-in failed for ${s.roll}: ${login.body.error}`);
      const token = login.body.token;
      await call('PUT', '/profile/photo', token, { photo: faceJpg('p1-profile.jpg') });
      for (const [i, examId] of exams.entries()) {
        const prep = (await call('GET', `/hall-tickets/prepare?examId=${examId}`, token)).body;
        const ht = (await call('POST', '/hall-tickets/verify', token, { examId, consent: true, consentVersion: prep.consentVersion, faces: live })).body;
        if (ht.decision !== 'verified') throw new Error(`Identity verification failed for ${s.roll}: ${ht.decision || ht.error}`);
        await new Promise((r) => setTimeout(r, 1600)); // the verify endpoint allows one check per 1.5 s per student
        const a = (await call('POST', '/attempts', token, { examId, hallTicketId: ht.ticket._id, media: { camera: true, microphone: true, vision: 'active' } })).body;
        if (!a._id) throw new Error(`Could not start an exam for ${s.roll}: ${a.error}`);
        let submitted = false;
        for (const [k, q] of a.questions.entries()) {
          if (q.type === 'coding') continue;
          const full = await db().findOne('questions', { _id: q._id });
          const right = rnd() < s.ability;
          const selected = right ? full.correctAnswer : (full.correctAnswer + 1 + Math.floor(rnd() * (full.options.length - 1))) % full.options.length;
          const r = await call('PUT', `/attempts/${a._id}/answers/${q._id}`, token, { selected });
          if (r.status === 409) { submitted = true; break; }
          if (i === 0 && k === 3 && s.events) {
            for (const type of s.events) {
              const v = await call('POST', `/attempts/${a._id}/violations`, token, { type, occurredAt: new Date().toISOString(), questionNumber: k + 1, description: `${type.replace(/_/g, ' ').toLowerCase()} (demo data)` });
              if (v.body.autoSubmitted) { submitted = true; auto += 1; }
            }
            if (submitted) break;
          }
        }
        if (!submitted) await call('POST', `/attempts/${a._id}/submit`, token, { reason: 'manual' });
        taken += 1;
      }
    }
  } finally {
    server.close();
  }
  console.log(`\nDemo data loaded: ${created.users.length} accounts, ${created.exams.length} exams, ${taken} exam attempts taken through the app (${auto} submitted automatically after 3 violations).`);
  if (created.skipped.length) console.log(`Skipped (already exist, left unchanged): ${created.skipped.join(', ')}`);
  printLogins();
}

function printLogins() {
  console.log('\nDemo sign-in details (local demonstrations only):');
  console.log('  Faculty side — password ' + FACULTY_PASSWORD);
  for (const f of FACULTY) console.log(`    ${f.email.split('@')[0].padEnd(14)} ${f.title}  (or ${f.email})`);
  console.log('  Student side — password ' + STUDENT_PASSWORD + ' (sign in with the registration number)');
  for (const s of STUDENTS) console.log(`    ${s.roll.padEnd(10)} ${s.name.padEnd(16)} ${s.dep}-${s.sec}`);
  console.log('\nTo list these on the sign-in page, set SHOW_DEMO_CREDENTIALS=true in server/.env and restart.');
  console.log('To remove all demo data again: npm run demo:data -- --remove\n');
}

async function remove() {
  const m = await db().findOne('meta', { _id: MARK });
  if (!m) return console.log('No demo data from this command was found. Nothing removed.');
  let attempts = 0;
  await db().transaction(async () => {
    for (const uid of m.users) {
      for (const a of await db().find('attempts', { studentId: uid })) {
        for (const c of ['violations', 'performance', 'codeSubmissions']) await db().removeMany(c, { attemptId: a._id });
        await db().remove('attempts', a._id);
        attempts += 1;
      }
      for (const c of ['sessions', 'chats', 'facultyAssignments', 'faceEnrollments', 'profilePhotos', 'hallTickets', 'identityEvents']) await db().removeMany(c, { [c === 'facultyAssignments' ? 'facultyId' : 'userId']: uid });
    }
    for (const examId of m.exams) {
      if ((await db().count('attempts', { examId })) > 0) { console.log(`Exam ${examId} kept: it has attempts by non-demo students.`); continue; }
      await db().removeMany('questions', { examId });
      await db().remove('exams', examId);
    }
    for (const uid of m.users) if (await db().findOne('users', { _id: uid })) await db().remove('users', uid);
    await db().remove('meta', MARK);
  });
  console.log(`Removed demo data: ${m.users.length} accounts, ${m.exams.length} exams, ${attempts} attempts. Nothing else was changed.`);
}

const removeMode = process.argv.includes('--remove');
try {
  await initDb();
  await (removeMode ? remove() : add());
} catch (err) {
  console.error(`\n${err.message}\n`);
  process.exitCode = 1;
} finally {
  await closeDb().catch(() => {});
}
