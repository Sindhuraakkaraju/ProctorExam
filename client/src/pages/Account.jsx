// My profile, Settings (appearance, notifications, security, account) and Notifications —
// shared by students, faculty and management. The server decides which fields each role may
// change; protected identifiers, role, status and access are shown read-only.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { getCountries, getCountryCallingCode, isValidPhoneNumber } from 'libphonenumber-js';
import { ROLE_LABEL, useAuth } from '../auth.jsx';
import { useTheme } from '../theme.jsx';
import { api } from '../api.js';
import { Avatar, Badge, Card, ConfirmModal, Empty, ErrorBox, Field, Icon, Loading, PageHeader, PasswordInput, StrengthMeter, Switch, useApi, useToast } from '../components/ui.jsx';
import PhotoPicker, { fileToPhoto } from '../components/PhotoPicker.jsx';
import StudentFaceRegistration from '../components/StudentFaceRegistration.jsx';
import { passwordChecklist, passwordStrength, validateConfirmPassword, validateDesignation, validateEmail, validateName, validatePassword } from '../../../shared/validation.mjs';
import { fmtDate } from '../format.js';

const STATUS_TONE = { active: 'green', pending: 'amber', rejected: 'red', disabled: 'gray' };
const STATUS_LABEL = { active: 'Approved · active', pending: 'Pending approval', rejected: 'Rejected', disabled: 'Suspended' };
const BIO = { approved: ['green', 'Enrolled · verified'], pending: ['amber', 'Enrolled · awaiting verification'], rejected: ['red', 'Enrolment rejected'], 'not-enrolled': ['gray', 'Not enrolled'] };

function Lock() { return <span className="lock-note" title="Only your institution can change this">{Icon.lock} protected</span>; }

function ReadOnly({ label, value, locked }) {
  return <div><span>{label} {locked && <Lock />}</span><b>{value || '—'}</b></div>;
}

export function ProfilePage() {
  const { user, refresh } = useAuth();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photo, setPhoto] = useState('');
  const [photoVersion, setPhotoVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState(null);
  const [touched, setTouched] = useState({});
  const [serverErrors, setServerErrors] = useState({});
  const [error, setError] = useState(null);
  const bio = useApi(() => (user.role !== 'student' ? api('/faces/me').then((r) => r.enrollment?.status || 'not-enrolled') : Promise.resolve(null)), [user._id]);
  const isStudent = user.role === 'student';
  const countries = useMemo(() => getCountries().map((c) => ({ c, code: getCountryCallingCode(c) })).sort((a, b) => Number(a.code) - Number(b.code)), []);

  const start = () => {
    setF({ name: user.name, email: user.email || '', currentPassword: '', designation: user.designation || '', branch: user.branch || '', yearOfStudy: user.yearOfStudy || '', semester: user.semester || '', mobileCountry: user.mobileCountry || 'IN', mobileNumber: '' });
    setTouched({}); setServerErrors({}); setError(null); setEditing(true);
  };
  const live = f ? {
    ...(validateName(f.name) ? { name: validateName(f.name) } : {}),
    ...(validateEmail(f.email) ? { email: validateEmail(f.email) } : {}),
    ...(f.email.trim().toLowerCase() !== (user.email || '') && !f.currentPassword ? { currentPassword: 'Enter your current password to change your email' } : {}),
    ...(!isStudent && validateDesignation(f.designation, { required: false }) ? { designation: validateDesignation(f.designation, { required: false }) } : {}),
    ...(f.mobileNumber && !isValidPhoneNumber(f.mobileNumber, f.mobileCountry) ? { mobileNumber: 'Enter a valid mobile number for the selected country code' } : {}),
    ...(isStudent && f.yearOfStudy !== '' && !(Number(f.yearOfStudy) >= 1 && Number(f.yearOfStudy) <= 6) ? { yearOfStudy: 'Year of study must be 1 to 6' } : {}),
    ...(isStudent && f.semester !== '' && !(Number(f.semester) >= 1 && Number(f.semester) <= 12) ? { semester: 'Semester must be 1 to 12' } : {}),
  } : {};
  const err = (k) => serverErrors[k] || (touched[k] ? live[k] : null);
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setTouched({ ...touched, [k]: true }); if (serverErrors[k]) setServerErrors({ ...serverErrors, [k]: undefined }); };

  const save = async (e) => {
    e.preventDefault();
    setTouched(Object.fromEntries(Object.keys(f).map((k) => [k, true])));
    if (Object.keys(live).length) return;
    setBusy(true); setError(null);
    try {
      const body = { name: f.name, email: f.email, ...(f.currentPassword ? { currentPassword: f.currentPassword } : {}), ...(f.mobileNumber ? { mobileCountry: f.mobileCountry, mobileNumber: f.mobileNumber } : {}), ...(!isStudent ? { designation: f.designation } : { branch: f.branch, yearOfStudy: f.yearOfStudy === '' ? undefined : Number(f.yearOfStudy), semester: f.semester === '' ? undefined : Number(f.semester) }) };
      const r = await api('/profile', { method: 'PUT', body });
      await refresh(r.user);
      setEditing(false);
      toast({ tone: 'success', title: 'Profile saved', text: r.changed.length ? `Updated: ${r.changed.join(', ')}` : 'Nothing changed.' });
    } catch (ex) { if (ex.details?.fields) setServerErrors(ex.details.fields); else setError(ex.message); } finally { setBusy(false); }
  };
  const savePhoto = async () => {
    setBusy(true);
    try {
      const r = photo ? await api('/profile/photo', { method: 'PUT', body: { photo } }) : await api('/profile/photo', { method: 'DELETE' });
      await refresh(r.user); setPhotoVersion((v) => v + 1); setPhotoOpen(false);
      toast({ tone: 'success', title: photo ? 'Photo updated' : 'Photo removed' });
    } catch (ex) { toast({ tone: 'error', title: 'Photo not saved', text: ex.message }); } finally { setBusy(false); }
  };
  const a = user.academic;

  return (
    <div>
      <PageHeader title="My profile" subtitle="Your account details. Protected fields can only be changed by your institution." />
      <div className="card profile-hero mb" style={{ marginBottom: 18 }}>
        <Avatar user={user} size="lg" version={photoVersion} />
        <div style={{ flex: 1, minWidth: 220 }}>
          <h1>{user.name}</h1>
          <div className="row mt-s">
            <Badge tone="violet">{ROLE_LABEL[user.role]}</Badge>
            {!isStudent && <Badge tone={STATUS_TONE[user.status || 'active']}>{STATUS_LABEL[user.status || 'active']}</Badge>}
            {user.demo && <Badge tone="amber">Demo account</Badge>}
          </div>
          <p className="muted small mt-s">{isStudent ? [user.studentId, a && `${a.departmentName} · Section ${a.sectionName} · ${a.batchLabel}`].filter(Boolean).join(' · ') : [user.designation, user.employeeId, user.role === 'management' ? 'Institution management' : a?.departmentName].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => { setPhoto(''); setPhotoOpen(true); }}>{Icon.camera} Change photo</button>
          {!editing && <button className="btn btn-primary" onClick={start}>Edit profile</button>}
        </div>
      </div>

      {editing ? (
        <Card title="Edit profile">
          <form className="stack" onSubmit={save} noValidate>
            <div className="form-grid">
              <Field id="pf-name" label="Full name" error={err('name')} ok={touched.name && !live.name}><input id="pf-name" className="input" value={f.name} onChange={set('name')} aria-invalid={Boolean(err('name'))} /></Field>
              <Field id="pf-email" label={isStudent ? 'College email' : 'Official email'} error={err('email')} ok={touched.email && !live.email}><input id="pf-email" type="email" className="input" value={f.email} onChange={set('email')} aria-invalid={Boolean(err('email'))} /></Field>
              {f.email.trim().toLowerCase() !== (user.email || '') && (
                <Field id="pf-cur" label="Current password (to change email)" error={err('currentPassword')}><PasswordInput id="pf-cur" value={f.currentPassword} onChange={set('currentPassword')} invalid={Boolean(err('currentPassword'))} /></Field>
              )}
              {!isStudent && <Field id="pf-des" label="Designation" error={err('designation')} ok={touched.designation && !live.designation}><input id="pf-des" className="input" value={f.designation} onChange={set('designation')} /></Field>}
              {isStudent && <Field id="pf-branch" label="Branch / specialisation" error={err('branch')}><input id="pf-branch" className="input" value={f.branch} onChange={set('branch')} placeholder="e.g. Artificial Intelligence" /></Field>}
              {isStudent && <Field id="pf-year" label="Year of study" error={err('yearOfStudy')}><select id="pf-year" className="select" value={f.yearOfStudy} onChange={set('yearOfStudy')}><option value="">Select</option>{[1, 2, 3, 4, 5, 6].map((y) => <option key={y} value={y}>Year {y}</option>)}</select></Field>}
              {isStudent && <Field id="pf-sem" label="Semester" error={err('semester')}><select id="pf-sem" className="select" value={f.semester} onChange={set('semester')}><option value="">Select</option>{Array.from({ length: 12 }, (_, i) => i + 1).map((y) => <option key={y} value={y}>Semester {y}</option>)}</select></Field>}
              <Field id="pf-mobile" label="Phone number (leave empty to keep)" error={err('mobileNumber') || err('mobileCountry')} hint={user.mobileMasked ? `Current: ${user.mobileMasked}` : undefined}>
                <div className="phone-row">
                  <select className="select" aria-label="Country code" value={f.mobileCountry} onChange={set('mobileCountry')}>{countries.map(({ c, code }) => <option key={c} value={c}>{c} +{code}</option>)}</select>
                  <input id="pf-mobile" className="input" type="tel" value={f.mobileNumber} onChange={set('mobileNumber')} placeholder="New number" />
                </div>
              </Field>
            </div>
            <ErrorBox error={error} />
            <div className="row"><button className="btn btn-primary" disabled={busy || Object.keys(live).length > 0}>{busy ? 'Saving…' : 'Save changes'}</button><button type="button" className="btn" onClick={() => setEditing(false)} disabled={busy}>Cancel</button></div>
          </form>
        </Card>
      ) : (
        <div className="grid grid-2">
          <Card title="Personal details">
            <div className="kv">
              <ReadOnly label="Full name" value={user.name} />
              <ReadOnly label={isStudent ? 'College email' : 'Official email'} value={user.email} />
              <ReadOnly label="Phone number" value={user.mobileMasked} />
              <ReadOnly label="Username" value={user.username} locked />
              {!isStudent && <ReadOnly label="Designation" value={user.designation} />}
              {!isStudent && <ReadOnly label="Employee ID" value={user.employeeId} locked />}
            </div>
          </Card>
          {isStudent ? (
            <Card title="Academic details">
              <div className="kv">
                <ReadOnly label="Registration number" value={user.studentId} locked />
                <ReadOnly label="Department" value={a?.departmentName} locked />
                <ReadOnly label="Section" value={a?.sectionName} locked />
                <ReadOnly label="Academic batch" value={a?.batchLabel} locked />
                <ReadOnly label="Branch" value={user.branch} />
                <ReadOnly label="Year / semester" value={[user.yearOfStudy && `Year ${user.yearOfStudy}`, user.semester && `Semester ${user.semester}`].filter(Boolean).join(' · ')} />
              </div>
            </Card>
          ) : (
            <Card title="Role and access">
              <div className="kv">
                <ReadOnly label="Role" value={ROLE_LABEL[user.role]} locked />
                <ReadOnly label="Approval status" value={STATUS_LABEL[user.status || 'active']} locked />
                <ReadOnly label="Data access" value={user.role === 'management' ? 'Institution-wide' : user.access?.accessScope === 'all' ? 'All departments' : user.access?.assignments?.map((x) => `${x.departmentCode}${x.sectionName ? `-${x.sectionName}` : ''}`).join(', ') || 'No classes assigned'} locked />
                <ReadOnly label="Biometric enrolment" value={bio.data ? BIO[bio.data]?.[1] : '…'} />
                {user.approvedBy && <ReadOnly label="Approved by" value={`${user.approvedBy} · ${fmtDate(user.approvedAt)}`} />}
                <ReadOnly label="Last sign-in" value={user.lastLoginAt ? fmtDate(user.lastLoginAt) : '—'} />
              </div>
            </Card>
          )}
        </div>
      )}

      {isStudent && !editing && <div className="mt"><StudentFaceRegistration /></div>}

      {photoOpen && (
        <ConfirmModal title="Profile photo" busy={busy} confirmLabel={photo ? 'Save photo' : 'Remove current photo'} danger={!photo} onConfirm={savePhoto} onClose={() => setPhotoOpen(false)}
          message={<PhotoPicker value={photo} onChange={setPhoto} id="pp" />} />
      )}
    </div>
  );
}

// ---------- Settings ----------
const TABS = [['appearance', 'Appearance', Icon.sun], ['notifications', 'Notifications', Icon.bell], ['security', 'Password & security', Icon.key], ['account', 'Account', Icon.user]];
// Faculty also get a "Profile photo" tab (their registration has no photo step).
const tabsFor = (user) => (user?.role === 'admin' ? [...TABS.slice(0, 1), ['photo', 'Profile photo', Icon.camera], ...TABS.slice(1)] : TABS);

export function SettingsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs = tabsFor(user);
  const tab = tabs.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'appearance';
  return (
    <div>
      <PageHeader title="Settings" subtitle="Appearance, notifications and the security of your account." />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {tabs.map(([k, l, ic]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setParams({ tab: k })} aria-current={tab === k ? 'page' : undefined}>{ic}{l}</button>)}
        </nav>
        <div className="stack">
          {tab === 'appearance' && <Appearance />}
          {tab === 'photo' && <ProfilePhotoSettings />}
          {tab === 'notifications' && <NotificationSettings />}
          {tab === 'security' && <><ChangePassword /><Sessions /><Activity /></>}
          {tab === 'account' && <AccountTab />}
        </div>
      </div>
    </div>
  );
}

function Appearance() {
  const { pref, setTheme } = useTheme();
  return (
    <Card title="Theme">
      <p className="small muted mb">Choose how ProctorExam looks. Your choice is saved to your account and used on every device you sign in on.</p>
      <div className="theme-cards" role="radiogroup" aria-label="Theme">
        {[['light', 'Light'], ['dark', 'Dark'], ['system', 'System default']].map(([k, l]) => (
          <button key={k} className={`theme-card ${pref === k ? 'on' : ''}`} onClick={() => setTheme(k)} role="radio" aria-checked={pref === k}>
            <div className={`pv ${k}`}><i /></div>
            <b>{l}</b>
            {k === 'system' && <div className="xs muted">Follows your device</div>}
          </button>
        ))}
      </div>
    </Card>
  );
}

const CAT_TEXT = {
  examReminders: 'About an hour before a scheduled exam starts.',
  results: 'When your result is ready after submitting an exam.',
  reportEmails: 'Your individual PDF result report by email.',
  facultyRegistration: 'Decisions about your faculty account (always sent).',
  pendingFaculty: 'New or resubmitted faculty registrations awaiting your approval.',
  security: 'Password changes, resets and suspicious sign-in attempts (always sent).',
  announcements: 'Announcements published by management.',
};
const CAT_LABEL = { examReminders: 'Exam reminders', results: 'Examination results', reportEmails: 'PDF report emails', facultyRegistration: 'Faculty registration decisions', pendingFaculty: 'Pending faculty registrations', security: 'Account security', announcements: 'Management announcements' };
const ESSENTIAL = new Set(['facultyRegistration', 'security']);

function NotificationSettings() {
  const { user, refresh } = useAuth();
  const toast = useToast();
  const [prefs, setPrefs] = useState(user.notificationPrefs || {});
  const save = async (k, v) => {
    const next = { ...prefs, [k]: v };
    setPrefs(next);
    try { const r = await api('/profile/preferences', { method: 'PUT', body: { notifications: { [k]: v } } }); await refresh(r.user); setPrefs(r.user.notificationPrefs); toast({ tone: 'success', text: `${CAT_LABEL[k]}: ${v ? 'on' : 'off'}` }); } catch (ex) { setPrefs(prefs); toast({ tone: 'error', title: 'Not saved', text: ex.message }); }
  };
  return (
    <Card title="Notification preferences">
      <p className="small muted">Optional notifications can be switched off. Security and account-decision notifications are essential and always delivered.</p>
      <div className="mt">
        {Object.keys(prefs).map((k) => (
          <div className="setting-row" key={k}>
            <div><b>{CAT_LABEL[k]} {ESSENTIAL.has(k) && <Badge tone="gray">essential</Badge>}</b><span className="d">{CAT_TEXT[k]}</span></div>
            <Switch checked={Boolean(prefs[k])} disabled={ESSENTIAL.has(k)} onChange={(v) => save(k, v)} label={CAT_LABEL[k]} />
          </div>
        ))}
      </div>
    </Card>
  );
}

function ChangePassword() {
  const { user } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [signOutOthers, setSignOutOthers] = useState(true);
  const [touched, setTouched] = useState({});
  const [serverErrors, setServerErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const live = {
    ...(!f.currentPassword ? { currentPassword: 'Enter your current password' } : {}),
    ...(validatePassword(f.newPassword, { email: user.email, studentId: user.studentId || user.employeeId, username: user.username }) ? { newPassword: validatePassword(f.newPassword, { email: user.email, studentId: user.studentId || user.employeeId, username: user.username }) } : {}),
    ...(f.newPassword && f.newPassword === f.currentPassword ? { newPassword: 'The new password must be different from your current password' } : {}),
    ...(validateConfirmPassword(f.newPassword, f.confirmPassword) ? { confirmPassword: validateConfirmPassword(f.newPassword, f.confirmPassword) } : {}),
  };
  const err = (k) => serverErrors[k] || (touched[k] ? live[k] : null);
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setTouched({ ...touched, [k]: true }); setServerErrors({ ...serverErrors, [k]: undefined }); };
  const submit = async (e) => {
    e.preventDefault();
    setTouched({ currentPassword: true, newPassword: true, confirmPassword: true });
    if (Object.keys(live).length) return;
    setBusy(true);
    try {
      const r = await api('/auth/change-password', { method: 'POST', body: { ...f, signOutOthers } });
      setF({ currentPassword: '', newPassword: '', confirmPassword: '' }); setTouched({});
      toast({ tone: 'success', title: 'Password changed', text: r.message });
    } catch (ex) { if (ex.details?.fields) setServerErrors(ex.details.fields); else toast({ tone: 'error', title: 'Not changed', text: ex.message }); } finally { setBusy(false); }
  };
  return (
    <Card title="Change password">
      <form className="stack" style={{ gap: 14, maxWidth: 460 }} onSubmit={submit} noValidate>
        <Field id="cp-cur" label="Current password" error={err('currentPassword')}><PasswordInput id="cp-cur" value={f.currentPassword} onChange={set('currentPassword')} invalid={Boolean(err('currentPassword'))} /></Field>
        <Field id="cp-new" label="New password" error={err('newPassword')} ok={touched.newPassword && !live.newPassword}><PasswordInput id="cp-new" autoComplete="new-password" value={f.newPassword} onChange={set('newPassword')} invalid={Boolean(err('newPassword'))} /></Field>
        <StrengthMeter strength={passwordStrength(f.newPassword)} />
        <ul className="pw-checks">{passwordChecklist(f.newPassword).map(([ok, l]) => <li key={l} className={f.newPassword && ok ? 'ok' : ''}>{f.newPassword && ok ? '✓' : '•'} {l}</li>)}</ul>
        <Field id="cp-conf" label="Confirm new password" error={err('confirmPassword')} ok={touched.confirmPassword && !live.confirmPassword}><PasswordInput id="cp-conf" autoComplete="new-password" value={f.confirmPassword} onChange={set('confirmPassword')} invalid={Boolean(err('confirmPassword'))} /></Field>
        <label className="checkbox"><input type="checkbox" checked={signOutOthers} onChange={(e) => setSignOutOthers(e.target.checked)} /><span>Sign out all my other devices</span></label>
        <div><button className="btn btn-primary" disabled={busy || Object.keys(live).length > 0}>{busy ? 'Changing…' : 'Change password'}</button></div>
      </form>
    </Card>
  );
}

const device = (ua = '') => {
  const b = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return [b, os].filter(Boolean).join(' on ') || 'Unknown device';
};

function Sessions() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const s = useApi(() => api('/auth/sessions'), []);
  const [confirm, setConfirm] = useState(false);
  const revoke = async (row) => {
    await api(`/auth/sessions/${row._id}`, { method: 'DELETE' });
    if (row.current) { await logout(); navigate('/login'); return; }
    toast({ tone: 'success', text: 'Device signed out' }); s.reload();
  };
  const all = async () => { await api('/auth/logout-all', { method: 'POST', body: {} }); await logout(); navigate('/login'); };
  return (
    <Card title="Active sessions" actions={<button className="btn btn-danger btn-sm" onClick={() => setConfirm(true)}>{Icon.logout} Log out from all devices</button>}>
      {s.loading ? <Loading /> : s.error ? <ErrorBox error={s.error} /> : s.data.map((row) => (
        <div className="session-row" key={row._id}>
          <div className="ic">{Icon.monitor}</div>
          <div><b className="small" style={{ color: 'var(--heading)' }}>{device(row.userAgent)}</b> {row.current && <Badge tone="green">This device</Badge>}<div className="xs muted">Signed in {fmtDate(row.createdAt)} · last active {fmtDate(row.lastSeenAt)}{row.ip ? ` · ${row.ip}` : ''}</div></div>
          <button className="btn btn-sm" onClick={() => revoke(row)}>{row.current ? 'Sign out' : 'Revoke'}</button>
        </div>
      ))}
      {confirm && <ConfirmModal title="Log out from all devices?" message="Every session, including this one, is ended. You will need to sign in again everywhere." confirmLabel="Log out everywhere" danger onConfirm={all} onClose={() => setConfirm(false)} />}
    </Card>
  );
}

function Activity() {
  const a = useApi(() => api('/auth/activity'), []);
  if (a.loading) return <Card title="Recent sign-in activity"><Loading /></Card>;
  if (a.error) return <ErrorBox error={a.error} />;
  return (
    <Card title="Recent sign-in activity" actions={<span className="xs muted">Password last changed: {a.data.passwordChangedAt ? fmtDate(a.data.passwordChangedAt) : 'not recorded'}</span>}>
      {a.data.alerts.length > 0 && <div className="stack mb" style={{ gap: 8 }}>{a.data.alerts.map((x) => <div key={x.text} className={x.level === 'high' ? 'error-box' : x.level === 'medium' ? 'warn-box' : 'info-box'}>{Icon.alert && <strong>Security alert: </strong>}{x.text}</div>)}</div>}
      {a.data.logins.length === 0 ? <Empty title="No sign-ins recorded yet" /> : (
        <div className="table-wrap"><table>
          <thead><tr><th>When</th><th>Result</th><th>Device</th><th>Network address</th></tr></thead>
          <tbody>{a.data.logins.map((l, i) => <tr key={i}><td className="nowrap">{fmtDate(l.at)}</td><td>{l.success ? <Badge tone="green">Signed in</Badge> : <Badge tone="red">{l.reason === 'wrong-password' ? 'Wrong password' : l.reason === 'change-password-wrong-current' ? 'Wrong current password' : 'Refused'}</Badge>}</td><td className="small">{device(l.userAgent)}</td><td className="mono xs">{l.ip || '—'}</td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
  );
}

// Optional profile photo (faculty): upload from this device → preview → save; change or remove
// later. Checked here (type, size, readable image) and again on the server (type, 300 KB limit
// after resizing, file signature). Saved only for the signed-in account (PUT /api/profile/photo).
// This is NOT the biometric face enrolment used for identity verification (Face enrolment page).
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_PHOTO_UPLOAD_MB = 5;
export function photoFileError(file) {
  if (!file) return 'Choose a photo to upload';
  if (!PHOTO_TYPES.includes(file.type)) return 'This file type is not allowed. Choose a JPEG, PNG or WebP image.';
  if (!file.size) return 'This file is empty. Choose another photo.';
  if (file.size > MAX_PHOTO_UPLOAD_MB * 1024 * 1024) return `This photo is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). The limit is ${MAX_PHOTO_UPLOAD_MB} MB.`;
  return null;
}

function ProfilePhotoSettings() {
  const { user, refresh } = useAuth();
  const toast = useToast();
  const [preview, setPreview] = useState(null); // resized photo awaiting Save
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const fileRef = useRef(null);
  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // choosing the same file again still triggers a change
    if (!file) return;
    setError(null);
    const bad = photoFileError(file);
    if (bad) { setPreview(null); setError(bad); return; }
    try { setPreview(await fileToPhoto(file)); setFileName(file.name); } catch (ex) { setPreview(null); setError(ex.message || 'This file could not be read as an image'); }
  };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api('/profile/photo', { method: 'PUT', body: { photo: preview } });
      await refresh(r.user);
      setPreview(null); setFileName('');
      toast({ tone: 'success', title: 'Profile photo saved' });
    } catch (ex) { setError(ex.details?.fields?.photo || ex.message || 'The photo could not be saved. Try again.'); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api('/profile/photo', { method: 'DELETE' });
      await refresh(r.user); setConfirmRemove(false);
      toast({ tone: 'success', title: 'Profile photo removed' });
    } catch (ex) { setConfirmRemove(false); setError(ex.message || 'The photo could not be removed. Try again.'); } finally { setBusy(false); }
  };
  return (
    <Card title="Profile photo">
      <p className="small muted mb">Shown on your profile, your dashboard and next to your name. Optional. It is <strong>not</strong> used for identity verification during exams; that uses <Link to="/admin/face">Face enrolment</Link>, which is separate.</p>
      <div className="row" style={{ gap: 24, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div className="stack" style={{ gap: 6, alignItems: 'center' }} data-testid="photo-current">
          <Avatar user={user} size="lg" />
          <span className="xs muted">{user.hasPhoto ? 'Current photo' : 'No photo yet'}</span>
        </div>
        {preview && (
          <div className="stack" style={{ gap: 6, alignItems: 'center' }}>
            <div className="photo-preview" style={{ borderStyle: 'solid', width: 96, height: 96 }}><img src={preview} alt="Preview of the new profile photo" data-testid="photo-new-preview" /></div>
            <span className="xs muted">Preview: not saved yet</span>
          </div>
        )}
        <div className="stack" style={{ gap: 10, flex: 1, minWidth: 220 }}>
          <input ref={fileRef} id="settings-photo-file" type="file" accept={PHOTO_TYPES.join(',')} onChange={onFile} hidden aria-describedby="settings-photo-msg" />
          <div className="row">
            {preview ? (
              <>
                <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save photo'}</button>
                <button type="button" className="btn" onClick={() => fileRef.current?.click()} disabled={busy}>Choose another</button>
                <button type="button" className="btn btn-ghost" onClick={() => { setPreview(null); setFileName(''); setError(null); }} disabled={busy}>Cancel</button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={busy}>{Icon.upload} {user.hasPhoto ? 'Change photo' : 'Upload photo'}</button>
                {user.hasPhoto && <button type="button" className="btn btn-ghost" onClick={() => setConfirmRemove(true)} disabled={busy}>Remove photo</button>}
              </>
            )}
          </div>
          {error ? <span id="settings-photo-msg" className="err" role="alert">{error}</span>
            : <span id="settings-photo-msg" className="hint xs">{preview ? `${fileName} — check the preview, then press Save photo.` : `JPEG, PNG or WebP, up to ${MAX_PHOTO_UPLOAD_MB} MB. The photo is cropped to a square and resized before upload.`}</span>}
        </div>
      </div>
      {confirmRemove && <ConfirmModal title="Remove profile photo?" message="Your initials will be shown instead. You can upload a new photo at any time." confirmLabel="Remove photo" danger busy={busy} onConfirm={remove} onClose={() => setConfirmRemove(false)} />}
    </Card>
  );
}

function AccountTab() {
  const { user } = useAuth();
  const toast = useToast();
  const a = useApi(() => api('/auth/activity'), []);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const request = async () => {
    setBusy(true);
    try { await api('/profile/deactivation', { method: 'POST', body: { reason } }); toast({ tone: 'success', title: 'Request sent', text: 'Management will review your request.' }); setReason(''); a.reload(); } catch (ex) { toast({ tone: 'error', title: 'Not sent', text: ex.message }); } finally { setBusy(false); }
  };
  const withdraw = async () => { await api('/profile/deactivation', { method: 'DELETE' }); a.reload(); };
  if (user.role === 'management') return <Card title="Account"><p className="small muted">Management accounts are deactivated by another management user or the system administrator.</p></Card>;
  const open = a.data?.deactivationRequest;
  return (
    <Card title="Request account deactivation">
      <p className="small muted mb">Ask management to deactivate your account. Your examination records are kept by the institution as required. You can withdraw the request while it is open.</p>
      {open ? (
        <div className="stack"><div className="warn-box">Request sent {fmtDate(open.createdAt)} — waiting for management.</div><div><button className="btn" onClick={withdraw}>Withdraw request</button></div></div>
      ) : (
        <div className="stack" style={{ maxWidth: 520 }}>
          <Field id="deact" label="Reason" error={reason && reason.trim().length < 5 ? 'At least 5 characters' : null}><textarea id="deact" className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} /></Field>
          <div><button className="btn btn-danger" disabled={busy || reason.trim().length < 5} onClick={request}>Send deactivation request</button></div>
        </div>
      )}
    </Card>
  );
}

export function NotificationsPage() {
  const n = useApi(() => api('/profile/notifications'), []);
  const ann = useApi(() => api('/announcements'), []);
  const readAll = async () => { await api('/profile/notifications/read', { method: 'POST', body: {} }); n.reload(); };
  return (
    <div>
      <PageHeader title="Notifications" subtitle="Messages about your exams, results, account and announcements." actions={<><button className="btn" onClick={readAll}>Mark all read</button><a className="btn" href="/settings?tab=notifications">{Icon.settings} Preferences</a></>} />
      <div className="grid grid-2">
        <Card title="Your notifications">
          {n.loading ? <Loading /> : n.error ? <ErrorBox error={n.error} /> : n.data.items.length === 0 ? <Empty title="No notifications yet" /> : (
            <div className="notif-list" style={{ maxHeight: 'none' }}>
              {n.data.items.map((x) => <div key={x._id} className={`notif ${x.read ? '' : 'unread'}`}><span className="ndot" /><div><b>{x.title}</b>{x.body && <p>{x.body}</p>}<time>{fmtDate(x.createdAt)}</time></div></div>)}
            </div>
          )}
        </Card>
        <Card title="Announcements">
          {ann.loading ? <Loading /> : ann.error ? <ErrorBox error={ann.error} /> : ann.data.length === 0 ? <Empty title="No announcements" /> : ann.data.map((x) => (
            <div key={x._id} className="rec" style={{ marginBottom: 10 }}><strong>{x.title}</strong><p className="small mt-s pre">{x.body}</p><div className="xs muted mt-s">{x.createdByName} · {fmtDate(x.createdAt)}</div></div>
          ))}
        </Card>
      </div>
    </div>
  );
}
