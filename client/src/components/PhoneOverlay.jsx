// Draws the phone detector's boxes over a camera preview. Boxes come in camera-frame pixels
// (usePhoneDetection → last.boxes); they are mapped to the displayed video for
// object-fit "contain" or "cover", optionally mirrored like the exam preview.
// Red = a phone at or above the exam's confidence threshold; amber = seen but below it.
import { useEffect, useRef } from 'react';

export default function PhoneOverlay({ last, threshold, fit = 'contain', mirror = false, label = true }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const W = c.clientWidth, H = c.clientHeight;
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    if (!last?.boxes?.length || !last.frameW || !last.frameH) return;
    const s = fit === 'cover' ? Math.max(W / last.frameW, H / last.frameH) : Math.min(W / last.frameW, H / last.frameH);
    const ox = (W - last.frameW * s) / 2, oy = (H - last.frameH * s) / 2;
    for (const b of last.boxes) {
      let [x1, y1, x2, y2] = b.box.map((v) => v * s);
      x1 += ox; x2 += ox; y1 += oy; y2 += oy;
      if (mirror) [x1, x2] = [W - x2, W - x1];
      const hit = b.score >= threshold;
      ctx.strokeStyle = hit ? '#e5484d' : '#f5a524';
      ctx.lineWidth = 3;
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      if (label) {
        ctx.fillStyle = ctx.strokeStyle;
        ctx.font = '600 12px system-ui, sans-serif';
        ctx.fillText(`phone ${Math.round(b.score * 100)}%${hit ? '' : ' (below threshold)'}`, Math.max(2, x1 + 3), Math.max(13, y1 - 5));
      }
    }
  }, [last, threshold, fit, mirror, label]);
  return <canvas ref={ref} className="phone-overlay" aria-hidden="true" />;
}
