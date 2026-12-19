// Faculty account management: approve / reject self-registered teacher accounts and
// enable / disable existing faculty. Only active administrators can reach this page and
// its API. Mobile numbers are shown masked.
import { useState } from 'react';
import { api } from '../../api.js';
import { Badge, Card, ConfirmModal, Empty, ErrorBox, Loading, PageHeader, useApi, useToast } from '../../components/ui.jsx';
import { useAuth } from '../../auth.jsx';
import { fmtDate } from '../../format.js';
import FaceReview from '../../components/FaceReview.jsx';
import { useAcademicStructure } from '../../components/AcademicFields.jsx';

// Data access chooser: all departments, or specific departments (optionally one section).
export function AccessChooser({ value, onChange, structure, homeDepartmentId }) {
  const deps = structure?.departments || [];
  const has = (d, s = null) => value.assignments.some((a) => a.departmentId === d && (a.sectionId || null) === s);
  const toggle = (d, s = null) => {
    const list = has(d, s) ? value.assignments.filter((a) => !(a.departmentId === d && (a.sectionId || null) === s))
      : [...value.assignments.filter((a) => !(s === null && a.departmentId === d)), { departmentId: d, sectionId: s }];
    onChange({ ...value, assignments: list });
  };
  return (
    <fieldset className="stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
      <legend className="small strong">Results and student data this faculty member may see</legend>
      <label className="checkbox"><input type="radio" name="scope" checked={value.accessScope === 'assigned'} onChange={() => onChange({ accessScope: 'assigned', assignments: value.assignments.length ? value.assignments : homeDepartmentId ? [{ departmentId: homeDepartmentId, sectionId: null }] : [] })} /><span>Only assigned departments / sections</span></label>
      {value.accessScope === 'assigned' && (
        <div className="stack" style={{ gap: 6, maxHeight: 240, overflow: 'auto', paddingLeft: 26 }}>
          {deps.map((d) => (
            <div key={d._id}>
              <label className="checkbox"><input type="checkbox" checked={has(d._id)} onChange={() => toggle(d._id)} /><span><strong>{d.code}</strong> — all sections{d._id === homeDepartmentId ? ' (their department)' : ''}</span></label>
              {!has(d._id) && d.sections.length > 0 && (
                <div className="row" style={{ gap: 10, paddingLeft: 26 }}>
                  {d.sections.map((sec) => <label key={sec._id} className="checkbox xs"><input type="checkbox" checked={has(d._id, sec._id)} onChange={() => toggle(d._id, sec._id)} /><span>{sec.name}</span></label>)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <label className="checkbox"><input type="radio" name="scope" checked={value.accessScope === 'all'} onChange={() => onChange({ accessScope: 'all', assignments: [] })} /><span>All departments <span className="xs muted">(can also edit the academic structure)</span></span></label>
    </fieldset>
  );
}

export const accessText = (a) => (!a ? '—' : a.accessScope === 'all' ? 'All departments' : a.assignments.length ? a.assignments.map((x) => `${x.departmentCode}${x.sectionName ? `-${x.sectionName}` : ''}`).join(', ') : 'No classes assigned');

const STATUS = { pending: ['amber', 'Pending approval'], active: ['green', 'Active'], rejected: ['red', 'Rejected'], disabled: ['gray', 'Disabled'] };
const ACTION_LABEL = { approve: 'Approve', reject: 'Reject', disable: 'Disable', enable: 'Enable', 'set-access': 'Save access' };
const PAST = { approve: 'approved', reject: 'rejected', disable: 'disabled', enable: 'enabled', 'set-access': 'access updated' };

export default function AdminFaculty() {
  const { user } = useAuth();
  const toast = useToast();
  const r = useApi(() => api('/users/faculty'));
  const [confirm, setConfirm] = useState(null); // { account, action }
  const [note, setNote] = useState('');
  const [access, setAccess] = useState({ accessScope: 'assigned', assignments: [] });
  const structure = useAcademicStructure();
  const [busy, setBusy] = useState(false);

  const act = async () => {
    setBusy(true);
    try {
      const withAccess = ['approve', 'set-access'].includes(confirm.action);
      await api(`/users/faculty/${confirm.account._id}`, { method: 'PATCH', body: { action: confirm.action, note, ...(withAccess ? access : {}) } });
      toast({ tone: 'success', text: `${confirm.account.name}: ${PAST[confirm.action]}.` });
      setConfirm(null);
      setNote('');
      r.reload();
    } catch (err) {
      toast({ tone: 'error', title: 'Action failed', text: err.message, duration: 7000 });
    } finally {
      setBusy(false);
    }
  };

  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const pending = r.data.filter((f) => f.status === 'pending');
  const others = r.data.filter((f) => f.status !== 'pending');

  const row = (f) => (
    <tr key={f._id}>
      <td><div className="cell-title">{f.name}</div><div className="xs muted">{f.email || f.username}</div>{f.homeDepartment && <div className="xs muted">{f.homeDepartment}</div>}</td>
      <td className="xs">{f.status === 'pending' ? <span className="muted">decided on approval</span> : accessText(f.access)}</td>
      <td className="small mono">{f.mobileMasked || '—'}</td>
      <td><Badge tone={STATUS[f.status][0]}>{STATUS[f.status][1]}</Badge></td>
      <td className="small nowrap">{fmtDate(f.createdAt)}<div className="xs muted">{f.registeredVia === 'self-registration' ? 'self-registered' : 'created by administrator'}</div></td>
      <td className="xs">{f.approvedBy ? <>Approved by {f.approvedBy}<div className="muted">{fmtDate(f.approvedAt)}</div></> : f.statusHistory.at(-1)?.by && f.status !== 'pending' ? <>{STATUS[f.status][1]} by {f.statusHistory.at(-1).by}</> : '—'}</td>
      <td className="right">
        {f._id === user._id ? <span className="xs muted">This is you</span> : (
          <div className="actions">
            {f.status === 'pending' && <><button className="btn btn-sm btn-success" onClick={() => { setAccess({ accessScope: 'assigned', assignments: f.homeDepartmentId ? [{ departmentId: f.homeDepartmentId, sectionId: null }] : [] }); setConfirm({ account: f, action: 'approve' }); }}>Approve</button><button className="btn btn-sm btn-danger" onClick={() => setConfirm({ account: f, action: 'reject' })}>Reject</button></>}
            {f.status === 'rejected' && <button className="btn btn-sm" onClick={() => { setAccess({ accessScope: 'assigned', assignments: f.homeDepartmentId ? [{ departmentId: f.homeDepartmentId, sectionId: null }] : [] }); setConfirm({ account: f, action: 'approve' }); }}>Approve</button>}
            {f.status === 'active' && <button className="btn btn-sm" onClick={() => { setAccess({ accessScope: f.access?.accessScope || 'assigned', assignments: (f.access?.assignments || []).map(({ departmentId, sectionId }) => ({ departmentId, sectionId })) }); setConfirm({ account: f, action: 'set-access' }); }}>Access</button>}
            {f.status === 'active' && <button className="btn btn-sm btn-danger" onClick={() => setConfirm({ account: f, action: 'disable' })}>Disable</button>}
            {f.status === 'disabled' && <button className="btn btn-sm" onClick={() => setConfirm({ account: f, action: 'enable' })}>Enable</button>}
          </div>
        )}
      </td>
    </tr>
  );
  const table = (rows) => (
    <div className="table-wrap"><table>
      <thead><tr><th>Faculty member</th><th>Data access</th><th>Mobile</th><th>Status</th><th>Requested</th><th>Decision</th><th /></tr></thead>
      <tbody>{rows.map(row)}</tbody>
    </table></div>
  );

  return (
    <>
      <PageHeader title="Faculty accounts" subtitle="Approve teacher registrations and manage faculty access. Pending accounts cannot sign in or use any faculty feature." />
      <Card title={<div className="row"><h2>Awaiting approval</h2>{pending.length > 0 && <Badge tone="amber">{pending.length}</Badge>}</div>} pad={false}>
        {pending.length ? table(pending) : <Empty title="No pending requests" text="New teacher registrations appear here for approval." />}
      </Card>
      <Card className="mt" title="All faculty" pad={false}>
        {others.length ? table(others) : <Empty title="No other faculty accounts" />}
      </Card>
      <FaceReview me={user} />
      <p className="xs muted mt">Verify a requester's identity (e.g. against your staff directory) before approving: approved faculty can create exams and view all candidates' results. Additional administrators can also be created with <span className="mono">npm run create-admin</span>.</p>
      {confirm && (
        <ConfirmModal title={confirm.action === 'set-access' ? `Data access — ${confirm.account.name}` : `${ACTION_LABEL[confirm.action]} ${confirm.account.name}?`} busy={busy} danger={['reject', 'disable'].includes(confirm.action)} confirmLabel={ACTION_LABEL[confirm.action]}
          onConfirm={act} onClose={() => { setConfirm(null); setNote(''); }}
          message={<div className="stack" style={{ gap: 10 }}>
            <span>{confirm.action === 'approve' ? 'Approved faculty can create and manage exams. Choose which classes\' results and proctoring records they may see.' : confirm.action === 'set-access' ? 'The new access applies from their next sign-in (they are signed out now).' : confirm.action === 'reject' ? 'The requester will not be able to sign in.' : confirm.action === 'disable' ? 'The account is signed out everywhere and cannot sign in until re-enabled.' : 'The account will be able to sign in again.'}</span>
            {['approve', 'set-access'].includes(confirm.action) && <AccessChooser value={access} onChange={setAccess} structure={structure.data} homeDepartmentId={confirm.account.homeDepartmentId} />}
            <div className="field"><label htmlFor="fac-note">Note for the audit log (optional)</label><input id="fac-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Verified with department head" /></div>
          </div>} />
      )}
    </>
  );
}
