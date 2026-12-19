// Staff view of STUDENT face registrations (management and all-department administrators):
// status per student, deletion requests to approve or decline, and recent identity checks.
// Face descriptors are never sent to the browser; a thumbnail is shown only on request
// (each view is recorded in the audit log).
import { useState } from 'react';
import { api } from '../api.js';
import { Badge, Card, Empty, ErrorBox, useApi, useToast } from './ui.jsx';
import { fmtDate } from '../format.js';

export default function StudentFaceAdmin() {
  const toast = useToast();
  const r = useApi(() => api('/student-faces'));
  const [thumbs, setThumbs] = useState({});
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  if (r.error?.status === 403) return null; // not authorized for this section
  const act = async (e, action) => {
    setBusy(e._id); setError(null);
    try {
      if (action === 'delete') {
        if (!window.confirm(`Delete the face registration of ${e.student?.name || 'this student'} (${e.registrationNumber})? They can then register again.`)) return;
        await api(`/student-faces/${e._id}/delete`, { method: 'POST', body: {} });
        toast({ tone: 'success', title: 'Face registration deleted' });
      } else {
        const note = window.prompt('Reason for keeping this registration (sent to the student):');
        if (!note) return;
        await api(`/student-faces/${e._id}/reject-deletion`, { method: 'POST', body: { note } });
        toast({ tone: 'success', title: 'Deletion request declined' });
      }
      r.reload?.();
    } catch (err) { setError(err.message); } finally { setBusy(null); }
  };
  const showThumb = async (e) => {
    try { const t = await api(`/student-faces/${e._id}/thumbnail`); setThumbs((m) => ({ ...m, [e._id]: t.thumbnail })); } catch (err) { setError(err.message); }
  };
  const list = r.data?.enrollments || [];
  return (
    <Card title="Student face registrations" actions={r.data && <span className="xs muted">{r.data.total} registered · {r.data.pendingDeletion} deletion request{r.data.pendingDeletion === 1 ? '' : 's'}</span>}>
      <p className="xs muted mb">Students register their own face from a live webcam (with consent) for identity verification in exams. Deleting a registration removes the encrypted face data; the student can then register again. Identity check results stay on the exam timelines.</p>
      <ErrorBox error={error || (r.error && r.error.message)} />
      {r.loading ? <p className="small muted">Loading…</p> : !list.length ? <Empty text="No student has registered a face yet." /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Student</th><th>Registration no.</th><th>Status</th><th>Registered</th><th /></tr></thead>
            <tbody>
              {list.map((e) => (
                <tr key={e._id}>
                  <td>{thumbs[e._id] && <img src={thumbs[e._id]} alt="" width="40" height="40" style={{ borderRadius: 6, verticalAlign: 'middle', marginRight: 8 }} />}{e.student?.name || '—'}{e.student?.demo && <Badge tone="gray">demo</Badge>}</td>
                  <td>{e.registrationNumber}</td>
                  <td>{e.status === 'deletion_requested' ? <Badge tone="amber" title={e.deletionReason || ''}>Deletion requested</Badge> : <Badge tone="green">Active</Badge>}</td>
                  <td className="xs">{fmtDate(e.createdAt)}</td>
                  <td className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
                    {!thumbs[e._id] && <button className="btn btn-sm btn-ghost" onClick={() => showThumb(e)}>Show photo</button>}
                    {e.status === 'deletion_requested' && <button className="btn btn-sm" disabled={busy === e._id} onClick={() => act(e, 'reject')}>Decline</button>}
                    <button className="btn btn-sm btn-danger" disabled={busy === e._id} onClick={() => act(e, 'delete')}>{e.status === 'deletion_requested' ? 'Approve deletion' : 'Delete'}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
