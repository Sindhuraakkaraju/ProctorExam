import { useEffect, useState } from 'react';
import { api } from '../api.js';

let cached = null;
export function useAiStatus() {
  const [status, setStatus] = useState(cached);
  useEffect(() => {
    if (cached) return;
    api('/ai/status').then((s) => { cached = s; setStatus(s); }).catch(() => setStatus({ enabled: false }));
  }, []);
  return status;
}
