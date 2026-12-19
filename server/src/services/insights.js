// Dashboard analytics for faculty, management and students — computed from ACTUAL database
// records only (submitted attempts, recorded proctoring events, accounts). Nothing here is
// sample or placeholder data: an empty database gives zeros and empty charts.
//
// Definitions used on every dashboard:
//   active exam     = a published exam that is open now (no start time, or the start time has passed)
//   completed exam  = an exam with at least one submitted attempt in the viewer's scope
//   pass / fail     = submitted attempts with passed = true / false (exam pass percentage)
//   average marks   = mean percentage of submitted attempts
//   violations      = recorded proctoring events that count (not informational, not merged repeats)
//   unreviewed      = qualifying events that no faculty member has confirmed or dismissed yet
import { db } from '../db/index.js';
import { pct, round2, str } from '../util.js';
import { scopeClause } from './access.js';
import { VIOLATION_TYPES } from '../constants.js';
import { accountStatus } from './users.js';

const avg = (arr) => (arr.length ? round2(arr.reduce((s, x) => s + (Number(x) || 0), 0) / arr.length) : null);
const day = (iso) => (iso ? String(iso).slice(0, 10) : null);
const month = (iso) => (iso ? String(iso).slice(0, 7) : null);

// Shared filter parsing: examId, departmentId, sectionId, from, to (YYYY-MM-DD), q (student).
export function parseFilters(q = {}) {
  const f = {};
  for (const k of ['examId', 'departmentId', 'sectionId', 'batchId']) if (q[k]) f[k] = str(String(q[k]), 64);
  const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  f.from = date(q.from);
  f.to = date(q.to);
  f.q = str(q.q, 80);
  return f;
}

function attemptFilter(scope, f, extra = {}) {
  const where = { ...scopeClause(scope), ...extra };
  for (const k of ['examId', 'departmentId', 'sectionId', 'batchId']) if (f[k]) where[k] = f[k];
  const and = [];
  if (f.from) and.push({ submittedAt: { $gte: `${f.from}T00:00:00.000Z` } });
  if (f.to) and.push({ submittedAt: { $lte: `${f.to}T23:59:59.999Z` } });
  if (f.q) and.push({ $or: [{ studentName: { $like: f.q } }, { studentCode: { $like: f.q } }] });
  if (and.length) where.$and = and;
  return where;
}

async function eventsFor(attempts) {
  if (!attempts.length) return [];
  const ids = attempts.map((a) => a._id);
  const out = [];
  for (let i = 0; i < ids.length; i += 500) out.push(...(await db().find('violations', { attemptId: { $in: ids.slice(i, i + 500) } })));
  return out;
}

const counted = (v) => v.counted !== false && VIOLATION_TYPES[v.type]?.severity !== 'info';

function series(attempts) {
  const byDay = new Map();
  for (const a of attempts) {
    const d = day(a.submittedAt);
    if (!d) continue;
    const s = byDay.get(d) || { date: d, attempts: 0, sum: 0, passed: 0 };
    s.attempts += 1; s.sum += Number(a.percentage) || 0; if (a.passed) s.passed += 1;
    byDay.set(d, s);
  }
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).map((s) => ({ date: s.date, attempts: s.attempts, average: round2(s.sum / s.attempts), passRate: pct(s.passed, s.attempts) }));
}

function perExam(attempts) {
  const m = new Map();
  for (const a of attempts) {
    const s = m.get(a.examId) || { examId: a.examId, title: a.examTitle, attempts: 0, sum: 0, correct: 0, incorrect: 0, unanswered: 0, passed: 0 };
    s.attempts += 1; s.sum += Number(a.percentage) || 0; s.correct += a.correctCount || 0; s.incorrect += a.incorrectCount || 0; s.unanswered += a.unansweredCount || 0; if (a.passed) s.passed += 1;
    m.set(a.examId, s);
  }
  return [...m.values()].map((s) => ({ examId: s.examId, title: s.title, attempts: s.attempts, average: round2(s.sum / s.attempts), passRate: pct(s.passed, s.attempts), correct: s.correct, incorrect: s.incorrect, unanswered: s.unanswered })).sort((a, b) => a.title.localeCompare(b.title));
}

function perDepartment(attempts) {
  const m = new Map();
  for (const a of attempts) {
    const k = a.departmentName || 'Not recorded';
    const s = m.get(k) || { department: k, attempts: 0, sum: 0, passed: 0 };
    s.attempts += 1; s.sum += Number(a.percentage) || 0; if (a.passed) s.passed += 1;
    m.set(k, s);
  }
  return [...m.values()].map((s) => ({ department: s.department, attempts: s.attempts, average: round2(s.sum / s.attempts), passRate: pct(s.passed, s.attempts) })).sort((a, b) => a.department.localeCompare(b.department));
}

function violationCategories(events) {
  const m = {};
  for (const v of events) if (counted(v)) m[v.type] = (m[v.type] || 0) + 1;
  return Object.entries(m).map(([type, count]) => ({ type, label: VIOLATION_TYPES[type]?.label || type, count })).sort((a, b) => b.count - a.count);
}

function studentRows(attempts) {
  const m = new Map();
  for (const a of attempts) {
    const s = m.get(a.studentId) || { studentId: a.studentId, name: a.studentName, code: a.studentCode, department: a.departmentName, section: a.sectionName, attempts: 0, sum: 0, passed: 0, correct: 0, answered: 0, violations: 0, trend: [] };
    s.attempts += 1; s.sum += Number(a.percentage) || 0; if (a.passed) s.passed += 1;
    s.correct += a.correctCount || 0; s.answered += (a.correctCount || 0) + (a.incorrectCount || 0) + (a.partialCount || 0);
    s.violations += a.violationCount || 0;
    s.trend.push({ date: a.submittedAt, percentage: a.percentage, exam: a.examTitle });
    m.set(a.studentId, s);
  }
  return [...m.values()].map((s) => ({ ...s, average: round2(s.sum / s.attempts), accuracy: pct(s.correct, s.answered), sum: undefined, correct: undefined, answered: undefined, trend: s.trend.sort((x, y) => String(x.date).localeCompare(String(y.date))) }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

async function examCounts(scopeAttempts) {
  const exams = await db().find('exams');
  const now = new Date();
  return {
    exams,
    active: exams.filter((e) => e.status === 'published' && (!e.scheduledAt || new Date(e.scheduledAt) <= now)).length,
    scheduled: exams.filter((e) => e.status === 'published' && e.scheduledAt && new Date(e.scheduledAt) > now).length,
    completed: new Set(scopeAttempts.map((a) => a.examId)).size,
  };
}

// Faculty analytics dashboard (respects the faculty member's data scope).
export async function facultyDashboard(scope, query = {}) {
  const f = parseFilters(query);
  const [submitted, inProgress, students] = await Promise.all([
    db().find('attempts', attemptFilter(scope, f, { status: 'submitted' }), { sort: { submittedAt: 1 } }),
    db().count('attempts', { ...scopeClause(scope), status: 'in_progress' }),
    db().count('users', { role: 'student', ...scopeClause(scope) }),
  ]);
  const events = await eventsFor(submitted);
  const { active, scheduled, completed, exams } = await examCounts(submitted);
  const passed = submitted.filter((a) => a.passed).length;
  const correct = submitted.reduce((s, a) => s + (a.correctCount || 0), 0);
  const incorrect = submitted.reduce((s, a) => s + (a.incorrectCount || 0), 0);
  const unanswered = submitted.reduce((s, a) => s + (a.unansweredCount || 0), 0);
  const countedEvents = events.filter(counted);
  return {
    filters: f,
    totals: {
      students,
      activeExams: active,
      scheduledExams: scheduled,
      completedExams: completed,
      attempts: submitted.length,
      inProgress,
      averageMarks: avg(submitted.map((a) => a.percentage)),
      passPercentage: submitted.length ? pct(passed, submitted.length) : null,
      failPercentage: submitted.length ? pct(submitted.length - passed, submitted.length) : null,
      violations: countedEvents.length,
      unreviewedViolations: countedEvents.filter((v) => v.qualifying && !v.reviewStatus).length,
    },
    charts: {
      examAverages: perExam(submitted),
      trend: series(submitted),
      passFail: { pass: passed, fail: submitted.length - passed },
      violationCategories: violationCategories(events),
      correctIncorrect: { correct, incorrect, unanswered, byExam: perExam(submitted).map(({ title, correct: c, incorrect: i, unanswered: u }) => ({ title, correct: c, incorrect: i, unanswered: u })) },
      departments: perDepartment(submitted),
    },
    students: studentRows(submitted),
    exams: exams.map((e) => ({ _id: e._id, title: e.title })),
  };
}

// Institution-wide figures for management.
export async function managementOverview(query = {}) {
  const f = parseFilters(query);
  const [users, submitted, inProgress, emailRows, reportRows, loginEvents] = await Promise.all([
    db().find('users'),
    db().find('attempts', attemptFilter(null, f, { status: 'submitted' }), { sort: { submittedAt: 1 } }),
    db().count('attempts', { status: 'in_progress' }),
    db().find('emailMessages'),
    db().find('reportDeliveries'),
    db().find('loginEvents', { createdAt: { $gte: new Date(Date.now() - 30 * 86400000).toISOString() }, success: true }),
  ]);
  const events = await eventsFor(submitted);
  const { active, scheduled, completed, exams } = await examCounts(submitted);
  const students = users.filter((u) => u.role === 'student');
  const faculty = users.filter((u) => u.role === 'admin');
  const status = (s) => faculty.filter((u) => accountStatus(u) === s).length;
  const passed = submitted.filter((a) => a.passed).length;
  const countedEvents = events.filter(counted);
  const byStatus = (rows) => rows.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {});
  const loginsBy = loginEvents.reduce((m, e) => ({ ...m, [e.userId]: (m[e.userId] || 0) + 1 }), {});
  const registrations = new Map();
  for (const u of users) {
    const k = month(u.createdAt);
    if (!k || u.role === 'management') continue;
    const r = registrations.get(k) || { month: k, students: 0, faculty: 0 };
    if (u.role === 'student') r.students += 1; else r.faculty += 1;
    registrations.set(k, r);
  }
  return {
    filters: f,
    totals: {
      students: students.length,
      faculty: faculty.length,
      approvedFaculty: status('active'),
      pendingFaculty: status('pending'),
      rejectedFaculty: status('rejected'),
      suspendedFaculty: status('disabled'),
      management: users.filter((u) => u.role === 'management').length,
      activeExams: active,
      scheduledExams: scheduled,
      completedExams: completed,
      totalExams: exams.length,
      attempts: submitted.length,
      inProgress,
      averageMarks: avg(submitted.map((a) => a.percentage)),
      passPercentage: submitted.length ? pct(passed, submitted.length) : null,
      violations: countedEvents.length,
      qualifyingViolations: countedEvents.filter((v) => v.qualifying).length,
      autoSubmitted: submitted.filter((a) => a.submitReason === 'violation_threshold').length,
      flaggedAttempts: submitted.filter((a) => a.flagged).length,
    },
    charts: {
      trend: series(submitted),
      departments: perDepartment(submitted),
      examAverages: perExam(submitted),
      passFail: { pass: passed, fail: submitted.length - passed },
      violationCategories: violationCategories(events),
      registrations: [...registrations.values()].sort((a, b) => a.month.localeCompare(b.month)).slice(-12),
      email: { reports: byStatus(reportRows), messages: byStatus(emailRows) },
    },
    facultyActivity: faculty.map((u) => ({
      _id: u._id, name: u.name, employeeId: u.employeeId || null, status: accountStatus(u), lastLoginAt: u.lastLoginAt || null,
      logins30d: loginsBy[u._id] || 0, examsCreated: exams.filter((e) => e.createdBy === u._id).length,
    })).sort((a, b) => b.logins30d - a.logins30d || b.examsCreated - a.examsCreated),
    exams: exams.map((e) => ({ _id: e._id, title: e.title })),
  };
}

// A student's own performance dashboard.
export async function studentDashboard(studentId) {
  const attempts = await db().find('attempts', { studentId, status: 'submitted' }, { sort: { submittedAt: 1 } });
  const totalMarks = attempts.reduce((s, a) => s + (Number(a.score) || 0), 0);
  const possible = attempts.reduce((s, a) => s + (Number(a.totalMarks) || 0), 0);
  const correct = attempts.reduce((s, a) => s + (a.correctCount || 0), 0);
  const incorrect = attempts.reduce((s, a) => s + (a.incorrectCount || 0), 0);
  const subjects = new Map();
  for (const a of attempts) {
    const k = a.subject || a.examTitle || 'General';
    const s = subjects.get(k) || { subject: k, attempts: 0, sum: 0, correct: 0, incorrect: 0 };
    s.attempts += 1; s.sum += Number(a.percentage) || 0; s.correct += a.correctCount || 0; s.incorrect += a.incorrectCount || 0;
    subjects.set(k, s);
  }
  return {
    totals: {
      exams: attempts.length,
      marksObtained: round2(totalMarks),
      marksPossible: round2(possible),
      percentage: possible ? pct(totalMarks, possible) : null,
      averagePercentage: avg(attempts.map((a) => a.percentage)),
      correct, incorrect,
      accuracy: correct + incorrect ? pct(correct, correct + incorrect) : null,
      totalTime: attempts.reduce((s, a) => s + (a.timeTaken || 0), 0),
      passed: attempts.filter((a) => a.passed).length,
    },
    subjects: [...subjects.values()].map((s) => ({ subject: s.subject, attempts: s.attempts, average: round2(s.sum / s.attempts), correct: s.correct, incorrect: s.incorrect })),
    trend: attempts.map((a) => ({ date: a.submittedAt, exam: a.examTitle, percentage: a.percentage, accuracy: a.accuracy })),
    history: attempts.slice().reverse().map((a) => ({
      attemptId: a._id, examTitle: a.examTitle, subject: a.subject, submittedAt: a.submittedAt, score: a.score, totalMarks: a.totalMarks,
      percentage: a.percentage, correct: a.correctCount, incorrect: a.incorrectCount, unanswered: a.unansweredCount, accuracy: a.accuracy,
      timeTaken: a.timeTaken, passed: a.passed, submitReason: a.submitReason, violations: a.violationCount || 0,
    })),
  };
}

// CSV of the submitted attempts behind a faculty dashboard (same filters and scope).
export async function attemptsCsv(scope, query = {}) {
  const f = parseFilters(query);
  const rows = await db().find('attempts', attemptFilter(scope, f, { status: 'submitted' }), { sort: { submittedAt: 1 } });
  const head = ['Student', 'Registration number', 'Department', 'Section', 'Batch', 'Exam', 'Submitted at', 'Score', 'Total marks', 'Percentage', 'Correct', 'Incorrect', 'Unanswered', 'Accuracy', 'Time taken (s)', 'Passed', 'Violations', 'Submission'];
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // no spreadsheet formula injection
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = [head.map(cell).join(',')];
  for (const a of rows) lines.push([a.studentName, a.studentCode, a.departmentName, a.sectionName, a.batchLabel, a.examTitle, a.submittedAt, a.score, a.totalMarks, a.percentage, a.correctCount, a.incorrectCount, a.unansweredCount, a.accuracy, a.timeTaken, a.passed ? 'yes' : 'no', a.violationCount || 0, a.submitReason].map(cell).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}
