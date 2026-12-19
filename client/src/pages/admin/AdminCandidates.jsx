import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api.js';
import { Badge, Card, ConfirmModal, Empty, ErrorBox, Loading, Modal, useApi, useToast } from '../../components/ui.jsx';
import AnalyticsView from '../../components/AnalyticsView.jsx';
import AcademicFields, { useAcademicStructure } from '../../components/AcademicFields.jsx';
import { fmtDate, fmtPct } from '../../format.js';

function AddCandidate({ onClose, onSaved, options }) {
  const [form, setForm] = useState({ name: '', studentId: '', email: '', password: '', departmentId: '', sectionId: '', batchId: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/users', { method: 'POST', body: { ...form, departmentId: form.departmentId || undefined, sectionId: form.sectionId || undefined, batchId: form.batchId || undefined } });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Add candidate" onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Add candidate'}</button>
    </>}>
      <div className="stack" style={{ gap: 12 }}>
        <div className="field"><label>Full name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus /></div>
        <div className="field"><label>Student ID (used as username)</label><input className="input" value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value })} placeholder="e.g. STU004" /></div>
        <div className="field"><label>Email (optional)</label><input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@college.edu" /></div>
        <div className="field"><label>Initial password (8+ characters, three of: lower-case, upper-case, number, symbol)</label><input className="input" type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
        <AcademicFields structure={options} value={form} idPrefix="cand" onChange={(next) => setForm({ ...form, ...next })} />
        <p className="xs muted">{options?.allDepartments ? 'Optional — if left empty, the student completes these details at first sign-in.' : 'Required — you can add students only to your assigned classes.'}</p>
        <ErrorBox error={error} />
      </div>
    </Modal>
  );
}

export default function AdminCandidates() {
  const toast = useToast();
  const [f, setF] = useState({ departmentId: '', sectionId: '', batchId: '', profile: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const r = useApi(() => api(`/users${qs ? `?${qs}` : ''}`), [qs]);
  const opts = useAcademicStructure('/results/options');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [del, setDel] = useState(null);
  const rows = useMemo(() => (r.data || []).filter((c) => `${c.name} ${c.studentId} ${c.email || ''}`.toLowerCase().includes(q.toLowerCase())), [r.data, q]);

  const remove = async () => {
    try {
      await api(`/users/${del._id}`, { method: 'DELETE' });
      toast({ tone: 'success', text: `${del.name} removed.` });
      r.reload();
    } catch (err) {
      toast({ tone: 'error', title: 'Could not remove', text: err.message, duration: 7000 });
    }
    setDel(null);
  };

  if (r.error) return <ErrorBox error={r.error} />;
  const dep = opts.data?.departments.find((d) => d._id === f.departmentId);
  return (
    <>
      <div className="page-head">
        <div><h1>Candidates</h1><p className="muted">{r.data ? `${r.data.length} student${r.data.length === 1 ? '' : 's'}` : 'Loading…'}{opts.data && !opts.data.allDepartments ? ' in your assigned classes' : ''}</p></div>
        <button className="btn btn-primary" onClick={() => setAdding(true)}>+ Add candidate</button>
      </div>
      <Card>
        <div className="filter-grid">
          <div className="field wide"><label htmlFor="cand-q">Search</label><input id="cand-q" className="input" placeholder="Name, roll number or email" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="field"><label htmlFor="cand-dep">Department</label><select id="cand-dep" className="select" value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value, sectionId: '' })}><option value="">All departments</option>{(opts.data?.departments || []).map((d) => <option key={d._id} value={d._id}>{d.code}{d.active ? '' : ' (inactive)'}</option>)}</select></div>
          <div className="field"><label htmlFor="cand-sec">Section</label><select id="cand-sec" className="select" value={f.sectionId} disabled={!dep} onChange={(e) => setF({ ...f, sectionId: e.target.value })}><option value="">All sections</option>{(dep?.sections || []).map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}</select></div>
          <div className="field"><label htmlFor="cand-bat">Batch</label><select id="cand-bat" className="select" value={f.batchId} onChange={(e) => setF({ ...f, batchId: e.target.value })}><option value="">All batches</option>{(opts.data?.batches || []).map((b) => <option key={b._id} value={b._id}>{b.label}</option>)}</select></div>
          <div className="field"><label htmlFor="cand-prof">Profile</label><select id="cand-prof" className="select" value={f.profile} onChange={(e) => setF({ ...f, profile: e.target.value })}><option value="">All</option><option value="incomplete">Academic details missing</option></select></div>
        </div>
      </Card>
      <Card pad={false} className="mt">
        {r.loading ? <Loading /> : null}
        {!r.data ? null : rows.length === 0 ? <Empty title="No candidates match" /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Candidate</th><th>Class</th><th className="right">Completed</th><th className="right">Average</th><th className="right">Accuracy</th><th className="right">Events</th><th>Last activity</th><th /></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c._id}>
                <td><div className="cell-title">{c.name}</div><div className="xs muted mono">{c.studentId}</div></td>
                <td className="small">{c.profileComplete ? <>{c.department} · {c.section}<div className="xs muted">{c.batch}</div></> : <Badge tone="amber">Details missing</Badge>}</td>
                <td className="right tabular">{c.completedExams}</td>
                <td className="right tabular">{fmtPct(c.averageScore)}</td>
                <td className="right tabular">{fmtPct(c.accuracy)}</td>
                <td className="right"><Badge tone={c.violations ? 'amber' : 'green'}>{c.violations}</Badge></td>
                <td className="small nowrap">{c.lastActivity ? fmtDate(c.lastActivity) : <span className="muted">No attempts</span>}</td>
                <td className="right"><div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                  <Link className="btn btn-sm" to={`/admin/candidates/${c._id}`}>View</Link>
                  {c.completedExams === 0 && <button className="btn btn-sm btn-danger" onClick={() => setDel(c)}>Remove</button>}
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      {adding && <AddCandidate options={opts.data} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); toast({ tone: 'success', text: 'Candidate added.' }); r.reload(); }} />}
      {del && <ConfirmModal danger title="Remove candidate?" message={`${del.name} (${del.studentId}) will no longer be able to sign in.`} confirmLabel="Remove" onConfirm={remove} onClose={() => setDel(null)} />}
    </>
  );
}

export function CandidateDetail() {
  const { id } = useParams();
  const r = useApi(() => api(`/users/${id}`), [id]);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorBox error={r.error} />;
  const { user, analytics, academic, academicHistory, scoped } = r.data;
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/admin/candidates" className="small">← Candidates</Link>
          <h1 className="mt-s">{user.name}</h1>
          <p className="muted">Roll number <span className="mono">{user.studentId}</span> · registered {fmtDate(user.createdAt)}</p>
        </div>
      </div>
      <AcademicCard userId={user._id} academic={academic} history={academicHistory} onSaved={r.reload} />
      {scoped && <p className="xs muted mt-s">Showing only results from your assigned classes.</p>}
      <div className="mt"><AnalyticsView data={analytics} resultLink="/admin/results" aiBody={{ studentId: user._id }} /></div>
    </>
  );
}

// Current class, change history, and a faculty correction form (kept in the history).
function AcademicCard({ userId, academic, history, onSaved }) {
  const toast = useToast();
  const opts = useAcademicStructure('/results/options');
  const [edit, setEdit] = useState(null);
  const [errors, setErrors] = useState({});
  const save = async () => {
    try {
      await api(`/users/${userId}/academic`, { method: 'PATCH', body: edit });
      toast({ tone: 'success', text: 'Academic details updated. Earlier results stay with the previous class.' });
      setEdit(null);
      onSaved();
    } catch (err) {
      if (err.details?.fields) setErrors(err.details.fields);
      else toast({ tone: 'error', title: 'Could not update', text: err.message });
    }
  };
  return (
    <Card title="Academic details" actions={<button className="btn btn-sm" onClick={() => setEdit({ departmentId: academic?.departmentId || '', sectionId: academic?.sectionId || '', batchId: academic?.batchId || '' })}>{academic ? 'Change' : 'Set'}</button>}>
      {academic ? (
        <div className="chips"><span className="chip">{academic.departmentName} ({academic.departmentCode})</span><span className="chip">Section {academic.sectionName}</span><span className="chip">Batch {academic.batchLabel}</span></div>
      ) : <p className="small muted">Not completed yet — the student will be asked at their next sign-in.</p>}
      {history?.length > 0 && (
        <details className="mt-s"><summary className="xs strong" style={{ cursor: 'pointer' }}>Previous classes ({history.length})</summary>
          <ul className="xs" style={{ margin: '6px 0 0', paddingLeft: 16 }}>{history.map((h, i) => <li key={i}>{h.department || '—'} · {h.section || '—'} · {h.batch || '—'} — until {fmtDate(h.until)}{h.changedBy ? ` (changed by ${h.changedBy})` : ''}</li>)}</ul>
        </details>
      )}
      {edit && (
        <Modal title="Change academic details" onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></>}>
          <AcademicFields structure={opts.data} value={edit} errors={errors} idPrefix="edit" onChange={(next) => setEdit(next)} />
          <p className="xs muted mt-s">Past exam results keep the class the student was in when they wrote the exam.</p>
        </Modal>
      )}
    </Card>
  );
}
