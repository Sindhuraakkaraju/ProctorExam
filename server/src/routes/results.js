// Faculty Results & Analytics dashboard API. All filtering, paging, counting and class
// summaries run in the database; every query is limited to the faculty member's scope.
//   GET /api/results            ?departmentId&sectionId&batchId&examId&from&to&q&status&page&pageSize&sort
//   GET /api/results/options    departments/sections/batches/exams the user may filter by
//   GET /api/results/export.csv same filters, all matching rows (max 20 000) as CSV
// Department/section/batch filters use the class SNAPSHOT stored on each attempt, so a
// student's past results stay with the class they were in when they wrote the exam.
import { Router } from 'express';
import { db } from '../db/index.js';
import { requireRole } from '../middleware/auth.js';
import { scopeClause, scopeOf } from '../services/access.js';
import { loadStructure } from '../services/academic.js';
import { bad, round2, str } from '../util.js';

const router = Router();
router.use(requireRole('admin'));

export const STATUS_FILTERS = {
  all: {},
  submitted: { status: 'submitted' },
  manual: { status: 'submitted', submitReason: 'manual' },
  exit: { status: 'submitted', submitReason: 'exit' },
  timeout: { status: 'submitted', submitReason: 'timeout' },
  violation_threshold: { status: 'submitted', submitReason: 'violation_threshold' },
  auto: { status: 'submitted', submitReason: { $in: ['timeout', 'violation_threshold'] } },
  in_progress: { status: 'in_progress' },
  passed: { status: 'submitted', passed: true },
  failed: { status: 'submitted', passed: false },
  flagged: { flagged: true },
};
const SORTS = {
  started_desc: { startedAt: -1 }, started_asc: { startedAt: 1 },
  percentage_desc: { percentage: -1 }, percentage_asc: { percentage: 1 },
  name_asc: { studentName: 1 }, violations_desc: { qualifyingViolationCount: -1 },
};
const ID = /^[\w-]{1,64}$/;

// Parses a date filter. "YYYY-MM-DD" is a whole day in UTC; full ISO timestamps (sent by the
// browser for the user's local day) are used as given.
function dateBound(v, end) {
  if (!v) return null;
  const s = String(v);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T${end ? '23:59:59.999' : '00:00:00.000'}Z`) : new Date(s);
  if (Number.isNaN(d.getTime())) throw bad(`Invalid ${end ? '"to"' : '"from"'} date`);
  return d.toISOString();
}

export async function buildFilter(req) {
  const scope = await scopeOf(req);
  const f = { ...scopeClause(scope) };
  for (const k of ['departmentId', 'sectionId', 'batchId', 'examId', 'studentId']) {
    const v = req.query[k];
    if (v && v !== 'all') {
      if (!ID.test(String(v))) throw bad(`Invalid ${k}`);
      f[k] = String(v);
    }
  }
  const from = dateBound(req.query.from, false);
  const to = dateBound(req.query.to, true);
  if (from || to) f.startedAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  const status = String(req.query.status || 'all');
  if (!STATUS_FILTERS[status]) throw bad(`Unknown status filter. Use one of: ${Object.keys(STATUS_FILTERS).join(', ')}`);
  Object.assign(f, STATUS_FILTERS[status]);
  const q = str(req.query.q, 80);
  if (q) f.$and = [{ $or: [{ studentName: { $like: q } }, { studentCode: { $like: q } }] }];
  return f;
}

const rowView = (a) => ({
  _id: a._id, studentId: a.studentId, studentName: a.studentName || null, studentCode: a.studentCode || null,
  department: a.departmentName || null, section: a.sectionName || null, batch: a.batchLabel || null,
  examId: a.examId, examTitle: a.examTitle, attemptNumber: a.attemptNumber, startedAt: a.startedAt, submittedAt: a.submittedAt || null,
  status: a.status, submitReason: a.submitReason || null, score: a.score ?? null, totalMarks: a.totalMarks ?? null,
  percentage: a.percentage ?? null, passed: a.status === 'submitted' ? Boolean(a.passed) : null, timeTaken: a.timeTaken ?? null,
  violationCount: a.violationCount || 0, qualifyingViolationCount: a.qualifyingViolationCount || 0,
  flagged: Boolean(a.flagged), reviewStatus: a.review?.status || null,
});

const METRICS = {
  attempts: { op: 'count' },
  avgPercentage: { op: 'avg', field: 'percentage' },
  maxPercentage: { op: 'max', field: 'percentage' },
  minPercentage: { op: 'min', field: 'percentage' },
  passed: { op: 'countIf', field: 'passed', eq: true },
  flagged: { op: 'countIf', field: 'flagged', eq: true },
  autoByViolations: { op: 'countIf', field: 'submitReason', eq: 'violation_threshold' },
  autoByTimer: { op: 'countIf', field: 'submitReason', eq: 'timeout' },
  avgViolations: { op: 'avg', field: 'qualifyingViolationCount' },
};
const summaryView = (m) => ({
  attempts: m.attempts || 0,
  averagePercentage: m.avgPercentage === null ? null : round2(m.avgPercentage),
  highestPercentage: m.maxPercentage, lowestPercentage: m.minPercentage,
  passed: m.passed || 0, passRate: m.attempts ? round2((100 * (m.passed || 0)) / m.attempts) : null,
  flagged: m.flagged || 0, autoSubmittedByViolations: m.autoByViolations || 0, autoSubmittedByTimer: m.autoByTimer || 0,
  averageViolations: m.avgViolations === null ? null : round2(m.avgViolations),
});

router.get('/', async (req, res) => {
  const filter = await buildFilter(req);
  const pageSize = Math.min(100, Math.max(5, Number.parseInt(req.query.pageSize, 10) || 25));
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const sort = SORTS[req.query.sort] || SORTS.started_desc;
  // Summaries describe SUBMITTED attempts that match the filters (an in-progress attempt has no score).
  const submittedFilter = filter.status === 'in_progress' ? null : { ...filter, status: 'submitted' };
  const [total, rows, overall, byClass, inProgress] = await Promise.all([
    db().count('attempts', filter),
    db().find('attempts', filter, { sort, limit: pageSize, offset: (page - 1) * pageSize }),
    submittedFilter ? db().summarize('attempts', submittedFilter, { metrics: METRICS }) : [{}],
    submittedFilter ? db().summarize('attempts', submittedFilter, { groupBy: ['departmentName', 'sectionName', 'batchLabel'], metrics: METRICS }) : [],
    db().count('attempts', { ...filter, status: 'in_progress' }),
  ]);
  res.json({
    rows: rows.map(rowView),
    total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)),
    summary: { ...summaryView(overall[0] || {}), inProgress },
    byClass: byClass
      .map((g) => ({ department: g.departmentName, section: g.sectionName, batch: g.batchLabel, ...summaryView(g) }))
      .sort((a, b) => String(a.department ?? '~').localeCompare(String(b.department ?? '~')) || String(a.section ?? '').localeCompare(String(b.section ?? '')) || String(a.batch ?? '').localeCompare(String(b.batch ?? ''))),
  });
});

router.get('/options', async (req, res) => {
  const scope = await scopeOf(req);
  const structure = await loadStructure({ includeInactive: true });
  let departments = structure.departments;
  if (scope) {
    departments = departments
      .filter((d) => scope.assignments.some((a) => a.departmentId === d._id))
      .map((d) => {
        const whole = scope.assignments.some((a) => a.departmentId === d._id && !a.sectionId);
        return { ...d, sections: whole ? d.sections : d.sections.filter((s) => scope.assignments.some((a) => a.sectionId === s._id)) };
      });
  }
  const exams = (await db().find('exams', {}, { sort: { createdAt: -1 } })).map((e) => ({ _id: e._id, title: e.title, status: e.status }));
  res.json({ allDepartments: !scope, departments, batches: structure.batches, exams, statuses: Object.keys(STATUS_FILTERS) });
});

// CSV cells: quoted, and values that a spreadsheet would treat as a formula are prefixed
// with an apostrophe (CSV/formula-injection protection).
const cell = (v) => {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

router.get('/export.csv', async (req, res) => {
  const filter = await buildFilter(req);
  const rows = (await db().find('attempts', filter, { sort: SORTS[req.query.sort] || SORTS.started_desc, limit: 20000 })).map(rowView);
  const cols = [
    ['Roll number', 'studentCode'], ['Name', 'studentName'], ['Department', 'department'], ['Section', 'section'], ['Batch', 'batch'],
    ['Exam', 'examTitle'], ['Attempt', 'attemptNumber'], ['Started', 'startedAt'], ['Submitted', 'submittedAt'], ['Status', 'status'],
    ['Submission reason', 'submitReason'], ['Marks', 'score'], ['Total marks', 'totalMarks'], ['Percentage', 'percentage'],
    ['Result', (r) => (r.passed === null ? '' : r.passed ? 'PASS' : 'FAIL')], ['Time taken (s)', 'timeTaken'],
    ['Qualifying violations', 'qualifyingViolationCount'], ['All proctoring events', 'violationCount'],
    ['Flagged for review', (r) => (r.flagged ? 'YES' : 'NO')], ['Review status', 'reviewStatus'],
  ];
  const lines = [cols.map(([h]) => cell(h)).join(',')];
  for (const r of rows) lines.push(cols.map(([, k]) => cell(typeof k === 'function' ? k(r) : r[k])).join(','));
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="exam-results-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${lines.join('\r\n')}\r\n`); // BOM so Excel opens UTF-8 names correctly
});

export default router;
