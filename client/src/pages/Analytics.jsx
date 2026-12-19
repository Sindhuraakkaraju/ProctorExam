// Analytics dashboards — every number and chart comes from the server's analytics endpoints,
// which compute them from submitted attempts and recorded events (no sample values).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, download, openPdf } from '../api.js';
import { Badge, Card, Empty, ErrorBox, Icon, Loading, PageHeader, Stat, useApi, useToast } from '../components/ui.jsx';
import { BAD, BarChart, DoughnutChart, GOOD, LineChart, NEUTRAL, PALETTE, shortDate } from '../components/charts.jsx';
import { useAcademicStructure } from '../components/AcademicFields.jsx';
import { fmtDate, fmtDuration, fmtPct, SUBMIT_REASON } from '../format.js';

const pctOr = (v) => (v === null || v === undefined ? '—' : fmtPct(v));
const qs = (f) => new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();

function Filters({ value, onChange, exams = [], departments = [], search = true }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="card card-pad mb no-print" style={{ marginBottom: 18 }}>
      <div className="filter-grid">
        <div className="field"><label htmlFor="f-exam">Exam</label><select id="f-exam" className="select" value={value.examId} onChange={set('examId')}><option value="">All exams</option>{exams.map((e) => <option key={e._id} value={e._id}>{e.title}</option>)}</select></div>
        {departments.length > 0 && <div className="field"><label htmlFor="f-dep">Department</label><select id="f-dep" className="select" value={value.departmentId} onChange={set('departmentId')}><option value="">All departments</option>{departments.map((d) => <option key={d._id} value={d._id}>{d.code} — {d.name}</option>)}</select></div>}
        <div className="field"><label htmlFor="f-from">From</label><input id="f-from" type="date" className="input" value={value.from} onChange={set('from')} max={value.to || undefined} /></div>
        <div className="field"><label htmlFor="f-to">To</label><input id="f-to" type="date" className="input" value={value.to} onChange={set('to')} min={value.from || undefined} /></div>
        {search && <div className="field wide"><label htmlFor="f-q">Search student</label><input id="f-q" className="input" placeholder="Name or registration number" value={value.q} onChange={set('q')} /></div>}
        <div className="field"><label>&nbsp;</label><button className="btn" onClick={() => onChange({ examId: '', departmentId: '', from: '', to: '', q: '' })}>Clear filters</button></div>
      </div>
    </div>
  );
}

function useDebounced(value, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

function ExportButtons({ csv, pdf, name }) {
  const toast = useToast();
  const run = (fn) => fn().catch((e) => toast({ tone: 'error', title: 'Export failed', text: e.message }));
  return (
    <>
      {csv && <button className="btn" onClick={() => run(() => download(csv, `${name}.csv`))}>{Icon.download} CSV</button>}
      {pdf && <button className="btn btn-primary" onClick={() => run(() => download(pdf, `${name}.pdf`))}>{Icon.download} PDF report</button>}
    </>
  );
}

const violationColors = (n) => Array.from({ length: n }, (_, i) => ['#f43f5e', '#f59e0b', '#8b5cf6', '#0ea5e9', '#14b8a6', '#6366f1', '#64748b', '#ec4899', '#22c55e', '#1e40af'][i % 10]);

// ---------------- Faculty analytics dashboard ----------------
export function FacultyInsights() {
  const [f, setF] = useState({ examId: '', departmentId: '', from: '', to: '', q: '' });
  const df = useDebounced(f);
  const query = qs(df);
  const d = useApi(() => api(`/insights/faculty?${query}`), [query]);
  const structure = useAcademicStructure();
  const data = d.data;
  return (
    <div>
      <PageHeader title="Performance analytics" subtitle="Interactive charts from actual submitted examinations and recorded proctoring events in your access scope." actions={<ExportButtons csv={`/insights/faculty.csv?${query}`} pdf={`/insights/faculty.pdf?${query}`} name="analytics" />} />
      <Filters value={f} onChange={setF} exams={data?.exams || []} departments={structure.data?.departments || []} />
      {d.loading && !data ? <Loading /> : d.error ? <ErrorBox error={d.error} /> : <FacultyCharts data={data} />}
    </div>
  );
}

function FacultyCharts({ data }) {
  const t = data.totals;
  const c = data.charts;
  return (
    <>
      <div className="stats">
        <Stat label="Students" value={t.students} icon={Icon.users} hint="in your access scope" />
        <Stat label="Active exams" value={t.activeExams} icon={Icon.exams} tone="blue" hint={t.scheduledExams ? `${t.scheduledExams} scheduled` : 'published and open'} />
        <Stat label="Completed exams" value={t.completedExams} icon={Icon.checkCircle} tone="green" hint={`${t.attempts} submitted attempts`} />
        <Stat label="Average marks" value={pctOr(t.averageMarks)} icon={Icon.award} tone="violet" />
        <Stat label="Pass percentage" value={pctOr(t.passPercentage)} icon={Icon.target} tone="green" />
        <Stat label="Fail percentage" value={pctOr(t.failPercentage)} icon={Icon.xCircle} tone="red" />
        <Stat label="Recorded violations" value={t.violations} icon={Icon.shield} tone="amber" />
        <Stat label="Unreviewed violations" value={t.unreviewedViolations} icon={Icon.alert} tone="red" alert={t.unreviewedViolations > 0} hint={<Link to="/admin/proctoring">Review events →</Link>} />
      </div>
      <div className="grid grid-2">
        <Card title="Exam-wise average marks"><BarChart ariaLabel="Average percentage by exam" percent labels={c.examAverages.map((e) => e.title)} datasets={[{ label: 'Average %', data: c.examAverages.map((e) => e.average), color: '#6366f1' }, { label: 'Pass rate %', data: c.examAverages.map((e) => e.passRate), color: '#22c55e' }]} /></Card>
        <Card title="Pass versus fail"><DoughnutChart ariaLabel="Pass and fail counts" labels={['Pass', 'Fail']} values={[c.passFail.pass, c.passFail.fail]} colors={[GOOD, BAD]} centerLabel={{ value: pctOr(t.passPercentage), text: 'pass rate' }} /></Card>
        <Card title="Student performance trend" className="span-2"><LineChart ariaLabel="Average percentage per day" percent area labels={c.trend.map((p) => shortDate(p.date))} datasets={[{ label: 'Average %', data: c.trend.map((p) => p.average), color: '#6366f1' }, { label: 'Pass rate %', data: c.trend.map((p) => p.passRate), color: '#22c55e' }]} /></Card>
        <Card title="Examination participation"><LineChart ariaLabel="Submitted attempts per day" area labels={c.trend.map((p) => shortDate(p.date))} datasets={[{ label: 'Submitted attempts', data: c.trend.map((p) => p.attempts), color: '#0ea5e9' }]} /></Card>
        <Card title="Violation categories"><BarChart ariaLabel="Recorded violations by type" horizontal labels={c.violationCategories.map((v) => v.label)} datasets={[{ label: 'Events', data: c.violationCategories.map((v) => v.count), backgroundColor: violationColors(c.violationCategories.length) }]} empty="No proctoring violations recorded for these filters." /></Card>
        <Card title="Correct versus incorrect answers"><BarChart ariaLabel="Correct, incorrect and unanswered by exam" stacked labels={c.correctIncorrect.byExam.map((e) => e.title)} datasets={[{ label: 'Correct', data: c.correctIncorrect.byExam.map((e) => e.correct), color: GOOD }, { label: 'Incorrect', data: c.correctIncorrect.byExam.map((e) => e.incorrect), color: BAD }, { label: 'Unanswered', data: c.correctIncorrect.byExam.map((e) => e.unanswered), color: NEUTRAL }]} /></Card>
        <Card title="Department-wise performance"><BarChart ariaLabel="Average by department" percent labels={c.departments.map((x) => x.department)} datasets={[{ label: 'Average %', data: c.departments.map((x) => x.average), color: '#8b5cf6' }, { label: 'Pass rate %', data: c.departments.map((x) => x.passRate), color: '#14b8a6' }]} empty="Department data appears once students with academic details submit exams." /></Card>
      </div>
      <Card title={`Students (${data.students.length})`} className="mt" pad={false}>
        {data.students.length === 0 ? <Empty title="No submitted attempts for these filters" /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Student</th><th>Class</th><th className="right">Exams</th><th className="right">Average</th><th className="right">Accuracy</th><th className="right">Violations</th><th>Trend</th></tr></thead>
            <tbody>{data.students.map((s) => (
              <tr key={s.studentId}>
                <td><div className="cell-title">{s.name}</div><div className="xs muted mono">{s.code}</div></td>
                <td className="small">{[s.department, s.section].filter(Boolean).join(' · ') || '—'}</td>
                <td className="right tabular">{s.attempts}</td>
                <td className="right tabular"><Badge tone={s.average >= 70 ? 'green' : s.average >= 40 ? 'amber' : 'red'}>{fmtPct(s.average)}</Badge></td>
                <td className="right tabular">{pctOr(s.accuracy)}</td>
                <td className="right tabular">{s.violations}</td>
                <td><Spark points={s.trend.map((p) => p.percentage)} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}

function Spark({ points }) {
  if (points.length < 2) return <span className="xs muted">—</span>;
  const W = 90, H = 26;
  const xs = points.map((_, i) => (i * W) / (points.length - 1));
  const ys = points.map((v) => H - 2 - ((Number(v) || 0) / 100) * (H - 4));
  return <svg width={W} height={H} aria-label={`Trend: ${points.join(', ')}%`}><polyline fill="none" style={{ stroke: 'var(--accent)' }} strokeWidth="2" points={xs.map((x, i) => `${x},${ys[i]}`).join(' ')} /></svg>;
}

// ---------------- Management analytics ----------------
export function ManagementAnalytics() {
  const [f, setF] = useState({ examId: '', departmentId: '', from: '', to: '', q: '' });
  const df = useDebounced(f);
  const query = qs(df);
  const d = useApi(() => api(`/management/overview?${query}`), [query]);
  const structure = useAcademicStructure();
  const data = d.data;
  return (
    <div>
      <PageHeader title="Institution analytics" subtitle="Institution-wide figures from actual accounts, examinations, proctoring events and email deliveries." actions={<ExportButtons csv={`/insights/faculty.csv?${query}`} pdf={`/insights/management.pdf?${query}`} name="institution" />} />
      <Filters value={f} onChange={setF} exams={data?.exams || []} departments={structure.data?.departments || []} />
      {d.loading && !data ? <Loading /> : d.error ? <ErrorBox error={d.error} /> : <ManagementCharts data={data} />}
    </div>
  );
}

export function ManagementKpis({ t }) {
  return (
    <div className="stats">
      <Stat label="Registered students" value={t.students} icon={Icon.cap} />
      <Stat label="Total faculty" value={t.faculty} icon={Icon.briefcase} tone="blue" />
      <Stat label="Approved faculty" value={t.approvedFaculty} icon={Icon.checkCircle} tone="green" />
      <Stat label="Pending faculty" value={t.pendingFaculty} icon={Icon.clock} tone="amber" alert={t.pendingFaculty > 0} hint={t.pendingFaculty ? <Link to="/management/approvals">Review now →</Link> : 'nothing waiting'} />
      <Stat label="Rejected registrations" value={t.rejectedFaculty} icon={Icon.xCircle} tone="red" hint={t.suspendedFaculty ? `${t.suspendedFaculty} suspended` : undefined} />
      <Stat label="Active exams" value={t.activeExams} icon={Icon.exams} tone="violet" hint={t.scheduledExams ? `${t.scheduledExams} scheduled` : undefined} />
      <Stat label="Completed exams" value={t.completedExams} icon={Icon.award} tone="green" hint={`${t.attempts} attempts`} />
      <Stat label="Recorded violations" value={t.violations} icon={Icon.shield} tone="red" hint={`${t.autoSubmitted} auto-submitted`} />
    </div>
  );
}

function ManagementCharts({ data }) {
  const t = data.totals;
  const c = data.charts;
  const statuses = ['sent', 'pending', 'failed', 'skipped'];
  return (
    <>
      <ManagementKpis t={t} />
      <div className="stats">
        <Stat label="Examination attempts" value={t.attempts} icon={Icon.list} hint={t.inProgress ? `${t.inProgress} in progress now` : undefined} />
        <Stat label="Overall pass percentage" value={pctOr(t.passPercentage)} icon={Icon.target} tone="green" />
        <Stat label="Average marks" value={pctOr(t.averageMarks)} icon={Icon.award} tone="violet" />
        <Stat label="Report emails sent" value={c.email.reports.sent || 0} icon={Icon.mail} tone="blue" hint={`${c.email.reports.failed || 0} failed · ${c.email.reports.pending || 0} pending`} />
      </div>
      <div className="grid grid-2">
        <Card title="Performance trend" className="span-2"><LineChart ariaLabel="Average percentage and attempts per day" percent area labels={c.trend.map((p) => shortDate(p.date))} datasets={[{ label: 'Average %', data: c.trend.map((p) => p.average), color: '#6366f1' }, { label: 'Pass rate %', data: c.trend.map((p) => p.passRate), color: '#22c55e' }]} /></Card>
        <Card title="Department-wise performance"><BarChart ariaLabel="Department averages" percent labels={c.departments.map((x) => x.department)} datasets={[{ label: 'Average %', data: c.departments.map((x) => x.average), color: '#1e40af' }, { label: 'Pass rate %', data: c.departments.map((x) => x.passRate), color: '#14b8a6' }]} /></Card>
        <Card title="Pass versus fail"><DoughnutChart labels={['Pass', 'Fail']} values={[c.passFail.pass, c.passFail.fail]} colors={[GOOD, BAD]} centerLabel={{ value: pctOr(t.passPercentage), text: 'pass rate' }} /></Card>
        <Card title="Registrations per month"><BarChart ariaLabel="New accounts per month" stacked labels={c.registrations.map((r) => r.month)} datasets={[{ label: 'Students', data: c.registrations.map((r) => r.students), color: '#6366f1' }, { label: 'Faculty', data: c.registrations.map((r) => r.faculty), color: '#f59e0b' }]} /></Card>
        <Card title="Violation statistics"><BarChart ariaLabel="Violations by type" horizontal labels={c.violationCategories.map((v) => v.label)} datasets={[{ label: 'Events', data: c.violationCategories.map((v) => v.count), backgroundColor: violationColors(c.violationCategories.length) }]} empty="No proctoring violations recorded." /></Card>
        <Card title="Email report delivery"><DoughnutChart labels={statuses.map((s) => s[0].toUpperCase() + s.slice(1))} values={statuses.map((s) => c.email.reports[s] || 0)} colors={[GOOD, '#f59e0b', BAD, NEUTRAL]} empty="No report emails yet. They are created when students submit exams." /></Card>
        <Card title="Exam-wise averages"><BarChart percent labels={c.examAverages.map((e) => e.title)} datasets={[{ label: 'Average %', data: c.examAverages.map((e) => e.average), color: '#8b5cf6' }]} /></Card>
      </div>
      <Card title="Faculty activity (last 30 days)" className="mt" pad={false}>
        {data.facultyActivity.length === 0 ? <Empty title="No faculty accounts" /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Faculty</th><th>Status</th><th className="right">Sign-ins (30 days)</th><th className="right">Exams created</th><th>Last sign-in</th></tr></thead>
            <tbody>{data.facultyActivity.map((f) => <tr key={f._id}><td><div className="cell-title">{f.name}</div><div className="xs muted mono">{f.employeeId || '—'}</div></td><td><Badge tone={{ active: 'green', pending: 'amber', rejected: 'red', disabled: 'gray' }[f.status]}>{f.status}</Badge></td><td className="right tabular">{f.logins30d}</td><td className="right tabular">{f.examsCreated}</td><td className="small">{fmtDate(f.lastLoginAt)}</td></tr>)}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}

// ---------------- Student performance ----------------
export function StudentPerformance() {
  const d = useApi(() => api('/insights/me'), []);
  const toast = useToast();
  if (d.loading) return <Loading />;
  if (d.error) return <ErrorBox error={d.error} />;
  const { totals: t, subjects, trend, history } = d.data;
  const report = (h) => openPdf(`/reports/attempt/${h.attemptId}/pdf`, 'report.pdf').catch((e) => toast({ tone: 'error', title: 'Report not available', text: e.message }));
  return (
    <div>
      <PageHeader title="My performance" subtitle="Built from your submitted examinations only." />
      {t.exams === 0 ? <Card><Empty title="No submitted exams yet" text="Your performance dashboard fills in after your first exam." action={<Link className="btn btn-primary" to="/student/exams">See examinations</Link>} /></Card> : (
        <>
          <div className="stats">
            <Stat label="Exams taken" value={t.exams} icon={Icon.exams} hint={`${t.passed} passed`} />
            <Stat label="Total marks" value={`${t.marksObtained} / ${t.marksPossible}`} icon={Icon.award} tone="violet" hint={`${pctOr(t.percentage)} overall`} />
            <Stat label="Average percentage" value={pctOr(t.averagePercentage)} icon={Icon.chartLine} tone="blue" />
            <Stat label="Accuracy" value={pctOr(t.accuracy)} icon={Icon.target} tone="green" hint={`${t.correct} correct · ${t.incorrect} incorrect`} />
            <Stat label="Time spent" value={fmtDuration(t.totalTime)} icon={Icon.clock} tone="amber" />
          </div>
          <div className="grid grid-2">
            <Card title="Performance trend" className="span-2"><LineChart percent area labels={trend.map((p) => shortDate(p.date))} datasets={[{ label: 'Percentage', data: trend.map((p) => p.percentage), color: '#6366f1' }, { label: 'Accuracy', data: trend.map((p) => p.accuracy), color: '#22c55e' }]} /></Card>
            <Card title="Subject-wise performance"><BarChart percent labels={subjects.map((s) => s.subject)} datasets={[{ label: 'Average %', data: subjects.map((s) => s.average), backgroundColor: subjects.map((_, i) => PALETTE[i % PALETTE.length]) }]} legend={false} /></Card>
            <Card title="Correct versus incorrect"><DoughnutChart labels={['Correct', 'Incorrect']} values={[t.correct, t.incorrect]} colors={[GOOD, BAD]} centerLabel={{ value: pctOr(t.accuracy), text: 'accuracy' }} /></Card>
          </div>
          <Card title="Examination history" className="mt" pad={false}>
            <div className="table-wrap"><table>
              <thead><tr><th>Exam</th><th>Date</th><th className="right">Marks</th><th className="right">%</th><th className="right">Correct / incorrect</th><th className="right">Accuracy</th><th className="right">Time</th><th>Result</th><th /></tr></thead>
              <tbody>{history.map((h) => (
                <tr key={h.attemptId}>
                  <td><div className="cell-title">{h.examTitle}</div><div className="xs muted">{h.subject}</div></td>
                  <td className="small nowrap">{fmtDate(h.submittedAt)}</td>
                  <td className="right tabular">{h.score}/{h.totalMarks}</td>
                  <td className="right tabular">{fmtPct(h.percentage)}</td>
                  <td className="right tabular">{h.correct} / {h.incorrect}</td>
                  <td className="right tabular">{pctOr(h.accuracy)}</td>
                  <td className="right tabular">{fmtDuration(h.timeTaken)}</td>
                  <td><Badge tone={h.passed ? 'green' : 'red'}>{h.passed ? 'Pass' : 'Fail'}</Badge> {h.submitReason !== 'manual' && SUBMIT_REASON[h.submitReason] && <Badge tone={SUBMIT_REASON[h.submitReason][0]}>{SUBMIT_REASON[h.submitReason][1]}</Badge>}</td>
                  <td className="actions"><Link className="btn btn-sm" to={`/student/result/${h.attemptId}`}>View</Link><button className="btn btn-sm" onClick={() => report(h)}>{Icon.download} PDF</button></td>
                </tr>
              ))}</tbody>
            </table></div>
          </Card>
        </>
      )}
    </div>
  );
}
