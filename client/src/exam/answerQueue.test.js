// Answer autosave queue: latest-wins, offline retry with backoff, recovery from storage after
// a reload, finalized attempts, invalid answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAnswerQueue } from './answerQueue.js';

function fakeTimers() {
  const list = [];
  return { setTimeout: (fn, ms) => { list.push({ fn, ms }); return list.length; }, clearTimeout: () => {}, fire: async () => { const t = list.shift(); if (t) { t.fn(); await new Promise((r) => setImmediate(r)); } return t; }, list };
}
const memStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), m }; };
const tick = () => new Promise((r) => setImmediate(r));

test('sends answers; the latest edit of a question wins', async () => {
  const sent = [];
  let release;
  const q = createAnswerQueue({ send: (qid, p) => { sent.push([qid, p.selected]); return new Promise((r) => { release = r; }); } });
  q.enqueue('q1', { selected: 0 });
  q.enqueue('q1', { selected: 2 }); // while the first is in flight
  q.enqueue('q2', { selected: 1 });
  release(); await tick(); release(); await tick(); release(); await tick();
  assert.deepEqual(sent, [['q1', 0], ['q1', 2], ['q2', 1]]);
  assert.equal(q.size(), 0);
});

test('offline: retries with backoff, keeps the newest answer, reports recovery', async () => {
  const timers = fakeTimers();
  const states = [];
  let online = false;
  const sent = [];
  const q = createAnswerQueue({ timers, onState: (s) => states.push(s), send: async (qid, p) => { if (!online) throw Object.assign(new Error('Cannot reach the server'), { status: 0 }); sent.push([qid, p.selected]); } });
  q.enqueue('q1', { selected: 1 });
  await tick();
  assert.equal(states.at(-1).offline, true);
  assert.equal(timers.list[0].ms, 1000);
  await timers.fire();
  assert.equal(timers.list[0].ms, 2000, 'exponential backoff');
  q.enqueue('q1', { selected: 3 });
  online = true;
  await timers.fire();
  await tick();
  assert.deepEqual(sent, [['q1', 3]], 'only the newest version is sent');
  assert.ok(states.some((s) => s.recoveredAfterMs !== undefined), 'recovery reported (logged as CONNECTION_LOST)');
  assert.equal(states.at(-1).offline, false);
});

test('unsent answers survive a reload and are re-sent when the exam resumes', async () => {
  const storage = memStorage();
  const timers = fakeTimers();
  const q1 = createAnswerQueue({ storage, key: 'k', timers, send: async () => { throw Object.assign(new Error('offline'), { status: 0 }); } });
  q1.enqueue('q7', { selected: 2 });
  await tick();
  assert.ok(storage.m.get('k'), 'kept in browser storage');
  const sent = [];
  const q2 = createAnswerQueue({ storage, key: 'k', send: async (qid, p) => { sent.push([qid, p.selected]); } }); // new page load
  await q2.drain();
  assert.deepEqual(sent, [['q7', 2]]);
  assert.equal(storage.m.has('k'), false, 'cleared once saved');
});

test('a finalized attempt stops the queue (no endless retries) and notifies the page', async () => {
  let finalized = null;
  const storage = memStorage();
  const q = createAnswerQueue({ storage, key: 'k', onFinalized: (d) => { finalized = d; }, send: async () => { throw Object.assign(new Error('submitted'), { status: 409, details: { code: 'ATTEMPT_FINALIZED', submitReason: 'violation_threshold' } }); } });
  q.enqueue('q1', { selected: 0 });
  await tick();
  assert.equal(finalized.submitReason, 'violation_threshold');
  assert.equal(q.size(), 0);
  q.enqueue('q2', { selected: 0 });
  assert.equal(q.size(), 0, 'nothing more is queued');
});

test('an invalid answer (400) is dropped instead of blocking the rest', async () => {
  const sent = [];
  const q = createAnswerQueue({ send: async (qid) => { if (qid === 'bad') throw Object.assign(new Error('Invalid option'), { status: 400 }); sent.push(qid); } });
  q.enqueue('bad', { selected: 99 });
  q.enqueue('good', { selected: 1 });
  await q.drain();
  assert.deepEqual(sent, ['good']);
});

test('drain() reports whether everything was saved (the submit then carries the rest)', async () => {
  const q = createAnswerQueue({ timers: fakeTimers(), send: async () => { throw Object.assign(new Error('offline'), { status: 0 }); } });
  q.enqueue('q1', { selected: 1 });
  assert.equal(await q.drain(), false);
  assert.deepEqual(q.pendingAnswers(), { q1: { selected: 1 } });
});

test('browser storage failures do not break autosave', async () => {
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  const sent = [];
  const q = createAnswerQueue({ storage: broken, key: 'k', send: async (qid) => { sent.push(qid); } });
  q.enqueue('q1', { selected: 0 });
  await q.drain();
  assert.deepEqual(sent, ['q1']);
});
