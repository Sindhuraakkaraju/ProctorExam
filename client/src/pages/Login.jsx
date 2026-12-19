import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { homeFor, useAuth } from '../auth.jsx';
import { api } from '../api.js';
import { ErrorBox, Field, Icon, PasswordInput, useToast } from '../components/ui.jsx';
import ThemeToggle from '../components/ThemeToggle.jsx';
import AcademicFields, { useAcademicStructure } from '../components/AcademicFields.jsx';
import { validateDesignation, validateLoginIdentifier, validateLoginPassword, validateName } from '../../../shared/validation.mjs';

// Demo accounts shown in the "Demo Accounts" section. They are ordinary accounts created by
// the existing demo seeding (development only) and sign in through the normal authentication
// and role permissions. The section is hidden when the server runs in production, where demo
// accounts are refused (unless the operator explicitly allows them for a demonstration).
const DEMO = [
  { portal: 'student', label: 'Student Account', username: 'demo_student', password: 'Student@123' },
  { portal: 'faculty', label: 'Faculty Account', username: 'demo_faculty', password: 'Faculty@123' },
  { portal: 'management', label: 'Management Account', username: 'management', password: 'Management@123' },
];

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers without the Clipboard API (or without permission).
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

// Pressing a demo button must not move focus out of the sign-in field first: that blur
// would show the field's message and shift the page, so the click could miss the button.
const keepFocus = (e) => e.preventDefault();

function CopyButton({ value, what }) {
  const [state, setState] = useState(null); // null | 'ok' | 'fail'
  useEffect(() => {
    if (!state) return undefined;
    const t = setTimeout(() => setState(null), 1600);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button type="button" className={`btn btn-sm demo-copy ${state === 'ok' ? 'copied' : ''}`} onMouseDown={keepFocus} onClick={async () => setState((await copyText(value)) ? 'ok' : 'fail')} aria-label={`Copy ${what}`} title={`Copy ${what}`}>
      {state === 'ok' ? 'Copied' : state === 'fail' ? 'Copy failed' : 'Copy'}
    </button>
  );
}

function DemoAccounts({ onUse }) {
  return (
    <section className="demo-accounts" aria-labelledby="demo-accounts-title">
      <div className="demo-accounts-head">
        <h3 id="demo-accounts-title">Demo Accounts</h3>
        <span className="xs muted">For demonstration only</span>
      </div>
      <div className="demo-account-list">
        {DEMO.map((d) => (
          <div className="demo-account" key={d.username}>
            <div className="demo-account-title">
              <span className="demo-account-icon" aria-hidden="true">{PORTALS[d.portal].icon}</span>
              <strong>{d.label}</strong>
            </div>
            <div className="demo-account-row">
              <span className="xs muted">Username</span>
              <span className="mono">{d.username}</span>
              <CopyButton value={d.username} what={`${d.label} username`} />
            </div>
            <div className="demo-account-row">
              <span className="xs muted">Password</span>
              <span className="mono">{d.password}</span>
              <CopyButton value={d.password} what={`${d.label} password`} />
            </div>
            <button type="button" className="btn btn-sm btn-block" onMouseDown={keepFocus} onClick={() => onUse(d)}>Use Demo Account</button>
          </div>
        ))}
      </div>
      <p className="xs muted">“Use Demo Account” fills in the sign-in form; click Sign in to continue.</p>
    </section>
  );
}

const PORTALS = {
  student: { label: 'Student', icon: Icon.cap, id: 'Registration number, email or username', intro: 'Take your examinations and see your results.', button: 'Sign in as student' },
  faculty: { label: 'Faculty', icon: Icon.briefcase, id: 'Email, username or employee ID', intro: 'Create examinations, monitor proctoring and review results.', button: 'Sign in as faculty' },
  management: { label: 'Management', icon: Icon.building, id: 'Email, username or employee ID', intro: 'Approve faculty, oversee examinations and institution analytics.', button: 'Sign in as management' },
};

const FEATURES = [
  [Icon.shield, 'Automated proctoring', 'Tab switching, face presence, eye gaze and phone detection — logged for faculty review.'],
  [Icon.chartLine, 'Real analytics', 'Charts and reports built only from submitted exams and recorded events.'],
  [Icon.mail, 'PDF reports by email', 'Each student receives an individual result report after submission.'],
  [Icon.checkCircle, 'Institution control', 'Management approves every faculty registration; every decision is audited.'],
];

const PORTAL_KEY = 'proctorexam_portal';
const savedPortal = (q) => { if (PORTALS[q]) return q; try { const v = localStorage.getItem(PORTAL_KEY); return PORTALS[v] ? v : 'student'; } catch { return 'student'; } };

function Resubmit({ identifier, password, onDone }) {
  const structure = useAcademicStructure();
  const toast = useToast();
  const [f, setF] = useState({ name: '', designation: '', departmentId: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const live = { ...(f.name && validateName(f.name) ? { name: validateName(f.name) } : {}), ...(f.designation && validateDesignation(f.designation) ? { designation: validateDesignation(f.designation) } : {}) };
  const submit = async (e) => {
    e.preventDefault();
    if (Object.keys(live).length) return setErrors(live);
    setBusy(true); setErr(null);
    try {
      const body = { identifier, password, ...(f.name ? { name: f.name } : {}), ...(f.designation ? { designation: f.designation } : {}), ...(f.departmentId ? { departmentId: f.departmentId } : {}) };
      const r = await api('/auth/resubmit', { method: 'POST', body });
      toast({ tone: 'success', title: 'Resubmitted', text: r.message });
      onDone();
    } catch (ex) { if (ex.details?.fields) setErrors(ex.details.fields); else setErr(ex.message); } finally { setBusy(false); }
  };
  return (
    <form className="stack mt" style={{ gap: 12 }} onSubmit={submit} noValidate>
      <h3>Correct and resubmit your registration</h3>
      <p className="xs muted">Change only what management asked you to correct; empty fields keep their current value.</p>
      <Field id="rs-name" label="Full name (optional)" error={errors.name || live.name}><input id="rs-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field id="rs-des" label="Designation (optional)" error={errors.designation || live.designation}><input id="rs-des" className="input" value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })} /></Field>
      {structure.data && <AcademicFields structure={structure.data} idPrefix="rs" fields={['departmentId']} labels={{ departmentId: 'Department (optional)' }} value={f} onChange={(n) => setF({ ...f, ...n })} />}
      <ErrorBox error={err} />
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Submitting…' : 'Resubmit for approval'}</button>
    </form>
  );
}

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const [portal, setPortalState] = useState(() => savedPortal(params.get('portal')));
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [errorCode, setErrorCode] = useState(null);
  const [rejected, setRejected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [showDemo, setShowDemo] = useState(true);
  const [canRegister, setCanRegister] = useState(false);
  const [serverDown, setServerDown] = useState(false);
  const expired = location.state?.expired;

  useEffect(() => {
    api('/health')
      .then((h) => { setServerDown(false); setShowDemo(h.environment !== 'production' || Boolean(h.demoAccounts)); setCanRegister(h.registration !== false); })
      .catch((err) => { setServerDown(!err.status || err.status >= 500); });
  }, []);

  if (user) return <Navigate to={homeFor(user)} replace />;

  const setPortal = (p) => {
    setPortalState(p);
    setError(null); setErrorCode(null); setRejected(null);
    setTouched({});
    setSubmitted(false);
    try { localStorage.setItem(PORTAL_KEY, p); } catch { /* optional */ }
  };

  const P = PORTALS[portal];
  // Sequential validation: the password field is enabled only while the email / username
  // passes validation; the Sign in button only when both pass. Errors are computed live,
  // so they disappear as soon as the field is corrected.
  const idError = validateLoginIdentifier(identifier, portal);
  const pwError = validateLoginPassword(password);
  const idValid = !idError;
  const passwordEnabled = idValid;
  const showId = (touched.identifier || submitted) && idError;
  const showPw = passwordEnabled && (touched.password || submitted) && pwError;
  const mark = (k) => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));

  // "Use Demo Account": fills the form (and selects the matching sign-in type) but never
  // signs in — the user still clicks Sign in, so the normal validation and authentication run.
  const useDemo = (d) => {
    setPortal(d.portal);
    setIdentifier(d.username);
    setPassword(d.password);
    setTouched({ identifier: true, password: true });
    setError(null); setErrorCode(null); setRejected(null);
    setTimeout(() => document.getElementById('signin-submit')?.focus(), 0);
  };

  const submit = async (e) => {
    e.preventDefault();
    setSubmitted(true);
    if (idError || pwError) { setTimeout(() => document.getElementById(idError ? 'username' : 'password')?.focus(), 0); return; }
    setBusy(true); setError(null); setErrorCode(null); setRejected(null);
    try {
      const u = await login(identifier.trim(), password, portal);
      const from = location.state?.from;
      const prefix = u.role === 'student' ? '/student' : u.role === 'management' ? '/management' : '/admin';
      navigate(from && (from.startsWith(prefix) || from.startsWith('/profile') || from.startsWith('/settings')) ? from : homeFor(u), { replace: true });
    } catch (err) {
      setError(err.message || 'Sign-in failed');
      setErrorCode(err.details?.code || null);
      if (err.details?.code === 'ACCOUNT_REJECTED') setRejected({ resubmit: err.details.resubmit, note: err.details.note });
      if (err.details?.code === 'WRONG_PORTAL' && PORTALS[err.details.portal]) setError(`${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <aside className="login-aside" aria-label="About ProctorExam">
        <Link to="/" className="brand"><div className="brand-mark">{Icon.logo}</div><div><div className="brand-name">ProctorExam</div><div className="brand-sub">AI-powered examination platform</div></div></Link>
        <div>
          <h1>Secure online examinations, <span style={{ color: '#a5b4fc' }}>automated proctoring</span> and real analytics.</h1>
          <p className="lead">One platform for students, faculty and institution management.</p>
          <ul className="feature-list">
            {FEATURES.map(([icon, title, text]) => (
              <li key={title}><span className="fi">{icon}</span><div><strong>{title}</strong><span>{text}</span></div></li>
            ))}
          </ul>
        </div>
        <p className="xs" style={{ color: '#7d8bb0' }}>Proctoring events are review signals for faculty, never automatic proof of misconduct.</p>
      </aside>
      <main className="login-main">
        <div className="theme-float"><ThemeToggle /></div>
        <div className="login-card">
          <h2>Welcome back</h2>
          <p className="muted small mt-s">Choose how you sign in.</p>
          <div className="portal-tabs" role="tablist" aria-label="Sign in as">
            {Object.entries(PORTALS).map(([k, p]) => (
              <button key={k} type="button" role="tab" aria-selected={portal === k} className={portal === k ? 'on' : ''} onClick={() => setPortal(k)}>{p.icon}{p.label}</button>
            ))}
          </div>
          <p className="muted small mb">{P.intro}</p>
          {expired && <div className="warn-box mb">Your session ended. Please sign in again.</div>}
          {location.state?.resetDone && <div className="success-box mb">Your password was changed. Sign in with the new password.</div>}
          {serverDown && <div className="error-box mb" role="alert">The ProctorExam server is not reachable. Start it (from the project folder: <span className="mono">npm run dev</span>) and reload this page.</div>}
          <form onSubmit={submit} className="stack" style={{ gap: 14 }} noValidate>
            <Field id="username" label={P.id} error={showId ? idError : null} ok={touched.identifier && idValid}>
              <input id="username" name="identifier" className="input" autoComplete="username" autoCapitalize="none" spellCheck={false} value={identifier} onChange={(e) => { setIdentifier(e.target.value); mark('identifier'); setError(null); }} onBlur={() => mark('identifier')} autoFocus aria-invalid={Boolean(showId)} aria-describedby="username-err" />
            </Field>
            <Field id="password" label={<span className="row between" style={{ width: '100%' }}><span>Password</span><Link to="/forgot-password" className="xs" style={{ fontWeight: 500 }}>Forgot password?</Link></span>} error={showPw ? pwError : null} ok={passwordEnabled && touched.password && !pwError} hint={passwordEnabled ? undefined : 'Enter a valid email or username first'} className={passwordEnabled ? '' : 'field-locked'}>
              <PasswordInput id="password" value={password} onChange={(e) => { setPassword(e.target.value); mark('password'); setError(null); }} onBlur={() => mark('password')} invalid={showPw} describedBy="password-err" disabled={!passwordEnabled} />
            </Field>
            {error && (
              <div className={errorCode === 'ACCOUNT_PENDING' ? 'warn-box' : 'error-box'} role="alert">
                {error}
                {rejected?.note && <div className="xs mt-s"><strong>Reason given:</strong> {rejected.note}</div>}
                {errorCode === 'WRONG_PORTAL' && <div className="mt-s"><button type="button" className="btn btn-sm" onClick={() => { const p = Object.keys(PORTALS).find((k) => error.includes(PORTALS[k].label)); if (p) setPortal(p); }}>Switch sign-in type</button></div>}
              </div>
            )}
            <button id="signin-submit" className="btn btn-primary btn-lg" type="submit" disabled={busy || Boolean(idError || pwError)}>{busy ? 'Signing in…' : P.button}</button>
          </form>
          {rejected?.resubmit && <Resubmit identifier={identifier.trim()} password={password} onDone={() => { setRejected(null); setError('Your registration was resubmitted. You can sign in once management approves it.'); setErrorCode('ACCOUNT_PENDING'); }} />}
          {canRegister && portal !== 'management' && (
            <div className="row between mt" style={{ borderTop: '1px solid var(--border)', paddingTop: 14 }}>
              <span className="small muted">{portal === 'student' ? 'New student?' : 'New faculty member?'}</span>
              <Link className="btn" to={portal === 'student' ? '/register?type=student' : '/register?type=teacher'}>{portal === 'student' ? 'Create student account' : 'Register as faculty'}</Link>
            </div>
          )}
          {portal === 'faculty' && <p className="xs muted mt-s">Faculty accounts can sign in after management approves the registration.</p>}
          {portal === 'management' && <p className="xs muted mt">Management accounts are created by the institution's system administrator (<span className="mono">npm run create-management</span>); they cannot be registered here.</p>}
          {showDemo && <DemoAccounts onUse={useDemo} />}
        </div>
      </main>
    </div>
  );
}
