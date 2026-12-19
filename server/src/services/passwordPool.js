// Password hashing/verification (bcrypt) in a small pool of worker threads.
//
// bcrypt is deliberately slow (~0.3 s per check at cost 12 on a laptop CPU). bcryptjs runs
// in JavaScript, so on the main thread 100 students signing in at the same moment would
// queue one after another AND block every other request (answer saving, heartbeats…).
// Worker threads spread the work over the CPU cores and keep the main thread responsive.
// Same algorithm, same cost, same hashes — only where the computation runs changes.
//
// Pool size: BCRYPT_THREADS (1–16), otherwise all cores on 1–2-core machines (the main
// thread mostly waits for the database) and cores − 1 above that, at most 8.
import os from 'node:os';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';

const size = (() => {
  const env = Number(process.env.BCRYPT_THREADS);
  if (Number.isInteger(env) && env >= 1 && env <= 16) return env;
  const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.max(1, Math.min(8, cores <= 2 ? cores : cores - 1));
})();

const WORKER = `
const { parentPort } = require('node:worker_threads');
const bcrypt = require(${JSON.stringify(createRequire(import.meta.url).resolve('bcryptjs'))});
parentPort.on('message', ({ id, op, a, b }) => {
  try {
    const result = op === 'hash' ? bcrypt.hashSync(a, b) : bcrypt.compareSync(a, b);
    parentPort.postMessage({ id, result });
  } catch (err) {
    parentPort.postMessage({ id, error: err.message });
  }
});`;

let workers = null;
const queue = [];
const pending = new Map();
let nextId = 1;

function makeWorker() {
  const w = new Worker(WORKER, { eval: true });
  w.busy = false;
  w.on('message', ({ id, result, error }) => {
    const p = pending.get(id);
    pending.delete(id);
    w.busy = false;
    w.unref(); // idle again
    if (p) (error ? p.reject(new Error(error)) : p.resolve(result));
    pump();
  });
  w.on('error', (err) => {
    // a crashed worker: fail its job, replace the worker, carry on with the queue
    for (const [id, p] of pending) if (p.worker === w) { pending.delete(id); p.reject(err); }
    workers = workers.filter((x) => x !== w).concat(makeWorker());
    pump();
  });
  w.unref(); // idle workers never keep the process alive (set after the listeners, which re-reference it)
  return w;
}
function start() { workers = Array.from({ length: size }, makeWorker); }

function pump() {
  for (const w of workers) {
    if (!queue.length) return;
    if (w.busy) continue;
    const job = queue.shift();
    w.busy = true;
    w.ref(); // a job in progress keeps the process alive until it is answered
    pending.set(job.id, { ...job, worker: w });
    w.postMessage({ id: job.id, op: job.op, a: job.a, b: job.b });
  }
}

function run(op, a, b) {
  if (!workers) start();
  return new Promise((resolve, reject) => {
    queue.push({ id: nextId++, op, a, b, resolve, reject });
    pump();
  });
}

export const poolHash = (password, rounds) => run('hash', String(password), rounds);
export const poolCompare = (password, hash) => run('compare', String(password), String(hash));
export const poolSize = () => size;
