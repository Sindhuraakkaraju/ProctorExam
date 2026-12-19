import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { Badge, Card, Empty, ErrorBox, Icon, Loading, Stat, useApi } from '../../components/ui.jsx';
import ResultView from '../../components/ResultView.jsx';
import AnalyticsView, { HistoryTable } from '../../components/AnalyticsView.jsx';
import { fmtDate, fmtPct } from '../../format.js';

const AVAIL = {
  available: ['blue', 'Available'],
  in_progress: ['amber', 'In progress'],
  upcoming: ['gray', 'Upcoming'],
  completed: ['green', 'Completed'],
};

function ExamCard({ e }) {
  const [tone, label] = AVAIL[e.availability];
  return (
    <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="row between">
        <Badge tone={tone}>{label}</Badge>
        <span className="xs muted">{e.subject}</span>
      </div>
      <h3>{e.title}</h3>
      <p className="small muted" style={{ flex: 1 }}>{e.description}</p>
      <div className="row small muted">
        <span>{e.questionCount} questions</span>·<span>{e.totalMarks} marks</span>·<span>{e.duration} min</span>
        {e.codingCount > 0 && <Badge tone="violet">{e.codingCount} coding</Badge>}
      </div>
      {e.scheduledAt && <div className="xs muted">Opens {fmtDate(e.scheduledAt)}</div>}
      <div className="xs faint">Attempts used: {e.attemptsUsed} of {e.maxAttempts}</div>
      <div className="row">
        {e.availability === 'available' && <Link className="btn btn-primary" to={`/student/exam/${e._id}`}>{e.attemptsUsed ? 'Retake exam' : 'View instructions & start'}</Link>}
        {e.availability === 'in_progress' && <Link className="btn btn-primary" to={`/student/exam/${e._id}`}>Resume exam</Link>}
        {e.availability === 'upcoming' && <button className="btn" disabled>Not open yet</button>}
        {e.lastSubmitted && <Link className="btn" to={`/student/result/${e.lastSubmitted._id}`}>Result · {fmtPct(e.lastSubmitted.percentage)}</Link>}
      </div>
    </div>
  );
}

// Subjects of the student's registered department (from the server, which reads the department
// from the student's account: a change made by faculty/management shows on the next load).
function DepartmentSubjects({ data }) {
  if (!data?.department) return <p className="small muted">Your department is not set yet. Complete your academic profile to see your subjects.</p>;
  if (!data.subjects.length) return <p className="small muted">No subjects are listed for {data.department.name} yet.</p>;
  return (
    <div className="subject-chips" data-testid="dept-subjects">
      {data.subjects.map((s) => (
        <span key={s._id} className="subject-chip" style={{ paddingRight: 10 }} title={`${s.code}${s.specializationName ? ` · ${s.specializationName}` : ''}`}>
          {s.name}{s.examCount > 0 && <> <Badge tone="blue">{s.examCount} exam{s.examCount === 1 ? '' : 's'}</Badge></>}
        </span>
      ))}
    </div>
  );
}

export function StudentDashboard() {
  const { user } = useAuth();
  const exams = useApi(() => api('/exams'));
  const an = useApi(() => api('/analytics/me'));
  const subjects = useApi(() => api('/subjects/student'));
  if (exams.loading || an.loading) return <Loading />;
  if (exams.error || an.error) return <ErrorBox error={exams.error || an.error} />;
  const open = exams.data.filter((e) => e.availability === 'available' || e.availability === 'in_progress');
  const a = an.data;
  return (
    <>
      <div className="hero-card" style={{ marginBottom: 20 }}>
        <p className="small" style={{ opacity: 0.85 }}>{user.studentId}{user.academic ? ` · ${user.academic.departmentCode}-${user.academic.sectionName}` : ''}</p>
        <h1 style={{ fontSize: '1.6rem', margin: '4px 0 8px' }}>Welcome, {user.name.split(' ')[0]}</h1>
        <p>{open.length ? `${open.length} examination${open.length === 1 ? ' is' : 's are'} open for you.` : 'No examinations are open right now.'} Run the system check before an exam to make sure your camera and connection are ready.</p>
        <div className="row mt">
          <Link className="btn btn-light" to="/student/exams">{Icon.exams} View examinations</Link>
          <Link className="btn" to="/student/performance">{Icon.chartLine} My performance</Link>
          <Link className="btn" to="/student/camera-check">{Icon.camera} System check</Link>
        </div>
      </div>
      <div className="stats">
        <Stat label="Available exams" value={open.length} icon={Icon.exams} />
        <Stat label="Completed exams" value={a.completedExams} icon={Icon.checkCircle} tone="green" />
        <Stat label="Average score" value={a.completedExams ? fmtPct(a.averageScore) : '—'} icon={Icon.award} tone="violet" />
        <Stat label="Accuracy" value={a.completedExams ? fmtPct(a.accuracy) : '—'} icon={Icon.target} tone="blue" />
        <Stat label="Proctoring events" value={a.totalViolations} hint={a.completedExams ? 'across completed exams' : 'no exams yet'} icon={Icon.shield} tone="amber" />
      </div>
      <div className="grid grid-2">
        <Card title="Available examinations" actions={<Link className="small" to="/student/exams">All exams →</Link>}>
          {open.length === 0 ? <Empty title="No exams available right now" /> : (
            <div className="stack" style={{ gap: 10 }}>
              {open.map((e) => (
                <div key={e._id} className="row between" style={{ borderBottom: '1px solid var(--border)', paddingBottom: 10 }}>
                  <div>
                    <div className="cell-title">{e.title}</div>
                    <div className="xs muted">{e.subject ? `${e.subject} · ` : ''}{e.questionCount} questions · {e.totalMarks} marks · {e.duration} min</div>
                  </div>
                  <Link className="btn btn-sm btn-primary" to={`/student/exam/${e._id}`}>{e.availability === 'in_progress' ? 'Resume' : 'Start'}</Link>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card title="Integrity summary">
          {a.completedExams === 0 ? <p className="small muted">No exams completed yet.</p> : (
            <>
              <p className="small">{a.totalViolations === 0 ? 'No proctoring events were recorded in your completed exams.' : `${a.totalViolations} proctoring event(s) recorded across ${a.history.filter((h) => h.violationCount).length} exam(s). Faculty review these events; they are not automatic proof of misconduct.`}</p>
              <div className="stack mt" style={{ gap: 6 }}>
                {a.history.slice(0, 4).map((h) => (
                  <div key={h.attemptId} className="row between small"><span>{h.examTitle}</span><Badge tone={h.violationCount ? 'amber' : 'green'}>{h.violationCount} event(s)</Badge></div>
                ))}
              </div>
            </>
          )}
        </Card>
      </div>
      <Card className="mt" title={subjects.data?.department ? `My subjects — ${subjects.data.department.name}` : 'My subjects'} actions={subjects.data?.subjects?.length ? <span className="xs muted">{subjects.data.subjects.length} subjects</span> : null}>
        {subjects.loading ? <Loading /> : subjects.error ? <ErrorBox error={subjects.error} /> : <DepartmentSubjects data={subjects.data} />}
      </Card>
      <Card className="mt" title="Recent results" pad={false} actions={<Link className="small" to="/student/history">Full history →</Link>}>
        <HistoryTable history={a.history.slice(0, 5)} resultLink="/student/result" />
      </Card>
    </>
  );
}

export function StudentExams() {
  const exams = useApi(() => api('/exams'));
  const subjects = useApi(() => api('/subjects/student'));
  const [subjectId, setSubjectId] = useState('');
  if (exams.loading) return <Loading />;
  if (exams.error) return <ErrorBox error={exams.error} />;
  // Subject filter: the subjects of the student's department (the server already returns only
  // exams of that department, plus general exams that are not linked to a subject).
  const deptSubjects = subjects.data?.subjects || [];
  const withExams = deptSubjects.filter((s) => exams.data.some((e) => e.subjectId === s._id));
  const general = exams.data.filter((e) => !e.subjectId || !deptSubjects.some((s) => s._id === e.subjectId));
  const shown = subjectId === '' ? exams.data : subjectId === 'general' ? general : exams.data.filter((e) => e.subjectId === subjectId);
  return (
    <>
      <div className="page-head">
        <div><h1>Examinations</h1><p className="muted">Published examinations available to you{subjects.data?.department ? ` — ${subjects.data.department.name}` : ''}.</p></div>
        {exams.data.length > 0 && (
          <div className="field" style={{ minWidth: 240 }}>
            <label htmlFor="exam-subject-filter">Subject</label>
            <select id="exam-subject-filter" className="select" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              <option value="">All my subjects ({exams.data.length})</option>
              {withExams.map((s) => <option key={s._id} value={s._id}>{s.name} ({exams.data.filter((e) => e.subjectId === s._id).length})</option>)}
              {general.length > 0 && <option value="general">General / other ({general.length})</option>}
            </select>
          </div>
        )}
      </div>
      {exams.data.length === 0 ? <Card><Empty title="No examinations published yet" /></Card> : shown.length === 0 ? <Card><Empty title="No examinations for this subject" /></Card> : (
        <div className="grid grid-3">{shown.map((e) => <ExamCard key={e._id} e={e} />)}</div>
      )}
    </>
  );
}

export function StudentResult() {
  const { id } = useParams();
  const location = useLocation();
  const r = useApi(() => api(`/attempts/${id}`), [id]);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  return (
    <>
      <div className="page-head no-print">
        <Link to="/student/history" className="small">← Exam history</Link>
        <div className="row"><Link className="btn" to="/student/analytics">Performance analytics</Link><button className="btn" onClick={() => window.print()}>Print</button></div>
      </div>
      {/* The reason comes from the server's record of the attempt, not from the browser. */}
      {location.state?.fromExam && r.data.submitReason === 'violation_threshold' && (
        <div className="error-box mb" role="alert"><strong>Your exam was submitted automatically.</strong> {r.data.autoSubmitAt || 3} qualifying proctoring violations were recorded, which is the limit for this exam. Your saved answers were evaluated as usual, and faculty will review the recorded events. This attempt cannot be continued.</div>
      )}
      {location.state?.fromExam && r.data.submitReason === 'timeout' && <div className="warn-box mb">Time ran out, so your exam was submitted automatically with your saved answers.</div>}
      {location.state?.fromExam && r.data.submitReason === 'exit' && <div className="info-box mb">You left the exam, so it was submitted with your saved answers.</div>}
      {location.state?.fromExam && <div className="info-box mb no-print">Proctoring has stopped and your camera and microphone have been released.</div>}
      <ResultView result={r.data} />
    </>
  );
}

export function StudentAnalytics() {
  const r = useApi(() => api('/analytics/me'));
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  return (
    <>
      <div className="page-head"><div><h1>Performance analytics</h1><p className="muted">Calculated from your submitted attempts.</p></div></div>
      <AnalyticsView data={r.data} resultLink="/student/result" aiBody={{}} />
    </>
  );
}

export function StudentHistory() {
  const r = useApi(() => api('/analytics/me'));
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  return (
    <>
      <div className="page-head"><div><h1>Exam history</h1><p className="muted">All your submitted examinations.</p></div></div>
      <Card pad={false}><HistoryTable history={r.data.history} resultLink="/student/result" /></Card>
    </>
  );
}
