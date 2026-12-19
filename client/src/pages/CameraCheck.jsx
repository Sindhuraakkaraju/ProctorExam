// Camera check: runs the REAL proctoring pipeline (the same hooks and models as an exam) on
// the live webcam, outside any exam, so a student or faculty member can see what the
// camera checks detect — face, head direction, eye gaze after calibration, and phones —
// before relying on them. Nothing is sent to the server: no attempt exists and no
// violation is recorded. Events are listed as "an exam would record…".
import { useCallback, useEffect, useRef, useState } from 'react';
import { useProctoring } from '../proctoring/useProctoring.js';
import { useVision } from '../proctoring/useVision.js';
import { usePhoneDetection } from '../proctoring/usePhoneDetection.js';
import { DEFAULT_VISION } from '../proctoring/defaults.js';
import Calibration from '../components/Calibration.jsx';
import PhoneOverlay from '../components/PhoneOverlay.jsx';
import { Badge, Card } from '../components/ui.jsx';
import { QUALIFYING_TYPES, VIOLATION_LABELS, fmtTime } from '../format.js';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';

const STATE = {
  ok: ['green', 'Looking at the screen'],
  gaze: ['red', 'Eyes away from the screen'],
  head: ['red', 'Head turned away'],
  unknown: ['amber', 'Eyes not measurable (blink, glare, too far or dark)'],
};
const pct = (x) => `${Math.round((x || 0) * 100)} %`;
const num = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '–');

export default function CameraCheck() {
  const { user } = useAuth();
  const isFaculty = user?.role === 'admin' || user?.role === 'management';
  const [ident, setIdent] = useState(null); // faculty only: live recognition test result
  const identRef = useRef({ inflight: false, last: 0 });
  const proctor = useProctoring();
  const vision = useVision();
  const phone = usePhoneDetection();
  const [settings, setSettings] = useState({ ...DEFAULT_VISION });
  const [calibration, setCalibration] = useState(null);
  const [running, setRunning] = useState(false);
  const [events, setEvents] = useState([]);
  const videoRef = useRef(null);

  // Live preview of the same stream the detectors use.
  useEffect(() => {
    if (videoRef.current && proctor.stream) videoRef.current.srcObject = proctor.stream;
  }, [proctor.stream]);

  // Release the camera and the models when leaving the page.
  useEffect(() => () => { vision.stop(); phone.stop(); proctor.stop(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const record = useCallback((e, source) => {
    setEvents((list) => [{ at: new Date().toISOString(), source, ...e }, ...list].slice(0, 40));
  }, []);

  const startChecks = (s = settings, cal = calibration) => {
    if (!proctor.stream) return;
    vision.start(proctor.stream, s, (e) => record(e, 'face'), cal?.ok ? cal : {}, recognitionTest);
    if (s.phoneDetection) phone.start(proctor.stream, s, (e) => record(e, 'phone'));
    setRunning(true);
  };
  // Faculty: every visible face is matched against the approved enrolments on the server
  // (the same matching as in exams, without the exam's vote/logging) — to verify recognition.
  const recognitionTest = isFaculty ? {
    minFaces: 1,
    onFaces: (faces) => {
      const c = identRef.current;
      if (c.inflight || Date.now() - c.last < 1200) return;
      c.inflight = true; c.last = Date.now();
      api('/faces/identify', { method: 'POST', body: { faces: faces.map(({ descriptor, score, real, live }) => ({ descriptor, score, real, live })) } })
        .then((r) => setIdent({ ...r, at: Date.now() })).catch((err) => setIdent({ error: err.message, at: Date.now() }))
        .finally(() => { c.inflight = false; });
    },
  } : null;
  const stopChecks = () => { vision.stop(); phone.stop(); setRunning(false); };
  const setModel = (m) => {
    const s = { ...settings, phoneModel: m };
    setSettings(s);
    phone.clearFallback();
    if (running) { phone.stop(); phone.start(proctor.stream, s, (e) => record(e, 'phone')); }
  };

  const L = vision.last;
  const d = L?.detail || {};
  const faceState = !L ? null : L.faces === 0 ? ['red', 'No face visible'] : L.faces > 1 ? ['red', `${L.faces} faces visible`] : STATE[d.state] || STATE.ok;
  const camOn = proctor.camera === 'active';

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Camera check</h1>
          <p className="muted">Try the exam's camera checks on your own webcam. Nothing is recorded or sent — this page only shows what an exam would detect.</p>
        </div>
      </div>

      <div className="grid grid-2">
        <Card title="Camera">
          <div className="check-video">
            <video ref={videoRef} autoPlay muted playsInline aria-label="Your camera" />
            <PhoneOverlay last={phone.last} threshold={settings.minPhoneConfidence} fit="contain" />
            {!camOn && <span className="check-video-msg">Camera off</span>}
          </div>
          {proctor.error && <div className="error-box xs mt-s">{proctor.error}</div>}
          {!camOn
            ? <button className="btn btn-primary btn-block mt" onClick={proctor.request} disabled={proctor.requesting}>{proctor.requesting ? 'Waiting for permission…' : 'Allow camera'}</button>
            : (
              <div className="row mt" style={{ gap: 8 }}>
                {!running ? <button className="btn btn-primary" onClick={() => startChecks()}>Start live checks</button> : <button className="btn" onClick={stopChecks}>Stop checks</button>}
                <label className="xs muted" htmlFor="cc-model" style={{ marginLeft: 'auto' }}>Phone model</label>
                <select id="cc-model" className="select" style={{ width: 'auto' }} value={settings.phoneModel} onChange={(e) => setModel(e.target.value)}>
                  <option value="yolox-s">YOLOX-S (default)</option>
                  <option value="yolox-tiny">YOLOX-Tiny (faster)</option>
                </select>
              </div>
            )}
          <p className="xs muted mt-s">The preview is not mirrored, so boxes match the camera image exactly. Red box: a phone the exam would count (confidence ≥ {pct(settings.minPhoneConfidence)} in {settings.phoneHits} of {settings.phoneWindow} checks for {settings.phoneSeconds} s); amber: seen, but below the threshold.</p>
        </Card>

        <div className="stack">
          {camOn && (
            <Calibration proctor={proctor} vision={vision} settings={settings} result={calibration}
              onResult={(r) => { setCalibration(r); if (running) vision.start(proctor.stream, settings, (e) => record(e, 'face'), r?.ok ? r : {}, recognitionTest); }} />
          )}

          <Card title="Face, head and eyes">
            <div className="status-list" style={{ marginTop: 0 }}>
              <div><span>Status</span><Badge tone={vision.status === 'active' ? 'green' : vision.status === 'unavailable' ? 'red' : 'gray'}>{vision.status}</Badge></div>
              {vision.error && <div className="xs muted">{vision.error}</div>}
              {faceState && <div><span>Now</span><Badge tone={faceState[0]}>{faceState[1]}</Badge></div>}
              {L && <div><span>Face confidence</span><span className="mono">{L.faceScore ? pct(L.faceScore) : '–'}</span></div>}
              {L && <div><span>Head turn / tilt (from calibration)</span><span className="mono">{num(d.dYaw, 0)}° / {num(d.dPitch, 0)}° <span className="muted">(limit {settings.headYawDegrees}° / {settings.headPitchDegrees}°)</span></span></div>}
              {L?.useGaze && <div><span>Eye reading (x, y)</span><span className="mono">{num(d.gx)}, {num(d.gy)}</span></div>}
              {L?.useGaze && L.box && <div><span>Allowed area (x / y)</span><span className="mono">{num(L.box.xMin)}…{num(L.box.xMax)} / {num(L.box.yMin)}…{num(L.box.yMax)}</span></div>}
              {L?.eyes && <div><span>Eye width in image</span><span className="mono">{Math.round(L.eyes.width)} px {L.eyes.width < settings.minEyeWidthPx ? <Badge tone="amber">too small — sit closer</Badge> : null}</span></div>}
              {L?.eyes && <div><span>Eyes</span><span>{L.eyes.valid ? 'open' : 'closed / blink — not counted'}</span></div>}
              {L && <div><span>Check time</span><span className="mono">{L.ms} ms</span></div>}
              {running && !calibration?.ok && <div className="xs muted">Not calibrated: eye gaze is not checked until you calibrate (head direction uses defaults).</div>}
            </div>
          </Card>

          {isFaculty && running && (
            <Card title="Faculty recognition test">
              {!ident ? <p className="small muted">Waiting for a face… (the recognition model loads on first use, about 7 MB)</p> : ident.error ? <div className="error-box xs">{ident.error}</div> : (
                <div className="status-list" style={{ marginTop: 0 }}>
                  <div><span>Approved enrolments</span><span className="mono">{ident.enrolled}</span></div>
                  {ident.results.map((r, i) => (
                    <div key={i}><span>Face {i + 1}</span><span>{r.decision === 'faculty' ? <Badge tone="green">{r.name} · {r.similarity}</Badge> : r.decision === 'spoof-suspected' ? <Badge tone="amber">{r.name}? photo/screen suspected (real {Math.round((r.real || 0) * 100)}%)</Badge> : <Badge tone="gray">not recognised{r.similarity !== null ? ` · best ${r.similarity}` : ''}</Badge>}</span></div>
                  ))}
                  <div className="xs muted">Recognised = similarity ≥ {ident.threshold} and {ident.margin} above the next person, and not a photo/screen. In an exam the result must also repeat in 3 of 5 checks, with the student also in the picture.</div>
                </div>
              )}
            </Card>
          )}

          <Card title="Phone detection">
            <p className="xs muted" style={{ marginTop: 0, marginBottom: 8 }}>The camera only sees what is in its frame. A phone below the desk, behind the screen, out of view or covered by a hand cannot be detected — this check can only report what is visible.</p>
            <div className="status-list" style={{ marginTop: 0 }}>
              <div><span>Status</span><Badge tone={phone.status === 'active' ? 'green' : phone.status === 'unavailable' ? 'red' : 'gray'}>{phone.status === 'loading' ? 'loading model…' : phone.status}</Badge></div>
              {phone.info && <div><span>Model</span><span className="mono">{phone.info.model} · {phone.info.input} · {phone.info.threads} thread{phone.info.threads > 1 ? 's' : ''} · class {phone.info.phoneClass}</span></div>}
              {phone.last && <div><span>Phone</span>{phone.last.phone ? <Badge tone="red">Phone detected in the camera frame · {pct(phone.last.confidence)}</Badge> : <span className="muted small">No phone detected in the visible camera frame ({pct(phone.last.confidence)} best)</span>}</div>}
              {phone.last && <div><span>Recent checks with a phone</span><span className="mono">{phone.last.hits} of last {settings.phoneWindow}</span></div>}
              {phone.last && <div><span>Time per check</span><span className="mono">{(phone.last.ms / 1000).toFixed(2)} s</span></div>}
              {phone.last?.lighting && phone.last.lighting !== 'ok' && <div><span>Lighting</span><Badge tone="amber">{phone.last.lighting === 'dark' ? 'too dark' : 'camera covered?'}</Badge></div>}
              {phone.note && <div className="info-box xs">{phone.note}</div>}
              {phone.error && <div className="error-box xs">{phone.error}</div>}
            </div>
          </Card>
        </div>
      </div>

      <Card title="What an exam would record" className="mt">
        <p className="xs muted mb">Events appear here exactly when an exam would log them (after the required duration; repeats of one continuing event are not listed twice). <strong>Counts</strong> = a qualifying violation in an exam. Nothing is saved.</p>
        {events.length === 0 ? <p className="small muted">No events yet.</p> : (
          <table className="table">
            <thead><tr><th>Time</th><th>Event</th><th>Details</th><th /></tr></thead>
            <tbody>
              {events.map((e, i) => (
                <tr key={i}>
                  <td className="mono xs">{fmtTime(e.at)}</td>
                  <td>{VIOLATION_LABELS[e.type] || e.type}</td>
                  <td className="xs muted">{[e.label, e.durationSec !== undefined && `${e.durationSec} s`, e.confidence !== undefined && `confidence ${pct(e.confidence)}`, e.model].filter(Boolean).join(' · ')}</td>
                  <td>{QUALIFYING_TYPES.has(e.type) ? <Badge tone="red">counts</Badge> : <Badge tone="gray">info</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
