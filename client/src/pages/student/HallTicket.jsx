// Digital hall ticket with live face verification (shown after "Start exam", before the exam).
//
//  1. Live webcam preview (the same camera stream the exam uses) + consent.
//  2. "Capture & verify": a fresh picture is captured from the webcam; the face models on this
//     device turn 3 live frames into face descriptors (numbers) and the SERVER compares them
//     with the descriptor it computed from the student's SAVED profile photo.
//  3. Result: verified → the hall ticket (always with the SAVED profile photo, never the live
//     capture) and a "Start Examination" button; otherwise a clear message and "Capture again".
//  4. "Start Examination" starts the exam — and its timer — using the ticket (once).
// The live capture stays in this page's memory only (shown as a preview of what was captured);
// it is never uploaded or stored and is discarded when the ticket is shown or the page is left.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { Badge, Card, ErrorBox, Loading } from '../../components/ui.jsx';

const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

function LiveVideo({ stream, videoRef }) {
  useEffect(() => {
    const v = videoRef.current;
    if (v && stream && v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
    return () => { if (v) v.srcObject = null; };
  }, [stream, videoRef]);
  return <video ref={videoRef} className="ht-video" muted playsInline autoPlay aria-label="Live camera preview" data-testid="ht-live-video" />;
}

// The saved profile photo, fetched with the session token.
function SavedPhoto({ url, version }) {
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let obj = null; let cancelled = false;
    const token = localStorage.getItem('proctorexam_token');
    fetch(`${url}?v=${encodeURIComponent(version || '')}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => { if (!cancelled) { obj = URL.createObjectURL(b); setSrc(obj); } })
      .catch(() => !cancelled && setFailed(true));
    return () => { cancelled = true; if (obj) URL.revokeObjectURL(obj); };
  }, [url, version]);
  if (failed) return <div className="ht-photo ht-photo-missing">Photo unavailable</div>;
  return src ? <img className="ht-photo" src={src} alt="Saved profile photograph" data-testid="ht-ticket-photo" /> : <div className="ht-photo ht-photo-missing">Loading…</div>;
}

export function HallTicketView({ ticket, onStart, starting, startError, onPrint }) {
  const e = ticket.exam || {};
  const row = (label, value, testid) => <div className="ht-row"><span>{label}</span><i aria-hidden="true">:</i><b data-testid={testid}>{value || '—'}</b></div>;
  return (
    <div className="ht-ticket" data-testid="hall-ticket">
      <div className="ht-head">
        <div className="ht-logo" aria-hidden="true">GIST</div>
        <div>
          <div className="ht-college" data-testid="ht-college">{ticket.college}</div>
          <div className="ht-title">{ticket.title}</div>
        </div>
        <div className="ht-number"><span>Hall Ticket No.</span><b data-testid="ht-number">{ticket.ticketNumber}</b></div>
      </div>
      <div className="ht-body">
        <div className="ht-section">
          <h3>Student details</h3>
          {row('Student name', ticket.student.name, 'ht-student-name')}
          {row('Registration number', ticket.student.registrationNumber, 'ht-regno')}
          {row('Department', ticket.student.department, 'ht-department')}
          <h3 className="mt">Examination details</h3>
          {row('Examination', e.title, 'ht-exam')}
          {row('Subject', e.subject, 'ht-subject')}
          {row('Examination date', e.scheduledAt ? fmtDate(e.scheduledAt) : `${fmtDate(ticket.issuedAt)} (open now)`, 'ht-date')}
          {row('Examination time', e.scheduledAt ? fmtTime(e.scheduledAt) : 'No fixed start time — starts when you press Start Examination', 'ht-time')}
          {row('Duration', e.duration ? `${e.duration} minutes` : '', 'ht-duration')}
          {row('Maximum marks', e.totalMarks, 'ht-marks')}
        </div>
        <div className="ht-photo-col">
          <SavedPhoto url={ticket.photo.url} version={ticket.photo.version} />
          <span className="xs muted">Saved profile photograph</span>
          <Badge tone="green">Identity verified</Badge>
          <span className="xs muted">{fmtTime(ticket.issuedAt)} · valid until {fmtTime(ticket.expiresAt)}</span>
        </div>
      </div>
      <p className="xs muted ht-foot">Verified by comparing a live webcam capture with the saved profile photograph. This ticket is valid for this examination attempt only and cannot be transferred.</p>
      <div className="mt no-print"><ErrorBox error={startError} /></div>
      <div className="row mt no-print" style={{ justifyContent: 'flex-end' }}>
        {onPrint && <button type="button" className="btn" onClick={onPrint}>Print hall ticket</button>}
        {onStart && <button type="button" className="btn btn-primary btn-lg" onClick={onStart} disabled={starting || ticket.status !== 'issued'} data-testid="ht-start-exam">{starting ? 'Starting…' : 'Start Examination'}</button>}
      </div>
    </div>
  );
}

export default function HallTicketStep({ exam, proctor, vision, settings, onBack, onStart, starting, startError }) {
  const [prep, setPrep] = useState(null);
  const [prepError, setPrepError] = useState(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null); // { decision, message }
  const [snapshot, setSnapshot] = useState(null); // live capture (memory only)
  const [ticket, setTicket] = useState(null);
  const [tries, setTries] = useState(0);
  const videoRef = useRef(null);
  useEffect(() => {
    api(`/hall-tickets/prepare?examId=${exam._id}`).then(setPrep).catch(setPrepError);
  }, [exam._id]);
  useEffect(() => () => setSnapshot(null), []); // discard the live capture when leaving

  // Camera state: the proctoring hook's status, plus a once-a-second check that the video track
  // is still live (a stopped track does not always fire an event).
  const liveTrack = () => Boolean(proctor.stream?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled));
  const [trackLive, setTrackLive] = useState(liveTrack);
  useEffect(() => {
    setTrackLive(liveTrack());
    const id = setInterval(() => setTrackLive(liveTrack()), 1000);
    return () => clearInterval(id);
  }, [proctor.stream]); // eslint-disable-line react-hooks/exhaustive-deps
  const cameraOk = proctor.camera === 'active' && Boolean(proctor.stream) && trackLive;
  const capture = async () => {
    setBusy(true); setError(null); setResult(null); setSnapshot(null);
    try {
      if (!cameraOk) throw new Error('The camera is not available. Allow camera access and try again.');
      const v = videoRef.current;
      if (v?.videoWidth) { // the picture that is being verified (kept on this page only)
        const c = document.createElement('canvas');
        c.width = 320; c.height = Math.round(320 * (v.videoHeight / v.videoWidth));
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        setSnapshot(c.toDataURL('image/jpeg', 0.8));
      }
      const faces = [];
      let many = false; let none = 0;
      for (let i = 0; i < 12 && faces.length < 3; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        const r = await vision.probe(proctor.stream, settings, { recognize: true });
        if (r?.faces > 1) many = true;
        if (r?.faces === 0) none += 1;
        if (r?.sample) faces.push(r.sample);
        await new Promise((res) => setTimeout(res, 400)); // eslint-disable-line no-await-in-loop
      }
      if (many) throw new Error('More than one face is visible. Only you may be in front of the camera. Capture again.');
      if (faces.length < 3) throw new Error(none ? 'No clear face was found in the camera picture. Sit centred in front of the camera, in good light, with your face uncovered, and capture again.' : 'Your face could not be measured. Improve the lighting, face the camera and capture again.');
      const r = await api('/hall-tickets/verify', { method: 'POST', body: { examId: exam._id, consent: true, consentVersion: prep.consentVersion, faces } });
      setTries((n) => n + 1);
      setResult({ decision: r.decision, message: r.message });
      if (r.decision === 'verified' && r.ticket) { setTicket(r.ticket); setSnapshot(null); }
    } catch (err) {
      setError(err);
      if (err.details?.code === 'PROFILE_PHOTO_UNUSABLE') setPrep((p) => ({ ...p, photoProblem: err.message }));
    } finally { setBusy(false); }
  };

  if (prepError) {
    return (
      <div className="content" style={{ margin: '0 auto', maxWidth: 820 }}>
        <button type="button" className="crumb btn-link" onClick={onBack}>← Back to instructions</button>
        <ErrorBox error={prepError} />
      </div>
    );
  }
  if (!prep) return <Loading text="Preparing identity verification…" />;
  if (ticket) {
    return (
      <div className="content" style={{ margin: '0 auto', maxWidth: 900 }}>
        <div className="success-box mb no-print" role="status" data-testid="ht-result" data-decision="verified">{result?.message}</div>
        <HallTicketView ticket={ticket} onStart={() => onStart(ticket._id)} starting={starting} startError={startError} onPrint={() => window.print()} />
      </div>
    );
  }
  const tone = result?.decision === 'mismatch' ? 'error-box' : 'warn-box';
  const photoMissing = prep.photoProblem || !prep.hasProfilePhoto;
  return (
    <div className="content" style={{ margin: '0 auto', maxWidth: 980 }}>
      <div className="page-head">
        <div>
          <button type="button" className="crumb btn-link" onClick={onBack}>← Back to instructions</button>
          <h1>Identity verification</h1>
          <p className="muted small">{exam.title} · Before the exam starts, a live photo from your webcam is compared with your saved profile photograph. Your hall ticket is shown after a successful match.</p>
        </div>
      </div>
      {photoMissing && (
        <div className="error-box mb" role="alert" data-testid="ht-photo-problem">
          {prep.photoProblem || 'You have no saved profile photograph.'} <Link to="/profile">Open My profile</Link>
        </div>
      )}
      <div className="grid grid-2">
        <Card title="Live camera">
          {cameraOk ? <LiveVideo stream={proctor.stream} videoRef={videoRef} /> : (
            <div className="warn-box" role="alert" data-testid="ht-camera-problem">
              {proctor.error || 'The camera is off or access was denied.'} Allow camera access in your browser (the camera icon in the address bar), close other apps that use the camera, then press <strong>Allow camera</strong>.
              <div className="mt-s"><button type="button" className="btn" onClick={proctor.request} disabled={proctor.requesting}>{proctor.requesting ? 'Waiting for permission…' : 'Allow camera'}</button></div>
            </div>
          )}
          <ul className="instructions-list small mt">
            <li>Sit alone, centred, facing the camera, in good even light.</li>
            <li>Remove caps, masks and sunglasses; keep your whole face visible.</li>
          </ul>
        </Card>
        <Card title="Verify your identity">
          {snapshot && (
            <div className="ht-compare">
              <figure><img src={snapshot} alt="Live capture" data-testid="ht-snapshot" /><figcaption className="xs muted">Live capture (not stored)</figcaption></figure>
            </div>
          )}
          <label className="checkbox">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="ht-consent" />
            <span className="small">{prep.consentText}</span>
          </label>
          {result && result.decision !== 'verified' && <div className={`${tone} mt`} role="alert" data-testid="ht-result" data-decision={result.decision}>{result.message}</div>}
          <div className="mt"><ErrorBox error={error} /></div>
          <button type="button" className="btn btn-primary btn-block mt" onClick={capture} disabled={busy || !consent || !cameraOk || photoMissing || vision.status === 'unavailable'} data-testid="ht-capture">
            {busy ? 'Capturing and verifying…' : tries || error ? 'Capture again' : 'Capture photo & verify'}
          </button>
          {vision.status === 'unavailable' && <p className="xs muted mt-s" role="alert">{vision.error || 'The face models could not be loaded on this device.'}</p>}
          <p className="xs muted mt-s">The exam does not start and its timer does not run until you press <strong>Start Examination</strong> on your hall ticket.</p>
        </Card>
      </div>
    </div>
  );
}
