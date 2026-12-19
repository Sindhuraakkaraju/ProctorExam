// All-department administrators: verify faculty face enrolments by comparing the
// thumbnail with the person (e.g. staff ID card). Only approved enrolments of active
// faculty are used to recognise authorized faculty in exam cameras.
import { useState } from 'react';
import { api } from '../api.js';
import { Badge, Card, Empty, ErrorBox, useApi, useToast } from './ui.jsx';
import { fmtDate } from '../format.js';

const TONE = { pending: 'amber', approved: 'green', rejected: 'red' };

export default function FaceReview({ me }) {
  const toast = useToast();
  const r = useApi(() => api('/faces'));
  const [busy, setBusy] = useState(null);
  const act = async (e, action) => {
    if (action === 'delete' && !window.confirm(`Delete ${e.faculty?.name || 'this'} face enrolment?`)) return;
    setBusy(e._id);
    try {
      if (action === 'delete') await api(`/faces/${e._id}`, { method: 'DELETE' });
      else await api(`/faces/${e._id}/review`, { method: 'POST', body: { action, note: action === 'approve' ? 'Identity checked against the thumbnail' : 'Thumbnail does not match the account holder' } });
      toast({ tone: 'success', title: action === 'approve' ? 'Enrolment verified' : action === 'reject' ? 'Enrolment rejected' : 'Enrolment deleted' });
      r.reload();
    } catch (err) {
      toast({ tone: 'error', title: 'Action failed', text: err.message });
    } finally { setBusy(null); }
  };
  const list = r.data?.enrollments || [];
  return (
    <Card className="mt" title={<div className="row"><h2>Face recognition enrolments</h2>{list.filter((e) => e.status === 'pending').length > 0 && <Badge tone="amber">{list.filter((e) => e.status === 'pending').length} to verify</Badge>}</div>} pad={false}>
      <ErrorBox error={r.error?.message} />
      {!list.length ? <Empty title="No enrolments" text="Faculty can enrol their face under Face recognition. Enrolments appear here for verification." /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Thumbnail</th><th>Faculty</th><th>Status</th><th>Photos</th><th /></tr></thead>
          <tbody>
            {list.map((e) => (
              <tr key={e._id}>
                <td>{e.thumbnail ? <img src={e.thumbnail} alt={`Enrolled face of ${e.faculty?.name || 'faculty'}`} width="64" height="64" style={{ borderRadius: 6 }} /> : '—'}</td>
                <td><strong>{e.faculty?.name || 'Deleted account'}</strong><div className="xs muted">{e.faculty?.email}{e.faculty && e.faculty.status !== 'active' ? ` · account ${e.faculty.status} (not used)` : ''}</div></td>
                <td><Badge tone={TONE[e.status]}>{e.status}</Badge>{e.reviewedBy && <div className="xs muted">{e.reviewedBy}, {fmtDate(e.reviewedAt)}{e.selfApproved ? ' (self)' : ''}</div>}</td>
                <td className="xs">{e.sampleCount} ({e.source})<div className="muted">consent {fmtDate(e.consentAt)}</div></td>
                <td className="right" style={{ whiteSpace: 'nowrap' }}>
                  {e.status !== 'approved' && <button className="btn btn-sm btn-primary" disabled={busy === e._id} onClick={() => act(e, 'approve')}>Verify</button>}{' '}
                  {e.status !== 'rejected' && <button className="btn btn-sm" disabled={busy === e._id} onClick={() => act(e, 'reject')}>Reject</button>}{' '}
                  <button className="btn btn-sm btn-ghost" disabled={busy === e._id} onClick={() => act(e, 'delete')}>Delete</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      <p className="xs muted" style={{ padding: '10px 16px' }}>Compare each thumbnail with the faculty member (e.g. their staff ID card) before verifying. A faculty member's own enrolment must be verified by another administrator. Recognition threshold: {r.data?.threshold ?? '—'} (cosine similarity; uncertain faces are never authorized).</p>
    </Card>
  );
}
