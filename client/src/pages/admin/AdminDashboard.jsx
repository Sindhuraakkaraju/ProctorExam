import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { Avatar, Badge, Card, Empty, ErrorBox, FlagBadge, Icon, Loading, SeverityBadge, Stat, useApi } from '../../components/ui.jsx';
import { fmtDate, fmtPct, VIOLATION_LABELS } from '../../format.js';
import SystemStatus from '../../components/SystemStatus.jsx';

export default function AdminDashboard() {
  const { user } = useAuth();
  const r = useApi(() => api('/analytics/overview'));
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const { totals, recentAttempts, recentViolations } = r.data;
  return (
    <>
      <div className="hero-card" style={{ marginBottom: 20 }}>
        <p className="small" style={{ opacity: 0.85 }}>{user.role === 'management' ? 'Management' : 'Faculty'} dashboard</p>
        {user.role === 'admin' ? (
          <div className="row" style={{ gap: 14, margin: '4px 0 8px', alignItems: 'center' }} data-testid="dashboard-faculty-photo">
            <Avatar user={user} size="md" />
            <div>
              <h1 style={{ fontSize: '1.6rem', margin: 0 }}>Welcome, {user.name}</h1>
              {!user.hasPhoto && <Link className="xs" style={{ color: 'inherit', opacity: 0.85, textDecoration: 'underline' }} to="/settings?tab=photo">Add a profile photo</Link>}
            </div>
          </div>
        ) : <h1 style={{ fontSize: '1.6rem', margin: '4px 0 8px' }}>Welcome, {user.name}</h1>}
        <p>{totals.inProgressAttempts ? `${totals.inProgressAttempts} attempt${totals.inProgressAttempts === 1 ? ' is' : 's are'} in progress right now. ` : ''}{totals.pendingReviews ? `${totals.pendingReviews} flagged attempt${totals.pendingReviews === 1 ? '' : 's'} await review.` : 'No flagged attempts await review.'}</p>
        <div className="row mt">
          <Link className="btn btn-light" to="/admin/exams/create">{Icon.plus} Create exam</Link>
          <Link className="btn" to="/admin/insights">{Icon.chartLine} Analytics</Link>
          <Link className="btn" to="/admin/proctoring">{Icon.shield} Violation monitoring</Link>
        </div>
      </div>
      <div className="stats">
        <Stat label="Examinations" value={totals.exams} hint={`${totals.publishedExams} published`} icon={Icon.exams} />
        <Stat label="Candidates" value={totals.candidates} icon={Icon.users} tone="blue" />
        <Stat label="Completed attempts" value={totals.completedAttempts} hint={totals.inProgressAttempts ? `${totals.inProgressAttempts} in progress now` : 'none in progress'} icon={Icon.checkCircle} tone="green" />
        <Stat label="Average score" value={totals.completedAttempts ? fmtPct(totals.averageScore) : '—'} icon={Icon.award} tone="violet" />
        <Stat label="Proctoring events" value={totals.violations} hint={`${totals.attemptsWithEvents} attempt(s) with events`} icon={Icon.shield} tone="amber" />
        <Stat label="Flagged for review" value={totals.flaggedAttempts} hint={totals.pendingReviews ? `${totals.pendingReviews} awaiting review` : 'none awaiting review'} alert={totals.pendingReviews > 0} icon={Icon.flag} tone="red" />
      </div>
      {user.role === 'management' && totals.pendingFaculty > 0 && (
        <div className="info-box mb row between">
          <span><strong>{totals.pendingFaculty} faculty registration(s)</strong> awaiting your approval.</span>
          <Link className="btn btn-sm" to="/management/approvals">Review registrations</Link>
        </div>
      )}
      {totals.pendingReviews > 0 && (
        <div className="warn-box mb row between">
          <span><strong>{totals.pendingReviews} attempt(s)</strong> reached the repeated-violation threshold and await faculty review.</span>
          <Link className="btn btn-sm" to="/admin/results?outcome=pending">Review flagged attempts</Link>
        </div>
      )}
      <div className="grid grid-2">
        <Card title="Recent activity" pad={false} actions={<Link className="small" to="/admin/results">All results →</Link>}>
          {recentAttempts.length === 0 ? <Empty title="No attempts yet" text="Attempts appear here as students take exams." /> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Candidate</th><th>Exam</th><th>Status</th><th className="right">Score</th></tr></thead>
              <tbody>{recentAttempts.map((a) => (
                <tr key={a._id}>
                  <td><div className="cell-title">{a.studentName}</div><div className="xs muted">{a.studentCode}</div></td>
                  <td><div>{a.examTitle}</div><div className="xs muted">{fmtDate(a.submittedAt || a.startedAt)}</div></td>
                  <td><div className="row" style={{ gap: 4 }}>{a.status === 'submitted' ? <Badge tone="green">Submitted</Badge> : <Badge tone="amber">In progress</Badge>}<FlagBadge attempt={a} /></div></td>
                  <td className="right">{a.status === 'submitted' ? <Link to={`/admin/results/${a._id}`}>{fmtPct(a.percentage)}</Link> : '—'}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
        <Card title="Recent proctoring events" pad={false} actions={<Link className="small" to="/admin/proctoring">View all →</Link>}>
          {recentViolations.length === 0 ? <Empty title="No proctoring events" text="Tab switches, focus loss and device interruptions will appear here." /> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Candidate</th><th>Event</th><th>Severity</th><th>Time</th></tr></thead>
              <tbody>{recentViolations.map((v) => (
                <tr key={v._id}>
                  <td><div className="cell-title">{v.studentName}</div><div className="xs muted">{v.studentCode}</div></td>
                  <td>{VIOLATION_LABELS[v.type]}{v.questionNumber && <div className="xs muted">at Q{v.questionNumber}</div>}</td>
                  <td><SeverityBadge severity={v.severity} /></td>
                  <td className="xs nowrap">{fmtDate(v.timestamp)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
      </div>
      <SystemStatus />
    </>
  );
}
