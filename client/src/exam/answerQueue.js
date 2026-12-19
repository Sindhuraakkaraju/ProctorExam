// Reliable answer autosave (pure logic, unit-tested; no React).
//  - The latest answer per question wins; older unsent versions are replaced, never re-sent.
//  - Network problems and server errors (5xx) are retried with backoff (1 s → 15 s); the
//    exam continues and the student sees an "offline" notice.
//  - Unsent answers are also kept in browser storage, so a reload / crash during a network
//    outage can re-send them when the exam is resumed (the server still decides: answers
//    for a submitted attempt or after the deadline are refused).
//  - 409 ATTEMPT_FINALIZED stops the queue: the attempt was submitted (timer, violation
//    limit, another tab) and cannot be changed.
// send(questionId, payload) must return a promise that rejects with { status, details }.

export function createAnswerQueue({ send, storage = null, key = null, onState = () => {}, onFinalized = () => {}, now = () => Date.now(), timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id) } }) {
  const pending = new Map(); // questionId -> { payload, version }
  let version = 0;
  let running = null;
  let retryTimer = null;
  let backoff = 0;
  let offlineSince = null;
  let stopped = false;
  let lastError = null;

  const persist = () => {
    if (!storage || !key) return;
    try {
      if (pending.size) storage.setItem(key, JSON.stringify(Object.fromEntries([...pending].map(([q, e]) => [q, e.payload]))));
      else storage.removeItem(key);
    } catch { /* storage may be unavailable (private mode, full) — the in-memory queue still works */ }
  };
  const emit = () => onState({ pending: pending.size, offline: offlineSince !== null, offlineSince, lastError, stopped });

  // Recover answers left unsent by a previous page load.
  if (storage && key) {
    try {
      const saved = JSON.parse(storage.getItem(key) || 'null');
      if (saved && typeof saved === 'object') for (const [q, p] of Object.entries(saved)) pending.set(q, { payload: p, version: (version += 1) });
    } catch { /* ignore corrupt storage */ }
  }

  function schedule(delay) {
    timers.clearTimeout(retryTimer);
    retryTimer = timers.setTimeout(() => { retryTimer = null; flush(); }, delay);
  }

  async function run() {
    while (pending.size && !stopped) {
      const [q, entry] = pending.entries().next().value;
      try {
        await send(q, entry.payload);
        if (pending.get(q)?.version === entry.version) pending.delete(q); // a newer edit stays queued
        backoff = 0;
        lastError = null;
        if (offlineSince !== null) {
          const was = offlineSince;
          offlineSince = null;
          onState({ pending: pending.size, offline: false, recoveredAfterMs: now() - was, lastError: null, stopped });
        }
        persist();
        emit();
      } catch (err) {
        if (err?.status === 409 && (err.details?.code === 'ATTEMPT_FINALIZED' || /submitted|Time is up/i.test(err.message || ''))) {
          stopped = true;
          pending.clear();
          persist();
          emit();
          onFinalized(err.details || {});
          return;
        }
        if (err?.status && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
          // Invalid answer (e.g. option out of range): drop it rather than retrying forever.
          if (pending.get(q)?.version === entry.version) pending.delete(q);
          lastError = err.message || 'Answer rejected';
          persist();
          emit();
          continue;
        }
        if (offlineSince === null) offlineSince = now();
        lastError = err?.message || 'Network error';
        backoff = Math.min(15000, backoff ? backoff * 2 : 1000);
        emit();
        schedule(backoff);
        return;
      }
    }
  }

  function flush() {
    if (stopped) return Promise.resolve();
    if (!running) running = run().finally(() => { running = null; });
    return running;
  }

  return {
    enqueue(questionId, payload) {
      if (stopped) return;
      pending.set(questionId, { payload, version: (version += 1) });
      persist();
      emit();
      if (!retryTimer) flush();
    },
    flush,
    // Tries to send everything now (e.g. before submitting). Resolves true if nothing is
    // left unsent, false otherwise (the caller then includes the answers in the submit).
    async drain() {
      timers.clearTimeout(retryTimer);
      retryTimer = null;
      await flush();
      return pending.size === 0;
    },
    pendingAnswers: () => Object.fromEntries([...pending].map(([q, e]) => [q, e.payload])),
    size: () => pending.size,
    isOffline: () => offlineSince !== null,
    stop() { stopped = true; timers.clearTimeout(retryTimer); },
    clearStorage() { try { storage?.removeItem(key); } catch { /* ignore */ } },
  };
}
