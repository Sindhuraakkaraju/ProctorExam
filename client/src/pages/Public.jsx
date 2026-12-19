// Public pages: landing / welcome, forgot password, reset password.
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { homeFor, useAuth } from '../auth.jsx';
import { api } from '../api.js';
import { ErrorBox, Field, Icon, PasswordInput, StrengthMeter } from '../components/ui.jsx';
import ThemeToggle from '../components/ThemeToggle.jsx';
import { passwordChecklist, passwordStrength, validateConfirmPassword, validateEmail, validatePassword } from '../../../shared/validation.mjs';

function PublicNav() {
  return (
    <nav className="public-nav" aria-label="Site">
      <Link to="/" className="brand"><div className="brand-mark">{Icon.logo}</div><div><div className="brand-name">ProctorExam</div><div className="brand-sub">AI-powered examination platform</div></div></Link>
      <div className="links">
        <ThemeToggle />
        <Link className="btn btn-ghost" to="/register">Create account</Link>
        <Link className="btn btn-primary" to="/login">Sign in</Link>
      </div>
    </nav>
  );
}

const FEATURES = [
  [Icon.exams, 'Timed MCQ & coding exams', 'Question palette, review marks, automatic saving with offline recovery, and real code execution against hidden tests.'],
  [Icon.shield, 'Automated proctoring', 'Tab switching, face presence, eye gaze and on-device phone detection, with a three-strike automatic submission rule.'],
  [Icon.user, 'Authorized faculty recognition', 'Approved, consenting faculty entering a student\'s camera are recognised and logged — not counted as a violation.'],
  [Icon.chartLine, 'Real analytics', 'Interactive charts for faculty, management and students — computed only from submitted exams and recorded events.'],
  [Icon.mail, 'PDF result reports', 'Each student receives an individual PDF report by email after submission, with delivery tracking and resend.'],
  [Icon.checkCircle, 'Management control', 'Faculty registrations are approved by management. Every administrative action is recorded in an audit log.'],
];

export function Landing() {
  const { user } = useAuth();
  if (user) return <Navigate to={homeFor(user)} replace />;
  return (
    <div>
      <PublicNav />
      <section className="landing-hero">
        <div>
          <span className="eyebrow">{Icon.sparkle} Online examinations · proctoring · analytics</span>
          <h1>Fair online exams, <span className="grad-text">monitored intelligently</span>, measured honestly.</h1>
          <p className="lead">ProctorExam runs timed examinations in the browser, records proctoring signals for faculty review, and turns real results into clear analytics and PDF reports.</p>
          <div className="portal-cards">
            <Link className="portal-card" to="/login?portal=student"><div className="fi">{Icon.cap}</div><b>Student</b><span>Take exams, see results and reports</span></Link>
            <Link className="portal-card" to="/login?portal=faculty"><div className="fi">{Icon.briefcase}</div><b>Faculty</b><span>Create exams, monitor, analyse</span></Link>
            <Link className="portal-card" to="/login?portal=management"><div className="fi">{Icon.building}</div><b>Management</b><span>Approvals and institution overview</span></Link>
          </div>
        </div>
        <div className="hero-visual" aria-hidden="true">
          <div className="mock-top"><i /><i /><i /></div>
          <div className="mock-cam"><div className="face" /><div className="chip"><span>● Live proctoring</span><span>No phone detected in the visible frame</span></div></div>
          <div className="mock-stats">
            <div><b>Autosave</b><span>every answer</span></div>
            <div><b>3 strikes</b><span>auto-submit rule</span></div>
            <div><b>PDF</b><span>emailed report</span></div>
          </div>
        </div>
      </section>
      <section className="feature-grid" aria-label="Features">
        {FEATURES.map(([icon, title, text]) => (
          <div className="card feature hover" key={title}><div className="fi">{icon}</div><h3>{title}</h3><p>{text}</p></div>
        ))}
      </section>
      <p className="public-foot">Proctoring events are review signals for faculty, never automatic proof of misconduct. Camera checks see only the visible camera frame.</p>
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  const err = validateEmail(email);
  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (err) return;
    setBusy(true); setError(null);
    try { setDone((await api('/auth/forgot', { method: 'POST', body: { email: email.trim() } })).message); } catch (ex) { setError(ex.message); } finally { setBusy(false); }
  };
  return (
    <div><PublicNav />
      <div className="auth-shell" style={{ minHeight: 'auto', paddingTop: 20 }}>
        <div className="card auth-card">
          <div className="stat-icon" style={{ marginBottom: 14 }}>{Icon.key}</div>
          <h2>Forgot your password?</h2>
          <p className="muted small mt-s mb">Enter the email address registered on your account. If it matches an account, we send a reset link that works once, for 30 minutes.</p>
          {done ? (
            <div className="stack"><div className="success-box" role="status">{done}</div><p className="xs muted">No email? Check spam, wait a few minutes, or ask your institution to check the server's email settings.</p><Link className="btn" to="/login">Back to sign in</Link></div>
          ) : (
            <form className="stack" style={{ gap: 14 }} onSubmit={submit} noValidate>
              <Field id="fp-email" label="Email address" error={touched && err ? err : null}>
                <input id="fp-email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); setTouched(true); }} aria-invalid={touched && Boolean(err)} autoFocus />
              </Field>
              <ErrorBox error={error} />
              <button className="btn btn-primary btn-lg" disabled={busy || Boolean(err)}>{busy ? 'Sending…' : 'Send reset link'}</button>
              <Link className="small center" to="/login">Back to sign in</Link>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const navigate = useNavigate();
  const [valid, setValid] = useState(null);
  const [f, setF] = useState({ password: '', confirmPassword: '' });
  const [touched, setTouched] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [serverFields, setServerFields] = useState({});
  useEffect(() => { api(`/auth/reset/check?token=${encodeURIComponent(token)}`).then((r) => setValid(r.valid)).catch(() => setValid(false)); }, [token]);
  const e1 = validatePassword(f.password);
  const e2 = validateConfirmPassword(f.password, f.confirmPassword);
  const submit = async (e) => {
    e.preventDefault();
    setTouched({ password: true, confirmPassword: true });
    if (e1 || e2) return;
    setBusy(true); setError(null); setServerFields({});
    try {
      await api('/auth/reset', { method: 'POST', body: { token, ...f } });
      navigate('/login', { replace: true, state: { resetDone: true } });
    } catch (ex) { if (ex.details?.fields) setServerFields(ex.details.fields); else setError(ex.message); } finally { setBusy(false); }
  };
  return (
    <div><PublicNav />
      <div className="auth-shell" style={{ minHeight: 'auto', paddingTop: 20 }}>
        <div className="card auth-card">
          <div className="stat-icon" style={{ marginBottom: 14 }}>{Icon.lock}</div>
          <h2>Choose a new password</h2>
          {valid === null ? <p className="muted mt">Checking the link…</p> : !valid ? (
            <div className="stack mt"><div className="error-box">This reset link is invalid, already used or expired.</div><Link className="btn btn-primary" to="/forgot-password">Request a new link</Link></div>
          ) : (
            <form className="stack mt" style={{ gap: 14 }} onSubmit={submit} noValidate>
              <Field id="rp-pw" label="New password" error={serverFields.password || (touched.password && f.password ? e1 : null)}>
                <PasswordInput id="rp-pw" autoComplete="new-password" value={f.password} onChange={(e) => { setF({ ...f, password: e.target.value }); setTouched({ ...touched, password: true }); }} invalid={Boolean(touched.password && e1)} />
              </Field>
              <StrengthMeter strength={passwordStrength(f.password)} />
              <ul className="pw-checks">{passwordChecklist(f.password).map(([ok, l]) => <li key={l} className={f.password && ok ? 'ok' : ''}>{f.password && ok ? '✓' : '•'} {l}</li>)}</ul>
              <Field id="rp-pw2" label="Confirm new password" error={serverFields.confirmPassword || (touched.confirmPassword ? e2 : null)}>
                <PasswordInput id="rp-pw2" autoComplete="new-password" value={f.confirmPassword} onChange={(e) => { setF({ ...f, confirmPassword: e.target.value }); setTouched({ ...touched, confirmPassword: true }); }} invalid={Boolean(touched.confirmPassword && e2)} />
              </Field>
              <ErrorBox error={error} />
              <button className="btn btn-primary btn-lg" disabled={busy || Boolean(e1 || e2)}>{busy ? 'Saving…' : 'Set new password'}</button>
              <p className="xs muted">After the change, every device is signed out and you sign in with the new password.</p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
