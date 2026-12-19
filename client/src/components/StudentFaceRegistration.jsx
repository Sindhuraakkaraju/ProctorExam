// Student face registration (profile page): purpose, explicit consent, LIVE webcam capture
// with real-time quality checks, registration status, and a deletion request. There is no
// photo upload: descriptors are computed in this browser from live camera frames only, and
// only the descriptors, model scores and one small face thumbnail are sent (encrypted on the
// server; descriptors are never sent back).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Badge, Card, ErrorBox, Icon, Loading, useToast } from './ui.jsx';
import { cameraErrorMessage } from './PhotoPicker.jsx';
import { analyzeLiveFrame, loadRecognizer } from '../proctoring/faceEnroll.js';
import { fmtDate } from '../format.js';

const FRAMES = 3;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export default function StudentFaceRegistration() {
  const toast = useToast();
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [consent, setConsent] = useState(false);
  const [mode, setMode] = useState('idle'); // idle | starting | live | capturing | review | saving
  const [camError, setCamError] = useState(null);
  const [model, setModel] = useState('idle'); // idle | loading | ready | failed
  const [checks, setChecks] = useState(null);
  const [captured, setCaptured] = useState(null); // { samples, thumbnail }
  const [error, setError] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const analyzing = useRef(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const load = useCallback(() => api('/student-faces/me').then(setInfo).catch(setLoadError), []);
  useEffect(() => { load(); }, [load]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);
  useEffect(() => stopCamera, [stopCamera]);

  // attach the stream once the <video> exists
  useEffect(() => {
    if (!['live', 'capturing'].includes(mode) || !videoRef.current || !streamRef.current) return;
    if (videoRef.current.srcObject !== streamRef.current) videoRef.current.srcObject = streamRef.current;
    videoRef.current.play().catch(() => {});
  }, [mode]);

  // real-time quality checks while the preview is live
  useEffect(() => {
    if (mode !== 'live' || model !== 'ready') return undefined;
    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      if (!analyzing.current && modeRef.current === 'live') {
        analyzing.current = true;
        try { const r = await analyzeLiveFrame(videoRef.current); if (!cancelled) setChecks(r); } catch { /* next tick */ } finally { analyzing.current = false; }
      }
      if (!cancelled) setTimeout(tick, 800);
    };
    tick();
    return () => { cancelled = true; };
  }, [mode, model]);

  const startCamera = async () => {
    setCamError(null); setError(null); setChecks(null); setCaptured(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) { setCamError('The camera only works on a secure page (https:// or http://localhost) in a current browser.'); return; }
    setMode('starting');
    if (model !== 'ready') {
      setModel('loading');
      loadRecognizer().then(() => setModel('ready'), (err) => { setModel('failed'); setCamError(`The face models could not be loaded on this device (${err.message}). Use a current Chrome or Edge with hardware acceleration and try again.`); });
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
      streamRef.current = s;
      const track = s.getVideoTracks()[0];
      if (track) track.onended = () => { stopCamera(); setMode('idle'); setCamError('The camera was disconnected. Reconnect it and start again.'); };
      setMode('live');
    } catch (err) {
      stopCamera(); setMode('idle'); setCamError(cameraErrorMessage(err));
    }
  };
  const cancel = () => { stopCamera(); setMode('idle'); setChecks(null); setCaptured(null); };

  // Capture FRAMES live frames about 0.6 s apart; every frame must pass every check.
  const capture = async () => {
    setError(null);
    setMode('capturing');
    while (analyzing.current) await wait(50); // eslint-disable-line no-await-in-loop
    analyzing.current = true;
    const samples = [];
    let thumbnail = null;
    try {
      for (let i = 0; i < FRAMES; i += 1) {
        if (i) await wait(600); // eslint-disable-line no-await-in-loop
        if (!streamRef.current) throw new Error('The camera stopped during capture.');
        const r = await analyzeLiveFrame(videoRef.current); // eslint-disable-line no-await-in-loop
        setChecks(r);
        if (!r.ok) throw new Error(`Frame ${i + 1} of ${FRAMES} did not pass — ${r.reason}`);
        samples.push(r.sample);
        if (!thumbnail) thumbnail = r.thumbnail;
      }
      setCaptured({ samples, thumbnail });
      stopCamera();
      setMode('review');
    } catch (err) {
      setError(err.message);
      setMode(streamRef.current ? 'live' : 'idle');
    } finally { analyzing.current = false; }
  };

  const save = async () => {
    setMode('saving'); setError(null);
    try {
      const r = await api('/student-faces/me', { method: 'POST', body: { consent: true, consentVersion: info.consentVersion, source: 'webcam', samples: captured.samples, thumbnail: captured.thumbnail } });
      toast({ tone: 'success', title: 'Face registered', text: r.message });
      setCaptured(null); setMode('idle'); setConsent(false);
      load();
    } catch (err) { setError(err.message); setMode('review'); }
  };

  const requestDeletion = async () => {
    setBusy(true); setError(null);
    try { const r = await api('/student-faces/me/deletion-request', { method: 'POST', body: { reason } }); toast({ tone: 'success', title: 'Deletion requested', text: r.message }); setReason(''); load(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const cancelDeletion = async () => {
    setBusy(true); setError(null);
    try { await api('/student-faces/me/deletion-request', { method: 'DELETE' }); load(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  if (loadError) return <Card title="Face registration"><ErrorBox error={loadError.message} /></Card>;
  if (!info) return <Card title="Face registration"><Loading /></Card>;
  const e = info.enrollment;
  const status = !e ? ['gray', 'Not registered'] : e.status === 'deletion_requested' ? ['amber', 'Deletion requested'] : ['green', 'Registered'];
  const ready = checks?.ok && model === 'ready';

  return (
    <Card title="Face registration" actions={<Badge tone={status[0]}><span data-testid="face-status">{status[1]}</span></Badge>}>
      <p className="small">{info.purpose}</p>
      {e ? (
        <div className="stack mt" style={{ gap: 12 }}>
          <div className="row" style={{ gap: 14, alignItems: 'center' }}>
            {e.thumbnail && <img src={e.thumbnail} alt="Your registered face" width="72" height="72" style={{ borderRadius: 12 }} />}
            <div className="small">
              <div>Registration number: <strong>{e.registrationNumber}</strong></div>
              <div className="muted xs">Registered {fmtDate(e.createdAt)} · {e.sampleCount} live frames · consent version {e.consentVersion}</div>
            </div>
          </div>
          {e.status === 'deletion_requested' ? (
            <div className="info-box xs">You asked for this registration to be deleted on {fmtDate(e.deletionRequestedAt)}. Your institution will process it; identity checks continue until then.
              <div className="mt-s"><button className="btn btn-sm" onClick={cancelDeletion} disabled={busy}>Cancel deletion request</button></div>
            </div>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              <p className="xs muted">To register again (for example after a change in appearance), first request deletion of this registration. Your institution approves the deletion; you can then register again.</p>
              <label htmlFor="face-del-reason" className="xs">Reason (optional)</label>
              <input id="face-del-reason" className="input" maxLength={500} value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="e.g. withdraw consent, appearance changed" />
              <button className="btn btn-sm" onClick={requestDeletion} disabled={busy}>Request deletion of my face data</button>
            </div>
          )}
        </div>
      ) : (
        <div className="stack mt" style={{ gap: 12 }}>
          <ul className="instructions-list xs">
            <li>Only a <strong>live webcam</strong> is accepted — photo uploads are not possible.</li>
            <li>Sit alone, facing the camera, with light in front of you. Remove sunglasses, masks or anything covering your face.</li>
            <li>The registration is linked to your account and registration number <strong>{info.registrationNumber || '(missing)'}</strong>. One registration per student.</li>
          </ul>
          <label className="checkbox">
            <input type="checkbox" checked={consent} onChange={(ev) => setConsent(ev.target.checked)} disabled={mode !== 'idle'} data-testid="face-consent" />
            <span className="small">{info.consentText}</span>
          </label>
          {mode === 'idle' && <button className="btn btn-primary" onClick={startCamera} disabled={!consent || !info.registrationNumber}>{Icon.camera} Start camera</button>}
          {['starting', 'live', 'capturing'].includes(mode) && (
            <div className="stack" style={{ gap: 10 }}>
              <video ref={videoRef} autoPlay muted playsInline className="photo-cam" style={{ maxWidth: 360, aspectRatio: '4 / 3' }} aria-label="Live camera preview" />
              {model === 'loading' && <p className="xs muted" role="status">Loading the face models (first time can take up to a minute)…</p>}
              {checks?.checks?.length > 0 && (
                <ul className="pw-checks" aria-live="polite" data-testid="face-checks">
                  {checks.checks.map((c) => <li key={c.key} className={c.ok ? 'ok' : ''}>{c.ok ? '✓' : '•'} {c.label}: {c.text}</li>)}
                </ul>
              )}
              {checks && !checks.ok && checks.checks?.length === 0 && <p className="xs muted">{checks.reason}</p>}
              <div className="row">
                <button className="btn btn-primary btn-sm" onClick={capture} disabled={!ready || mode !== 'live'}>{mode === 'capturing' ? 'Capturing…' : 'Capture'}</button>
                <button className="btn btn-sm" onClick={cancel} disabled={mode === 'capturing'}>Cancel</button>
              </div>
              {!ready && mode === 'live' && model === 'ready' && <p className="xs muted">Capture becomes available when every check passes.</p>}
            </div>
          )}
          {['review', 'saving'].includes(mode) && captured && (
            <div className="stack" style={{ gap: 10 }}>
              <div className="row" style={{ gap: 12, alignItems: 'center' }}>
                <img src={captured.thumbnail} alt="Captured face" width="96" height="96" style={{ borderRadius: 12 }} />
                <span className="small">{captured.samples.length} live frames passed every check.</span>
              </div>
              <div className="row">
                <button className="btn btn-primary btn-sm" onClick={save} disabled={mode === 'saving'}>{mode === 'saving' ? 'Saving…' : 'Register this face'}</button>
                <button className="btn btn-sm" onClick={startCamera} disabled={mode === 'saving'}>Retake</button>
                <button className="btn btn-sm btn-ghost" onClick={cancel} disabled={mode === 'saving'}>Cancel</button>
              </div>
            </div>
          )}
          {camError && <div className="err" role="alert">{camError}</div>}
        </div>
      )}
      <div className="mt-s"><ErrorBox error={error} /></div>
      <p className="xs muted mt-s">Limitations: face matching on a normal webcam is approximate (lighting, angle and camera quality matter). A failed or uncertain match is only recorded for faculty review — it never decides anything about you automatically.</p>
    </Card>
  );
}
