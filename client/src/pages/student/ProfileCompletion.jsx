// One-time academic profile completion for student accounts created before department,
// section and batch were collected. Shown once; afterwards the details are locked (faculty
// can correct them), so the student is never asked again on later sign-ins.
import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { api } from '../../api.js';
import { useAuth } from '../../auth.jsx';
import { Card, ErrorBox, Loading, PageHeader, useToast } from '../../components/ui.jsx';
import AcademicFields, { useAcademicStructure, validateAcademic } from '../../components/AcademicFields.jsx';

export default function ProfileCompletion() {
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const structure = useAcademicStructure();
  const [value, setValue] = useState({ departmentId: '', sectionId: '', batchId: '' });
  const [serverErrors, setServerErrors] = useState({});
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  if (user.profileComplete) return <Navigate to="/student/dashboard" replace />;
  if (structure.loading) return <Loading />;

  // Live: a missing choice is shown as soon as that list was used (or after a save attempt).
  const live = validateAcademic(value);
  const errors = Object.fromEntries(['departmentId', 'sectionId', 'batchId'].map((k) => [k, serverErrors[k] || ((touched[k] || submitted) ? live[k] : undefined)]).filter(([, v]) => v));
  const valid = Object.keys(live).length === 0;

  const save = async (e) => {
    e.preventDefault();
    setSubmitted(true);
    setError(null);
    if (!valid) return;
    setBusy(true);
    try {
      const r = await api('/profile/academic', { method: 'PUT', body: value });
      refresh(r.user);
      toast({ tone: 'success', title: 'Profile saved', text: 'Your academic details are saved. You will not be asked again.' });
      navigate('/student/dashboard', { replace: true });
    } catch (err) {
      if (err.details?.fields) setServerErrors(err.details.fields);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Complete your academic profile" subtitle="One-time step: your faculty use these details to see your class's results." />
      <Card style={{ maxWidth: 760 }}>
        <form onSubmit={save} className="stack" noValidate>
          <p className="small muted">Signed in as <strong>{user.name}</strong>{user.studentId ? <> · Roll number <span className="mono">{user.studentId}</span></> : null}. Choose your current department, section and batch. After saving, only your faculty can change them.</p>
          <ErrorBox error={structure.error?.message} />
          <AcademicFields structure={structure.data} value={value} errors={errors} idPrefix="profile" onChange={(next, k) => { setValue(next); setTouched((t) => ({ ...t, [k]: true })); if (serverErrors[k]) setServerErrors({ ...serverErrors, [k]: undefined }); }} />
          <ErrorBox error={error} />
          <div><button className="btn btn-primary" type="submit" disabled={busy || !valid}>{busy ? 'Saving…' : 'Save and continue'}</button></div>
        </form>
      </Card>
    </>
  );
}
