// Management console: dashboard, faculty approvals, faculty accounts (suspend / reactivate /
// revoke access, history, activity), account requests, announcements and the audit log.
// All permissions are enforced by the server (/api/management requires the management role).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { Avatar, Badge, Card, ConfirmModal, Empty, ErrorBox, Field, Icon, Loading, Modal, PageHeader, useApi, useToast } from '../../components/ui.jsx';
import { BarChart, DoughnutChart, GOOD, BAD, LineChart, shortDate } from '../../components/charts.jsx';
import { useAcademicStructure } from '../../components/AcademicFields.jsx';
import FaceReview from '../../components/FaceReview.jsx';
import { AccessChooser, accessText } from '../admin/AdminFaculty.jsx';
import { ManagementKpis } from '../Analytics.jsx';
import { useAuth } from '../../auth.jsx';
import { fmtDate, fmtPct } from '../../format.js';

export const STATUS = { pending: ['amber', 'Pending approval'], active: ['green', 'Approved'], rejected: ['red', 'Rejected'], disabled: ['gray', 'Suspended'] };
const BIO = { approved: ['green', 'Verified'], pending: ['amber', 'Awaiting verification'], rejected: ['red', 'Rejected'], 'not-enrolled': ['gray', 'Not enrolled'] };

export function ManagementDashboard() {
  const { user } = useAuth();
  const d = useApi(() => api('/management/overview'), []);
  const pend = useApi(() => api('/management/faculty?status=pending'), []);
  if (d.loading) return <Loading />;
  if (d.error) return <ErrorBox error={d.error} />;
  const t = d.data.totals;
  const c = d.data.charts;
  return (
    <div>
      <div className="hero-card mb" style={{ marginBottom: 20 }}>
        <p className="small" style={{ opacity: 0.85 }}>Management console</p>
        <h1 style={{ fontSize: '1.6rem', margin: '4px 0 8px' }}>Welcome, {user.name.split(' ')[0]}</h1>
        <p>{t.pendingFaculty ? `${t.pendingFaculty} faculty registration${t.pendingFaculty === 1 ? ' is' : 's are'} waiting for your decision.` : 'No faculty registrations are waiting.'} {t.inProgress ? `${t.inProgress} exam attempt${t.inProgress === 1 ? ' is' : 's are'} in progress right now.` : ''}</p>
        <div className="row mt">
          <Link className="btn btn-light" to="/management/approvals">{Icon.checkCircle} Review faculty</Link>
          <Link className="btn" to="/management/analytics">{Icon.chartLine} Institution analytics</Link>
        </div>
      </div>
      <ManagementKpis t={t} />
      <div className="grid grid-3">
        <Card title="Overall examination statistics" className="span-2">
          <LineChart percent area labels={c.trend.map((p) => shortDate(p.date))} datasets={[{ label: 'Average %', data: c.trend.map((p) => p.average), color: '#6366f1' }, { label: 'Pass rate %', data: c.trend.map((p) => p.passRate), color: '#22c55e' }]} />
          <div className="row mt small muted" style={{ gap: 18 }}><span>Attempts: <strong>{t.attempts}</strong></span><span>Average marks: <strong>{t.averageMarks === null ? '—' : fmtPct(t.averageMarks)}</strong></span><span>Pass: <strong>{t.passPercentage === null ? '—' : fmtPct(t.passPercentage)}</strong></span><span>Flagged: <strong>{t.flaggedAttempts}</strong></span></div>
        </Card>
        <Card title="Faculty accounts"><DoughnutChart height="sm" labels={['Approved', 'Pending', 'Rejected', 'Suspended']} values={[t.approvedFaculty, t.pendingFaculty, t.rejectedFaculty, t.suspendedFaculty]} colors={[GOOD, '#f59e0b', BAD, '#94a3b8']} centerLabel={{ value: t.faculty, text: 'faculty' }} empty="No faculty accounts yet." /></Card>
        <Card title="Pending registrations" className="span-2" actions={<Link className="btn btn-sm" to="/management/approvals">Open approvals</Link>} pad={false}>
          {pend.loading ? <Loading /> : !pend.data?.faculty.length ? <Empty title="Nothing waiting" text="New faculty registrations appear here." /> : (
            <div className="table-wrap"><table><tbody>{pend.data.faculty.slice(0, 6).map((f) => (
              <tr key={f._id}><td><div className="person"><Avatar userId={f._id} name={f.name} user={{ _id: f._id, name: f.name, hasPhoto: f.hasPhoto }} /><div><div className="cell-title">{f.name}</div><div className="xs muted">{f.designation} · {f.employeeId}</div></div></div></td><td className="small">{f.homeDepartment}</td><td className="small muted">{fmtDate(f.createdAt)}</td></tr>
            ))}</tbody></table></div>
          )}
        </Card>
        <Card title="Violations by type"><BarChart height="sm" horizontal labels={c.violationCategories.slice(0, 6).map((v) => v.label)} datasets={[{ label: 'Events', data: c.violationCategories.slice(0, 6).map((v) => v.count), color: '#f43f5e' }]} empty="No violations recorded." /></Card>
      </div>
    </div>
  );
}

// ---------- approvals and faculty accounts ----------
function useFaculty(status) {
  const [q, setQ] = useState('');
  const [dep, setDep] = useState('');
  const query = new URLSearchParams(Object.entries({ status, q, departmentId: dep }).filter(([, v]) => v)).toString();
  const r = useApi(() => api(`/management/faculty?${query}`), [query]);
  return { r, q, setQ, dep, setDep };
}

function FacultyFilters({ q, setQ, dep, setDep, status, setStatus, counts }) {
  const structure = useAcademicStructure();
  return (
    <div className="card card-pad mb" style={{ marginBottom: 16 }}>
      <div className="filter-grid">
        <div className="field wide"><label htmlFor="fq">Search</label><input id="fq" className="input" placeholder="Name, email, employee ID or designation" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="field"><label htmlFor="fd">Department</label><select id="fd" className="select" value={dep} onChange={(e) => setDep(e.target.value)}><option value="">All departments</option>{(structure.data?.departments || []).map((d) => <option key={d._id} value={d._id}>{d.code}</option>)}</select></div>
        {setStatus && <div className="field"><label htmlFor="fs">Status</label><select id="fs" className="select" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All ({counts?.all ?? '…'})</option>{Object.entries(STATUS).map(([k, [, l]]) => <option key={k} value={k}>{l} ({counts?.[k] ?? 0})</option>)}</select></div>}
      </div>
    </div>
  );
}

function DecisionModal({ faculty, action, onClose, onDone }) {
  const toast = useToast();
  const structure = useAcademicStructure();
  const [note, setNote] = useState('');
  const [access, setAccess] = useState({ accessScope: 'assigned', assignments: faculty.homeDepartmentId ? [{ departmentId: faculty.homeDepartmentId, sectionId: null }] : [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const needsNote = action === 'reject';
  const titles = { approve: `Approve ${faculty.name}`, reject: `Reject ${faculty.name}'s registration`, suspend: `Suspend ${faculty.name}`, reactivate: `Reactivate ${faculty.name}`, revoke: `Revoke ${faculty.name}'s data access`, 'set-access': `Change ${faculty.name}'s data access` };
  const text = {
    approve: 'The account becomes active and the faculty member is emailed. Choose what student data they may see.',
    reject: 'The applicant is emailed with your reason and can correct and resubmit the registration.',
    suspend: 'The account is signed out everywhere and cannot sign in until reactivated. Exams they created are kept.',
    reactivate: 'The account can sign in again with its previous data access.',
    revoke: 'The account stays active but loses access to all student data (no departments assigned) and is signed out.',
    'set-access': 'The new access applies from their next sign-in (they are signed out now).',
  };
  const submit = async () => {
    if (needsNote && note.trim().length < 3) return setError('Give a reason for the rejection');
    setBusy(true); setError(null);
    try {
      const body = { action, note: note.trim() || undefined, ...(action === 'approve' || action === 'set-access' ? access : {}) };
      await api(`/management/faculty/${faculty._id}`, { method: 'PATCH', body });
      toast({ tone: 'success', title: 'Saved', text: `${faculty.name}: ${action === 'set-access' ? 'access updated' : `${action}d`.replace('ed d', 'ed').replace('ved', 'ved')}` });
      onDone();
    } catch (ex) { setError(ex.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={titles[action]} onClose={onClose} footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className={`btn ${['reject', 'suspend', 'revoke'].includes(action) ? 'btn-danger-solid' : 'btn-primary'}`} onClick={submit} disabled={busy}>{busy ? 'Saving…' : titles[action].split(' ')[0]}</button></>}>
      <p className="small muted mb">{text[action]}</p>
      {(action === 'approve' || action === 'set-access') && structure.data && <div className="mb"><AccessChooser value={access} onChange={setAccess} structure={structure.data} homeDepartmentId={faculty.homeDepartmentId} /></div>}
      <Field id="dnote" label={needsNote ? 'Reason (shown to the applicant)' : 'Note (optional, kept in the history)'}><textarea id="dnote" className="textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
      <ErrorBox error={error} />
    </Modal>
  );
}

function FacultyDetail({ id, onClose, onAction }) {
  const d = useApi(() => api(`/management/faculty/${id}`), [id]);
  return (
    <Modal wide title="Faculty details" onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      {d.loading ? <Loading /> : d.error ? <ErrorBox error={d.error} /> : (() => {
        const f = d.data;
        return (
          <div className="stack">
            <div className="row" style={{ gap: 18 }}>
              <Avatar user={{ _id: f._id, name: f.name, hasPhoto: f.hasPhoto }} size="lg" />
              <div style={{ flex: 1 }}>
                <h2 style={{ fontSize: '1.2rem' }}>{f.name} {f.demo && <Badge tone="amber">Demo</Badge>}</h2>
                <div className="row mt-s"><Badge tone={STATUS[f.status][0]}>{STATUS[f.status][1]}</Badge><Badge tone={BIO[f.biometric]?.[0] || 'gray'}>Biometric: {BIO[f.biometric]?.[1] || f.biometric}</Badge></div>
              </div>
              <FacultyActions f={f} onAction={onAction} />
            </div>
            <div className="kv">
              <div><span>Employee ID</span><b>{f.employeeId || '—'}</b></div>
              <div><span>Official email</span><b>{f.email}</b></div>
              <div><span>Designation</span><b>{f.designation || '—'}</b></div>
              <div><span>Department</span><b>{f.homeDepartment || '—'}</b></div>
              <div><span>Mobile</span><b>{f.mobileMasked || '—'}</b></div>
              <div><span>Registered</span><b>{fmtDate(f.createdAt)} · {f.registeredVia}</b></div>
              <div><span>Data access</span><b>{accessText(f.access)}</b></div>
              <div><span>Last sign-in</span><b>{fmtDate(f.lastLoginAt)}</b></div>
              <div><span>Exams created</span><b>{f.examsCreated}</b></div>
            </div>
            <div className="grid grid-2">
              <Card title="Registration history">
                {f.statusHistory.length === 0 ? <p className="small muted">No decisions recorded.</p> : (
                  <ul className="ptimeline">{f.statusHistory.slice().reverse().map((h, i) => <li key={i} className={h.status === 'active' ? 'end' : h.status === 'rejected' || h.status === 'disabled' ? 'q' : 'mile'}><div className="small"><strong>{STATUS[h.status]?.[1] || h.status}</strong> · {h.by}</div><div className="t-time">{fmtDate(h.at)}</div>{h.note && <div className="xs muted">“{h.note}”</div>}</li>)}</ul>
                )}
              </Card>
              <Card title="Recent activity">
                {f.activity.log.length === 0 && f.activity.logins.length === 0 ? <p className="small muted">No activity yet.</p> : (
                  <ul className="ptimeline">
                    {f.activity.log.slice(0, 12).map((a, i) => <li key={`a${i}`} className="info"><div className="small"><span className="mono xs">{a.action}</span>{a.target && a.target !== f.name ? ` · ${a.target}` : ''}</div><div className="t-time">{fmtDate(a.at)} · by {a.actor}</div></li>)}
                    {f.activity.logins.slice(0, 5).map((l, i) => <li key={`l${i}`} className={l.success ? 'end' : 'q'}><div className="small">{l.success ? 'Signed in' : 'Failed sign-in'}</div><div className="t-time">{fmtDate(l.at)}</div></li>)}
                  </ul>
                )}
              </Card>
            </div>
            {f.activity.exams.length > 0 && <Card title="Examinations created"><div className="chips">{f.activity.exams.map((e) => <span key={e._id} className="chip">{e.title} · {e.status}</span>)}</div></Card>}
          </div>
        );
      })()}
    </Modal>
  );
}

function FacultyActions({ f, onAction }) {
  return (
    <div className="actions" style={{ flexWrap: 'wrap' }}>
      {f.status === 'pending' && <><button className="btn btn-sm btn-success" onClick={() => onAction(f, 'approve')}>{Icon.checkCircle} Approve</button><button className="btn btn-sm btn-danger" onClick={() => onAction(f, 'reject')}>Reject</button></>}
      {f.status === 'rejected' && <button className="btn btn-sm" onClick={() => onAction(f, 'approve')}>Approve anyway</button>}
      {f.status === 'active' && <><button className="btn btn-sm" onClick={() => onAction(f, 'set-access')}>Access</button><button className="btn btn-sm btn-danger" onClick={() => onAction(f, 'revoke')}>Revoke access</button><button className="btn btn-sm btn-danger" onClick={() => onAction(f, 'suspend')}>Suspend</button></>}
      {f.status === 'disabled' && <button className="btn btn-sm btn-success" onClick={() => onAction(f, 'reactivate')}>Reactivate</button>}
    </div>
  );
}

function FacultyTable({ rows, onOpen, onAction }) {
  if (!rows.length) return <Empty title="No faculty match" text="Change the search or filters." />;
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Faculty</th><th>Employee ID</th><th>Official email</th><th>Department</th><th>Registered</th><th>Status</th><th /></tr></thead>
      <tbody>{rows.map((f) => (
        <tr key={f._id}>
          <td><button className="person" style={{ border: 'none', background: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }} onClick={() => onOpen(f)}><Avatar user={{ _id: f._id, name: f.name, hasPhoto: f.hasPhoto }} /><div><div className="cell-title">{f.name} {f.demo && <Badge tone="amber">Demo</Badge>}</div><div className="xs muted">{f.designation || '—'}</div></div></button></td>
          <td className="mono xs">{f.employeeId || '—'}</td>
          <td className="small">{f.email}</td>
          <td className="small">{f.homeDepartment || '—'}</td>
          <td className="small nowrap">{fmtDate(f.createdAt)}</td>
          <td><Badge tone={STATUS[f.status][0]}>{STATUS[f.status][1]}</Badge>{f.status === 'active' && <div className="xs muted mt-s">{accessText(f.access)}</div>}</td>
          <td><div className="actions"><button className="btn btn-sm btn-ghost" onClick={() => onOpen(f)}>Details</button><FacultyActions f={f} onAction={onAction} /></div></td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}

export function FacultyApprovals() {
  const { r, q, setQ, dep, setDep } = useFaculty('pending');
  const [decision, setDecision] = useState(null);
  const [open, setOpen] = useState(null);
  return (
    <div>
      <PageHeader title="Faculty approvals" subtitle="Review each registration's details, then approve with a data-access scope, or reject with a reason. Applicants are emailed the decision." />
      <FacultyFilters q={q} setQ={setQ} dep={dep} setDep={setDep} />
      {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : r.data.faculty.length === 0 ? <Card><Empty title="No pending registrations" text="New faculty registrations will appear here." /></Card> : (
        <div className="grid grid-2">
          {r.data.faculty.map((f) => (
            <div className="card card-pad hover" key={f._id}>
              <div className="row" style={{ gap: 16, alignItems: 'flex-start' }}>
                <Avatar user={{ _id: f._id, name: f.name, hasPhoto: f.hasPhoto }} size="lg" />
                <div style={{ flex: 1, minWidth: 180 }}>
                  <h3 style={{ fontSize: '1.05rem' }}>{f.name} {f.demo && <Badge tone="amber">Demo</Badge>}</h3>
                  <div className="small muted">{f.designation}</div>
                  <div className="kv mt" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div><span>Employee ID</span><b className="mono">{f.employeeId}</b></div>
                    <div><span>Department</span><b>{f.homeDepartment || '—'}</b></div>
                    <div><span>Official email</span><b>{f.email}</b></div>
                    <div><span>Registered</span><b>{fmtDate(f.createdAt)}</b></div>
                  </div>
                  {f.statusHistory.length > 1 && <div className="xs muted mt-s">Resubmitted after a rejection ({f.statusHistory.filter((h) => h.status === 'rejected').length}×)</div>}
                </div>
              </div>
              <div className="row mt" style={{ justifyContent: 'flex-end' }}>
                <button className="btn btn-sm btn-ghost" onClick={() => setOpen(f)}>History</button>
                <button className="btn btn-danger" onClick={() => setDecision({ f, action: 'reject' })}>Reject</button>
                <button className="btn btn-success" onClick={() => setDecision({ f, action: 'approve' })}>{Icon.checkCircle} Approve</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {decision && <DecisionModal faculty={decision.f} action={decision.action} onClose={() => setDecision(null)} onDone={() => { setDecision(null); r.reload(); }} />}
      {open && <FacultyDetail id={open._id} onClose={() => setOpen(null)} onAction={(f, action) => { setOpen(null); setDecision({ f, action }); }} />}
    </div>
  );
}

export function FacultyAccounts() {
  const [status, setStatus] = useState('');
  const { r, q, setQ, dep, setDep } = useFaculty(status);
  const [decision, setDecision] = useState(null);
  const [open, setOpen] = useState(null);
  return (
    <div>
      <PageHeader title="Faculty accounts" subtitle="All faculty: suspend or reactivate accounts, revoke data access, review registration history and activity." />
      <FacultyFilters q={q} setQ={setQ} dep={dep} setDep={setDep} status={status} setStatus={setStatus} counts={r.data?.counts} />
      <Card pad={false}>{r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : <FacultyTable rows={r.data.faculty} onOpen={setOpen} onAction={(f, action) => setDecision({ f, action })} />}</Card>
      <div className="mt"><FaceReview /></div>
      {decision && <DecisionModal faculty={decision.f} action={decision.action} onClose={() => setDecision(null)} onDone={() => { setDecision(null); r.reload(); }} />}
      {open && <FacultyDetail id={open._id} onClose={() => setOpen(null)} onAction={(f, action) => { setOpen(null); setDecision({ f, action }); }} />}
    </div>
  );
}

export function AccountRequests() {
  const [status, setStatus] = useState('open');
  const r = useApi(() => api(`/management/requests?status=${status}`), [status]);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const decide = async () => {
    setBusy(true);
    try { await api(`/management/requests/${confirm.r._id}`, { method: 'PATCH', body: { decision: confirm.decision } }); toast({ tone: 'success', text: 'Decision saved and the user notified.' }); setConfirm(null); r.reload(); } catch (ex) { toast({ tone: 'error', title: 'Not saved', text: ex.message }); } finally { setBusy(false); }
  };
  return (
    <div>
      <PageHeader title="Account requests" subtitle="Deactivation requests from students and faculty. Approving disables the account; examination records are kept." actions={<div className="segmented">{['open', 'approved', 'declined', 'all'].map((s) => <button key={s} className={status === s ? 'on' : ''} onClick={() => setStatus(s)}>{s}</button>)}</div>} />
      <Card pad={false}>
        {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : r.data.length === 0 ? <Empty title="No requests" /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>User</th><th>Reason</th><th>Requested</th><th>Status</th><th /></tr></thead>
            <tbody>{r.data.map((x) => (
              <tr key={x._id}>
                <td><div className="cell-title">{x.user?.name || 'Deleted account'}</div><div className="xs muted">{x.user && `${{ student: 'Student', admin: 'Faculty' }[x.user.role] || x.user.role} · ${x.user.studentId || x.user.employeeId || x.user.email}`}</div></td>
                <td className="small" style={{ maxWidth: 360 }}>{x.reason}</td>
                <td className="small nowrap">{fmtDate(x.createdAt)}</td>
                <td><Badge tone={{ open: 'amber', approved: 'green', declined: 'gray', withdrawn: 'gray' }[x.status]}>{x.status}</Badge>{x.resolvedByName && <div className="xs muted">{x.resolvedByName}</div>}</td>
                <td>{x.status === 'open' && <div className="actions"><button className="btn btn-sm" onClick={() => setConfirm({ r: x, decision: 'decline' })}>Decline</button><button className="btn btn-sm btn-danger" onClick={() => setConfirm({ r: x, decision: 'approve' })}>Deactivate</button></div>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {confirm && <ConfirmModal busy={busy} title={confirm.decision === 'approve' ? 'Deactivate this account?' : 'Decline the request?'} message={confirm.decision === 'approve' ? 'The account is disabled and signed out everywhere. Exam records stay.' : 'The account stays active; the user is notified.'} danger={confirm.decision === 'approve'} confirmLabel={confirm.decision === 'approve' ? 'Deactivate' : 'Decline'} onConfirm={decide} onClose={() => setConfirm(null)} />}
    </div>
  );
}

export function Announcements() {
  const list = useApi(() => api('/announcements'), []);
  const toast = useToast();
  const [f, setF] = useState({ title: '', body: '', audience: 'all', email: false });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const errs = { ...(f.title.trim().length < 3 ? { title: 'Enter a title (at least 3 characters)' } : {}), ...(f.body.trim().length < 3 ? { body: 'Enter the announcement text' } : {}) };
  const send = async (e) => {
    e.preventDefault(); setTouched(true);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try { const r = await api('/management/announcements', { method: 'POST', body: f }); toast({ tone: 'success', title: 'Announcement published', text: `${r.recipients} recipient(s) notified.` }); setF({ title: '', body: '', audience: 'all', email: false }); setTouched(false); list.reload(); } catch (ex) { toast({ tone: 'error', title: 'Not published', text: ex.message }); } finally { setBusy(false); }
  };
  return (
    <div>
      <PageHeader title="Announcements" subtitle="Publish important announcements. Recipients see them in their notifications (and by email if you choose and they allow it)." />
      <div className="grid grid-2">
        <Card title="New announcement">
          <form className="stack" onSubmit={send} noValidate>
            <Field id="an-t" label="Title" error={touched ? errs.title : null}><input id="an-t" className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} /></Field>
            <Field id="an-b" label="Message" error={touched ? errs.body : null}><textarea id="an-b" className="textarea" rows={6} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={4000} /></Field>
            <Field id="an-a" label="Audience"><select id="an-a" className="select" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })}><option value="all">Everyone</option><option value="students">Students</option><option value="faculty">Faculty</option></select></Field>
            <label className="checkbox"><input type="checkbox" checked={f.email} onChange={(e) => setF({ ...f, email: e.target.checked })} /><span>Also send by email (to users who have announcement emails on)</span></label>
            <div><button className="btn btn-primary" disabled={busy}>{Icon.megaphone} {busy ? 'Publishing…' : 'Publish'}</button></div>
          </form>
        </Card>
        <Card title="Published">
          {list.loading ? <Loading /> : list.data?.length ? list.data.map((x) => <div key={x._id} className="rec" style={{ marginBottom: 10 }}><div className="row between"><strong>{x.title}</strong><Badge tone="gray">{x.audience}</Badge></div><p className="small pre mt-s">{x.body}</p><div className="xs muted mt-s">{x.createdByName} · {fmtDate(x.createdAt)}</div></div>) : <Empty title="No announcements yet" />}
        </Card>
      </div>
    </div>
  );
}

export function AuditLog() {
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const query = new URLSearchParams(Object.entries({ q, action, page }).filter(([, v]) => v)).toString();
  const r = useApi(() => api(`/management/audit?${query}`), [query]);
  return (
    <div>
      <PageHeader title="Audit log" subtitle="Every management and administrative action, with who did it, when and from which network address. Entries cannot be edited." />
      <div className="card card-pad mb" style={{ marginBottom: 16 }}>
        <div className="filter-grid">
          <div className="field wide"><label htmlFor="aq">Search</label><input id="aq" className="input" placeholder="Person who acted, or the affected record" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
          <div className="field"><label htmlFor="aa">Action</label><select id="aa" className="select" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }}><option value="">All actions</option>{['faculty.', 'password.', 'profile.', 'session.', 'account.', 'attempt.', 'event.', 'report.', 'announcement.', 'student.'].map((a) => <option key={a} value={a}>{a.replace('.', '')}</option>)}</select></div>
        </div>
      </div>
      <Card pad={false}>
        {r.loading ? <Loading /> : r.error ? <ErrorBox error={r.error} /> : r.data.rows.length === 0 ? <Empty title="No entries" /> : (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Details</th><th>Address</th></tr></thead>
              <tbody>{r.data.rows.map((a) => (
                <tr key={a._id}>
                  <td className="small nowrap">{fmtDate(a.createdAt)}</td>
                  <td><div className="small strong">{a.actorName}</div><div className="xs muted">{{ admin: 'faculty', management: 'management', student: 'student' }[a.actorRole] || 'public'}</div></td>
                  <td><span className="mono xs">{a.action}</span></td>
                  <td className="small">{a.targetName || '—'}</td>
                  <td className="xs muted" style={{ maxWidth: 280 }}>{a.details ? Object.entries(a.details).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ') : ''}</td>
                  <td className="mono xs">{a.ip || '—'}</td>
                </tr>
              ))}</tbody>
            </table></div>
            <div className="pager"><span className="xs muted">{r.data.total} entries · page {r.data.page} of {r.data.pages}</span><div className="row"><button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><button className="btn btn-sm" disabled={page >= r.data.pages} onClick={() => setPage(page + 1)}>Next</button></div></div>
          </>
        )}
      </Card>
    </div>
  );
}
