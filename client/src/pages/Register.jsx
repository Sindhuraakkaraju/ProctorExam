// Public registration: first choose the account type, then fill in the matching form.
// Students are signed in immediately. Faculty registrations (employee ID, designation,
// department) are created in PENDING status and need approval by MANAGEMENT (enforced by the
// server). Faculty registration has no photo or camera step: after approval, faculty add an
// optional profile photo in Settings → Profile photo.
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { getCountries, getCountryCallingCode, isValidPhoneNumber, parsePhoneNumber } from 'libphonenumber-js';
import { api } from '../api.js';
import { homeFor, useAuth } from '../auth.jsx';
import { ErrorBox, Icon, PasswordInput, StrengthMeter, useToast } from '../components/ui.jsx';
import ThemeToggle from '../components/ThemeToggle.jsx';
import AcademicFields, { useAcademicStructure, validateAcademic } from '../components/AcademicFields.jsx';
import { passwordChecklist, passwordStrength, validateConfirmPassword, validateDesignation, validateEmail, validateEmployeeId, validateName, validatePassword, validateStudentId } from '../../../shared/validation.mjs';

function defaultCountry() {
  const region = (navigator.language || '').split('-')[1];
  return region && getCountries().includes(region.toUpperCase()) ? region.toUpperCase() : 'IN';
}

export const passwordIssues = passwordChecklist;

// Same rules as the server (shared/validation.mjs); the server re-validates everything.
function validate(type, f) {
  const e = {};
  const put = (k, msg) => { if (msg) e[k] = msg; };
  put('name', validateName(f.name));
  put('email', validateEmail(f.email));
  if (type === 'student') put('studentId', validateStudentId(f.studentId));
  if (type === 'teacher') {
    put('employeeId', validateEmployeeId(f.employeeId));
    put('designation', validateDesignation(f.designation));
  }
  if (!f.mobileNumber.trim()) e.mobileNumber = 'Mobile number is required';
  else if (/[^0-9 ()+-]/.test(f.mobileNumber)) e.mobileNumber = 'Mobile number may contain only digits, spaces and + - ( )';
  else if (!isValidPhoneNumber(f.mobileNumber, f.mobileCountry)) e.mobileNumber = 'Enter a valid mobile number for the selected country code';
  else if (parsePhoneNumber(f.mobileNumber, f.mobileCountry).countryCallingCode !== getCountryCallingCode(f.mobileCountry)) e.mobileNumber = 'The number does not match the selected country code';
  put('password', validatePassword(f.password, { email: f.email.trim().toLowerCase(), studentId: type === 'student' ? f.studentId.trim() : f.employeeId.trim() }));
  put('confirmPassword', validateConfirmPassword(f.password, f.confirmPassword));
  Object.assign(e, validateAcademic(f, type === 'teacher' ? ['departmentId'] : undefined));
  return e;
}

// Student registration is filled strictly field by field, in this order: a field is enabled
// only when every field before it passes validation (disabled fields cannot be focused or
// edited). If an earlier field becomes invalid again, every later field is locked again.
const STUDENT_SEQUENCE = ['name', 'email', 'studentId', 'departmentId', 'sectionId', 'batchId', 'mobileNumber', 'password', 'confirmPassword'];
// Faculty registration follows the same rule, in the faculty form's existing field order.
const FACULTY_SEQUENCE = ['name', 'email', 'employeeId', 'designation', 'departmentId', 'mobileNumber', 'password', 'confirmPassword'];

const FIELD_LABELS = { name: 'Full name', email: 'Email', studentId: 'Registration number', employeeId: 'Employee ID', designation: 'Designation', departmentId: 'Department', sectionId: 'Section', batchId: 'Academic year', mobileNumber: 'Mobile number', password: 'Password', confirmPassword: 'Confirm password' };

function Field({ id, label, error, ok, hint, children, locked, ...props }) {
  return (
    <div className={`field${ok ? ' field-ok' : ''}${locked ? ' field-locked' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children || <input id={id} className="input" aria-invalid={Boolean(error)} aria-describedby={`${id}-msg`} disabled={locked} {...props} />}
      {error ? <span id={`${id}-msg`} className="err" role="alert">{error}</span> : hint ? <span id={`${id}-msg`} className="hint">{hint}</span> : null}
    </div>
  );
}

function TypeChooser({ onChoose }) {
  const opt = (type, title, text, icon) => (
    <button type="button" className="type-option" onClick={() => onChoose(type)}>
      <span className="fi">{icon}</span>
      <span><strong>{title}</strong><span className="small muted">{text}</span></span>
      <span aria-hidden="true" className="muted">→</span>
    </button>
  );
  return (
    <div className="stack" style={{ gap: 12 }}>
      <h2 id="type-q">What type of account do you want to create?</h2>
      <div role="group" aria-labelledby="type-q" className="stack" style={{ gap: 10 }}>
        {opt('student', 'Student', 'Take examinations, view results and track your progress. Active immediately.', Icon.cap)}
        {opt('teacher', 'Faculty', 'Create examinations and review results. Requires approval by management.', Icon.briefcase)}
      </div>
    </div>
  );
}

export default function Register() {
  const { user, register } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [type, setType] = useState(() => (['student', 'teacher'].includes(params.get('type')) ? params.get('type') : null));
  const [form, setForm] = useState({ name: '', email: '', studentId: '', employeeId: '', designation: '', mobileCountry: defaultCountry(), mobileNumber: '', password: '', confirmPassword: '', departmentId: '', sectionId: '', batchId: '' });
  const structure = useAcademicStructure();
  const [touched, setTouched] = useState({}); // fields the user has typed in or left
  const [serverErrors, setServerErrors] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [pendingDone, setPendingDone] = useState(null);
  const countries = useMemo(() => {
    const names = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
    return getCountries().map((c) => ({ c, code: getCountryCallingCode(c), name: names?.of(c) || c })).sort((a, b) => a.name.localeCompare(b.name));
  }, []);

  useEffect(() => { api('/health').then((h) => setEnabled(h.registration !== false)).catch(() => {}); }, []);
  if (user) return <Navigate to={homeFor(user)} replace />;

  // Errors are recomputed on every keystroke and shown for a field as soon as the user has
  // typed in it or left it (or after a submit attempt). Server-side errors are shown until
  // that field is edited again.
  const live = type ? validate(type, form) : {};
  // Sequential unlocking (student and faculty forms): the first invalid field in the form's
  // sequence is the last enabled one; everything after it is locked.
  const SEQUENCE = type === 'teacher' ? FACULTY_SEQUENCE : STUDENT_SEQUENCE;
  const firstInvalid = type ? SEQUENCE.findIndex((k) => live[k]) : -1;
  const locked = (k) => firstInvalid !== -1 && SEQUENCE.indexOf(k) > firstInvalid;
  const lockedHint = (k) => (locked(k) && SEQUENCE.indexOf(k) === firstInvalid + 1 ? `Complete “${FIELD_LABELS[SEQUENCE[firstInvalid]]}” first` : undefined);
  const shown = (k) => (locked(k) ? undefined : serverErrors[k] || ((touched[k] || submitted) ? live[k] : undefined));
  const errors = Object.fromEntries(Object.keys(FIELD_LABELS).map((k) => [k, shown(k)]).filter(([, v]) => v));
  const valid = Object.keys(live).length === 0;
  const touch = (k) => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));
  const set = (k) => (e) => {
    setForm({ ...form, [k]: e.target.value });
    touch(k);
    if (serverErrors[k]) setServerErrors({ ...serverErrors, [k]: undefined });
  };
  const blur = (k) => () => touch(k);
  const isOk = (k) => !locked(k) && touched[k] && !live[k] && !serverErrors[k];

  const submit = async (e) => {
    e.preventDefault();
    setSubmitted(true);
    setServerError(null);
    const v = validate(type, form);
    if (Object.keys(v).length) {
      const first = SEQUENCE.find((k) => v[k]) || Object.keys(v)[0];
      document.getElementById(`reg-${first}`)?.focus();
      return;
    }
    setBusy(true);
    try {
      const body = {
        accountType: type, name: form.name.trim(), email: form.email.trim(), mobileCountry: form.mobileCountry, mobileNumber: form.mobileNumber.trim(), password: form.password, confirmPassword: form.confirmPassword, departmentId: form.departmentId,
        ...(type === 'student' ? { studentId: form.studentId.trim(), sectionId: form.sectionId, batchId: form.batchId } : { employeeId: form.employeeId.trim(), designation: form.designation.trim() }),
      };
      if (type === 'student') {
        const u = await register(body);
        toast({ tone: 'success', title: 'Account created', text: 'Welcome! You are now signed in.' });
        navigate(homeFor(u), { replace: true });
      } else {
        const r = await api('/auth/register', { method: 'POST', body });
        setPendingDone(r);
      }
    } catch (err) {
      if (err.details?.fields) setServerErrors(err.details.fields);
      else if (err.details?.field) setServerErrors({ [err.details.field]: err.message });
      else setServerError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const pwChecks = passwordIssues(form.password);

  return (
    <div className="login-page">
      <aside className="login-aside" aria-label="About ProctorExam">
        <Link to="/" className="brand"><div className="brand-mark">{Icon.logo}</div><div><div className="brand-name">ProctorExam</div><div className="brand-sub">AI-powered examination platform</div></div></Link>
        <div>
          <h1>Create your ProctorExam account</h1>
          <p className="lead">Students can start immediately. Faculty registrations are reviewed and approved by your institution's management before they are activated.</p>
        </div>
        <p className="xs" style={{ color: '#6f7f9f' }}>Your mobile number is stored encrypted and is never shown publicly.</p>
      </aside>
      <main className="login-main">
        <div className="theme-float"><ThemeToggle /></div>
        <div className="login-card" style={{ maxWidth: 460 }}>
          <h2>Create account</h2>
          <p className="muted small mt-s mb">Already have an account? <Link to="/login">Sign in</Link></p>
          {!enabled ? (
            <div className="warn-box">Self-registration is disabled on this server. Ask your institution for an account.</div>
          ) : pendingDone ? (
            <div className="stack" role="status">
              <div className="success-box"><strong>Request submitted.</strong> {pendingDone.message}</div>
              <p className="small muted">You will be able to sign in with <strong>{pendingDone.user.email}</strong> or your employee ID once management approves your registration. You will receive an email with the decision.</p>
              <Link className="btn btn-primary" to="/login">Back to sign in</Link>
            </div>
          ) : !type ? (
            <TypeChooser onChoose={(t) => { setType(t); setTouched({}); setSubmitted(false); setServerErrors({}); setServerError(null); }} />
          ) : (
            <form onSubmit={submit} className="stack" style={{ gap: 14 }} noValidate>
              <div className="row between">
                <span className="badge badge-violet">{type === 'student' ? 'Student account' : 'Faculty registration'}</span>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setType(null)}>Change type</button>
              </div>
              {type === 'teacher' && <div className="info-box xs">Your registration stays <strong>pending</strong> until management reviews your details. You cannot sign in before approval. After approval you can add a profile photo in <em>Settings</em>.</div>}
              <Field id="reg-name" label="Full name" autoComplete="name" value={form.name} onChange={set('name')} onBlur={blur('name')} error={errors.name} ok={isOk('name')} hint="Letters, spaces, hyphens, apostrophes and dots after initials (e.g. K. Ramesh, Anne-Marie)" autoFocus />
              <Field id="reg-email" label={type === 'teacher' ? 'Official email address' : 'Email address'} type="email" autoComplete="email" autoCapitalize="none" value={form.email} onChange={set('email')} onBlur={blur('email')} error={errors.email} ok={isOk('email')} hint={lockedHint('email') || (type === 'teacher' ? 'Use your institution email address' : undefined)} locked={locked('email')} />
 {type === 'teacher' && (
                <div className="form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                  <Field id="reg-employeeId" label="Employee ID" autoCapitalize="characters" value={form.employeeId} onChange={set('employeeId')} onBlur={blur('employeeId')} error={errors.employeeId} ok={isOk('employeeId')} hint={lockedHint('employeeId') || 'As issued by your institution'} locked={locked('employeeId')} />
                  <Field id="reg-designation" label="Designation" value={form.designation} onChange={set('designation')} onBlur={blur('designation')} error={errors.designation} ok={isOk('designation')} hint={lockedHint('designation') || 'e.g. Assistant Professor'} locked={locked('designation')} />
                </div>
              )}
              {type === 'student' && <Field id="reg-studentId" label="Registration number (roll number)" autoCapitalize="characters" value={form.studentId} onChange={set('studentId')} onBlur={blur('studentId')} error={errors.studentId} ok={isOk('studentId')} hint={lockedHint('studentId') || '4–20 letters or digits, as issued by your institution'} locked={locked('studentId')} />}
              {structure.error ? <div className="error-box xs">Could not load departments: {structure.error.message}</div> : (
                <AcademicFields structure={structure.data} idPrefix="reg" fields={type === 'teacher' ? ['departmentId'] : undefined} labels={type === 'teacher' ? { departmentId: 'Your department' } : undefined}
                  value={form} errors={errors} locked={Object.fromEntries(['departmentId', 'sectionId', 'batchId'].map((k) => [k, locked(k)]))}
                  hints={Object.fromEntries(['departmentId', 'sectionId', 'batchId'].map((k) => [k, lockedHint(k)]))}
                  onChange={(next, k) => { setForm({ ...form, ...next }); touch(k); if (serverErrors[k]) setServerErrors({ ...serverErrors, [k]: undefined }); }} />
              )}
              <Field id="reg-mobileNumber" label="Mobile number" error={errors.mobileNumber || errors.mobileCountry} ok={isOk('mobileNumber')} hint={lockedHint('mobileNumber') || 'Select your country code, then enter the number'} locked={locked('mobileNumber')}>
                <div className="phone-row">
                  <select id="reg-mobileCountry" className="select" aria-label="Country code" disabled={locked('mobileNumber')} value={form.mobileCountry} onChange={(e) => { setForm({ ...form, mobileCountry: e.target.value }); if (form.mobileNumber) touch('mobileNumber'); }}>
                    {countries.map(({ c, code, name }) => <option key={c} value={c}>{name} (+{code})</option>)}
                  </select>
                  <input id="reg-mobileNumber" className="input" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="98765 43210" disabled={locked('mobileNumber')} value={form.mobileNumber} onChange={set('mobileNumber')} onBlur={blur('mobileNumber')} aria-invalid={Boolean(errors.mobileNumber)} aria-describedby="reg-mobileNumber-msg" />
                </div>
              </Field>
              <Field id="reg-password" label="Password" error={errors.password} ok={isOk('password')} hint={lockedHint('password')} locked={locked('password')}>
                <PasswordInput id="reg-password" autoComplete="new-password" value={form.password} onChange={set('password')} onBlur={blur('password')} invalid={Boolean(errors.password)} describedBy="reg-password-msg" disabled={locked('password')} />
              </Field>
              <StrengthMeter strength={passwordStrength(form.password)} />
              <ul className="pw-checks" aria-label="Password requirements">
                {pwChecks.map(([ok, label]) => <li key={label} className={form.password && ok ? 'ok' : ''}>{form.password && ok ? '✓' : '•'} {label}</li>)}
              </ul>
              <Field id="reg-confirmPassword" label="Confirm password" error={errors.confirmPassword} ok={isOk('confirmPassword')} hint={lockedHint('confirmPassword')} locked={locked('confirmPassword')}>
                <PasswordInput id="reg-confirmPassword" autoComplete="new-password" value={form.confirmPassword} onChange={set('confirmPassword')} onBlur={blur('confirmPassword')} invalid={Boolean(errors.confirmPassword)} describedBy="reg-confirmPassword-msg" disabled={locked('confirmPassword')} />
              </Field>
              <ErrorBox error={serverError} />
              {!valid && <p className="xs muted" id="reg-remaining">Still to complete: {Object.keys(live).map((k) => FIELD_LABELS[k] || k).join(', ')}</p>}
              <button className="btn btn-primary btn-lg" type="submit" disabled={busy || !valid} aria-describedby={valid ? undefined : 'reg-remaining'}>{busy ? 'Submitting…' : type === 'student' ? 'Create student account' : 'Submit registration for approval'}</button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
