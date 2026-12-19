// Profile photo: upload a file or take a picture with the webcam. The image is cropped to a
// square and resized to 320×320 JPEG in the browser (well under the server's 300 KB limit);
// the server validates the size and file signature again.
//
// Webcam flow: Use webcam → live preview → Capture → captured preview → Use this photo / Retake.
// The stream is attached to the <video> element in an effect AFTER React has rendered it
// (attaching it before the element exists left the preview black and Capture did nothing),
// and every stream is stopped on Cancel, after confirming, and when the page is left.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './ui.jsx';

const SIZE = 320;

function toSquareJpeg(source, w, h, mirror = false) {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  const side = Math.min(w, h);
  const sx = (w - side) / 2;
  const sy = (h - side) / 2;
  if (mirror) { ctx.translate(SIZE, 0); ctx.scale(-1, 1); }
  ctx.drawImage(source, sx, sy, side, side, 0, 0, SIZE, SIZE);
  let q = 0.88;
  let url = canvas.toDataURL('image/jpeg', q);
  while (url.length > 360000 && q > 0.4) { q -= 0.12; url = canvas.toDataURL('image/jpeg', q); }
  return url;
}

export async function fileToPhoto(file) {
  if (!file) return null;
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPEG, PNG or WebP image');
  if (file.size > 15 * 1024 * 1024) throw new Error('This image is too large (over 15 MB)');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('This file could not be read as an image')); i.src = url; });
    return toSquareJpeg(img, img.naturalWidth, img.naturalHeight);
  } finally { URL.revokeObjectURL(url); }
}

// Specific, actionable message for each getUserMedia failure.
export function cameraErrorMessage(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Camera permission was denied. Allow the camera for this site (camera / lock icon in the address bar) and press “Use webcam” again.';
    case 'SecurityError':
      return 'The browser blocked the camera on this page. Open the site over https:// (or http://localhost) and allow the camera.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera was found. Connect a webcam and try again.';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'The camera is in use by another application (Zoom, Teams, another browser tab…) or could not be started. Close it and try again.';
    case 'OverconstrainedError':
      return 'The camera does not support the requested picture size. Try another camera.';
    case 'Timeout':
      return 'The camera did not start within 15 seconds. Check that it is connected and not used by another application, then try again.';
    default:
      return `The camera could not be started${err?.message ? ` (${err.message})` : ''}.`;
  }
}

export default function PhotoPicker({ value, onChange, error, required, id = 'photo', disabled = false }) {
  const [mode, setMode] = useState('idle'); // idle | starting | live | captured
  const [shot, setShot] = useState(null); // captured image awaiting confirmation
  const [camError, setCamError] = useState(null);
  const [fileError, setFileError] = useState(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const fileRef = useRef(null);
  const reqRef = useRef(0); // generation: a late getUserMedia result after Cancel/unmount is stopped

  const stopStream = useCallback(() => {
    reqRef.current += 1;
    streamRef.current?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);
  useEffect(() => stopStream, [stopStream]); // leaving the page always releases the camera

  // Attach the stream once the <video> element exists, then start playback.
  useEffect(() => {
    const v = videoRef.current;
    const s = streamRef.current;
    if (mode !== 'live' || !v || !s) return;
    if (v.srcObject !== s) v.srcObject = s;
    v.play().catch(() => { /* autoplay is allowed for muted video; readiness is checked on capture */ });
  }, [mode]);

  const start = async () => {
    setCamError(null);
    setFileError(null);
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCamError(!window.isSecureContext ? 'The camera only works on a secure page (https:// or http://localhost). Open the site that way, or upload a photo.' : 'This browser cannot use a camera. Use a current Chrome, Edge or Firefox, or upload a photo.');
      return;
    }
    stopStream();
    const gen = reqRef.current;
    setMode('starting');
    let timer;
    try {
      const s = await Promise.race([
        navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 640 }, facingMode: 'user' }, audio: false }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { name: 'Timeout' })), 15000); }),
      ]);
      clearTimeout(timer);
      if (gen !== reqRef.current) { s.getTracks().forEach((t) => t.stop()); return; } // cancelled meanwhile
      streamRef.current = s;
      const track = s.getVideoTracks()[0];
      if (track) track.onended = () => { stopStream(); setMode('idle'); setCamError('The camera was disconnected. Reconnect it and press “Use webcam” again.'); };
      setMode('live');
    } catch (err) {
      clearTimeout(timer);
      if (gen !== reqRef.current) return;
      stopStream();
      setMode('idle');
      setCamError(cameraErrorMessage(err));
    }
  };
  const cancel = () => { stopStream(); setShot(null); setMode('idle'); };
  const capture = () => {
    const v = videoRef.current;
    if (!v || v.readyState < 2 || !v.videoWidth) { setCamError('The camera picture is not ready yet — wait until you see yourself, then press Capture.'); return; }
    setCamError(null);
    setShot(toSquareJpeg(v, v.videoWidth, v.videoHeight, true));
    stopStream();
    setMode('captured');
  };
  // A field that becomes locked (sequential forms) cannot keep a camera open or take input.
  useEffect(() => { if (disabled && mode !== 'idle') cancel(); }, [disabled]); // eslint-disable-line react-hooks/exhaustive-deps
  const confirm = () => { onChange(shot); setShot(null); setMode('idle'); };
  const retake = () => { setShot(null); start(); };
  const onFile = async (e) => {
    setFileError(null);
    try { const p = await fileToPhoto(e.target.files?.[0]); if (p) onChange(p); } catch (err) { setFileError(err.message); }
    e.target.value = '';
  };
  const msg = error || fileError || camError;

  return (
    <div className="field">
      <label htmlFor={`${id}-file`}>Profile photo{required ? '' : ' (optional)'}</label>
      {mode === 'starting' || mode === 'live' ? (
        <div className="stack" style={{ gap: 10 }}>
          {mode === 'starting' && <span className="hint xs" role="status">Starting the camera — allow access if the browser asks…</span>}
          <video ref={videoRef} autoPlay muted playsInline className="photo-cam" aria-label="Camera preview" data-testid={`${id}-video`} />
          <div className="row">
            <button type="button" className="btn btn-primary btn-sm" onClick={capture} disabled={mode !== 'live'}>{Icon.camera} Capture</button>
            <button type="button" className="btn btn-sm" onClick={cancel}>Cancel</button>
          </div>
        </div>
      ) : mode === 'captured' ? (
        <div className="stack" style={{ gap: 10 }}>
          <img src={shot} alt="Captured photo preview" className="photo-cam" style={{ transform: 'none' }} data-testid={`${id}-captured`} />
          <span className="hint xs">Check the photo: your face should be clear, centred and well lit.</span>
          <div className="row">
            <button type="button" className="btn btn-primary btn-sm" onClick={confirm}>Use this photo</button>
            <button type="button" className="btn btn-sm" onClick={retake}>{Icon.camera} Retake</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={cancel}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="photo-picker">
          <div className="photo-preview">{value ? <img src={value} alt="Selected profile" /> : Icon.user}</div>
          <div className="stack" style={{ gap: 8 }}>
            <div className="row">
              <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()} disabled={disabled}>{Icon.upload} Upload photo</button>
              <button type="button" className="btn btn-sm" onClick={start} disabled={disabled}>{Icon.camera} Use webcam</button>
              {value && <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange('')} disabled={disabled}>Remove</button>}
            </div>
            <span className="hint xs muted">A clear, front-facing photo. JPEG/PNG/WebP; cropped to a square automatically.</span>
          </div>
          <input ref={fileRef} id={`${id}-file`} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={onFile} disabled={disabled} />
        </div>
      )}
      {msg && <span className="err" role="alert">{msg}</span>}
    </div>
  );
}
