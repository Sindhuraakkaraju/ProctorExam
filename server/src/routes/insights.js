// Analytics dashboards (actual database records only).
//   GET /api/insights/faculty[.csv|.pdf]     faculty (scoped) / management (all)
//   GET /api/insights/management.pdf         management only
//   GET /api/insights/me                     a student's own performance
import { Router } from 'express';
import { requireManagement, requireRole } from '../middleware/auth.js';
import { scopeOf } from '../services/access.js';
import { attemptsCsv, facultyDashboard, managementOverview, studentDashboard } from '../services/insights.js';
import { analyticsPdf } from '../services/analyticsPdf.js';
import { sweepExpiredAttempts } from './attempts.js';

const router = Router();
const na = (v, suffix = '') => (v === null || v === undefined ? '—' : `${v}${suffix}`);
const filterText = (f) => [f.from && `from ${f.from}`, f.to && `to ${f.to}`, f.examId && 'one exam', f.departmentId && 'one department', f.q && `students matching "${f.q}"`].filter(Boolean).join(', ') || 'all records';

router.get('/me', requireRole('student'), async (req, res) => {
  await sweepExpiredAttempts();
  res.json(await studentDashboard(req.user._id));
});

router.get('/faculty', requireRole('admin'), async (req, res) => res.json(await facultyDashboard(await scopeOf(req), req.query)));

router.get('/faculty.csv', requireRole('admin'), async (req, res) => {
  res.set('Content-Disposition', `attachment; filename="proctorexam-analytics-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.type('text/csv; charset=utf-8').send(await attemptsCsv(await scopeOf(req), req.query));
});

router.get('/faculty.pdf', requireRole('admin'), async (req, res) => {
  const d = await facultyDashboard(await scopeOf(req), req.query);
  const t = d.totals;
  const pdf = await analyticsPdf({
    title: 'Performance analytics',
    subtitle: `${req.user.name} · ${filterText(d.filters)}`,
    figures: [['Students', t.students], ['Active exams', t.activeExams], ['Completed exams', t.completedExams], ['Submitted attempts', t.attempts], ['Average marks', na(t.averageMarks, ' %')], ['Pass / fail', `${na(t.passPercentage, ' %')} / ${na(t.failPercentage, ' %')}`], ['Recorded violations', t.violations], ['Unreviewed violations', t.unreviewedViolations]],
    tables: [
      { title: 'Exam-wise results', head: ['Exam', 'Attempts', 'Average %', 'Pass rate %', 'Correct', 'Incorrect'], widths: [190, 55, 60, 65, 70, 67], rows: d.charts.examAverages.map((e) => [e.title, e.attempts, e.average, e.passRate, e.correct, e.incorrect]) },
      { title: 'Department-wise performance', head: ['Department', 'Attempts', 'Average %', 'Pass rate %'], rows: d.charts.departments.map((x) => [x.department, x.attempts, x.average, x.passRate]) },
      { title: 'Violation categories', head: ['Event', 'Count'], rows: d.charts.violationCategories.map((v) => [v.label, v.count]) },
      { title: 'Students', head: ['Student', 'Reg. no.', 'Exams', 'Average %', 'Accuracy %', 'Violations'], widths: [150, 90, 50, 60, 70, 87], rows: d.students.map((s) => [s.name, s.code, s.attempts, s.average, s.accuracy, s.violations]) },
    ],
  });
  res.set('Content-Disposition', `attachment; filename="proctorexam-analytics-${new Date().toISOString().slice(0, 10)}.pdf"`);
  res.type('application/pdf').send(pdf);
});

router.get('/management.pdf', requireManagement, async (req, res) => {
  const d = await managementOverview(req.query);
  const t = d.totals;
  const pdf = await analyticsPdf({
    title: 'Institution overview',
    subtitle: filterText(d.filters),
    figures: [['Students', t.students], ['Faculty', t.faculty], ['Approved faculty', t.approvedFaculty], ['Pending faculty', t.pendingFaculty], ['Rejected', t.rejectedFaculty], ['Active exams', t.activeExams], ['Completed exams', t.completedExams], ['Attempts', t.attempts], ['Pass percentage', na(t.passPercentage, ' %')], ['Average marks', na(t.averageMarks, ' %')], ['Violations', t.violations], ['Auto-submitted', t.autoSubmitted]],
    tables: [
      { title: 'Department-wise performance', head: ['Department', 'Attempts', 'Average %', 'Pass rate %'], rows: d.charts.departments.map((x) => [x.department, x.attempts, x.average, x.passRate]) },
      { title: 'Exam-wise results', head: ['Exam', 'Attempts', 'Average %', 'Pass rate %'], rows: d.charts.examAverages.map((e) => [e.title, e.attempts, e.average, e.passRate]) },
      { title: 'Violation categories', head: ['Event', 'Count'], rows: d.charts.violationCategories.map((v) => [v.label, v.count]) },
      { title: 'Faculty activity (last 30 days)', head: ['Faculty', 'Employee ID', 'Status', 'Sign-ins', 'Exams created', 'Last sign-in'], widths: [130, 80, 60, 55, 70, 112], rows: d.facultyActivity.map((f) => [f.name, f.employeeId, f.status, f.logins30d, f.examsCreated, f.lastLoginAt ? f.lastLoginAt.slice(0, 16).replace('T', ' ') : '—']) },
      { title: 'Report email delivery', head: ['Status', 'Reports', 'Other emails'], rows: ['pending', 'sent', 'failed', 'skipped'].map((s) => [s, d.charts.email.reports[s] || 0, d.charts.email.messages[s] || 0]) },
    ],
  });
  res.set('Content-Disposition', `attachment; filename="proctorexam-institution-${new Date().toISOString().slice(0, 10)}.pdf"`);
  res.type('application/pdf').send(pdf);
});

export default router;
