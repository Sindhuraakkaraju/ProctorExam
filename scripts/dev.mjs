#!/usr/bin/env node
// One command for development: `npm run dev` (from the project folder).
//  1. Checks Node.js, the installed packages and server/.env (never starts demo storage
//     silently: without server/.env it stops and explains how to configure MySQL).
//  2. Starts the API server (server/) and the website
//     (client/, Vite on http://localhost:5173 with /api forwarded to the API).
//  3. Waits until /api/health answers, then prints the address to open.
//  Ctrl+C stops both. If either stops unexpectedly, the other is stopped too.
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = path.join(root, 'server');
const client = path.join(root, 'client');
const isWin = process.platform === 'win32';
const npm = isWin ? 'npm.cmd' : 'npm';
const C = { api: '\x1b[36m', web: '\x1b[35m', ok: '\x1b[32m', err: '\x1b[31m', dim: '\x1b[2m', off: '\x1b[0m' };
const say = (msg, color = '') => console.log(`${color}${msg}${C.off}`);
const fail = (msg) => { say(`\n${msg}\n`, C.err); process.exit(1); };

// ---- 1. checks ----
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 18 || (major === 18 && minor < 18)) fail(`Node.js ${process.versions.node} is too old. Install Node.js 20 LTS or newer from https://nodejs.org and try again.`);

for (const [dir, name] of [[server, 'server'], [client, 'client']]) {
  if (!fs.existsSync(path.join(dir, 'node_modules'))) {
    say(`Installing ${name} packages (first run only)…`, C.dim);
    const r = spawnSync(npm, ['install', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit', shell: isWin });
    if (r.status !== 0) fail(`"npm install" failed in the ${name} folder. Fix the error above, then run "npm run dev" again.`);
  }
}

const envFile = path.join(server, '.env');
if (!fs.existsSync(envFile) && !process.env.MYSQL_DATABASE) {
  fail([
    'server/.env was not found, so the server does not know which MySQL database to use.',
    'Create it once with:   npm run setup',
    '(it asks for your MySQL details, tests the connection and writes server/.env),',
    'or copy server/.env.example to server/.env and fill in the MYSQL_* values.',
  ].join('\n'));
}
let apiPort = 5000;
try {
  const m = fs.readFileSync(envFile, 'utf8').match(/^\s*PORT\s*=\s*["']?(\d+)/m);
  if (m && Number(m[1]) > 0) apiPort = Number(m[1]);
} catch { /* defaults */ }
if (/^\d+$/.test(process.env.PORT || '') && Number(process.env.PORT) > 0) apiPort = Number(process.env.PORT);

// Both ports must be free — otherwise an older copy is still running, and its answers would
// be mistaken for this one's.
const portFree = (port) => new Promise((resolve) => {
  const srv = net.createServer().once('error', () => resolve(false)).once('listening', () => srv.close(() => resolve(true)));
  srv.listen(port);
});
for (const [port, what] of [[apiPort, 'API server'], [5173, 'website']]) {
  if (!(await portFree(port))) {
    fail(`Port ${port} (${what}) is already in use — ProctorExam is probably already running in another terminal.\n`
      + 'Close that terminal (or press Ctrl+C in it) and run "npm run dev" again.'
      + (port === apiPort ? '\nIf another program needs that port, set a different PORT in server/.env.' : ''));
  }
}

// ---- 2. start both ----
const children = [];
let stopping = false;

function run(label, cwd, cmd, args, env = {}) {
  const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env, FORCE_COLOR: '1' } });
  const prefix = `${C[label]}[${label}]${C.off} `;
  const pipe = (stream, out) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop();
      for (const l of lines) out.write(`${prefix}${l}\n`);
    });
    stream.on('end', () => { if (buf) out.write(`${prefix}${buf}\n`); });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code, signal) => {
    // Ctrl+C reaches every process in the terminal at once; give our own handler a moment
    // so a normal stop is not reported as a failure.
    setTimeout(() => onChildExit(label, code, signal), 400);
  });
  children.push(child);
  return child;
}

function onChildExit(label, code, signal) {
  if (stopping) return;
  say(`\n[${label}] stopped${code !== null ? ` (exit code ${code})` : signal ? ` (${signal})` : ''}. Stopping the other service too.`, C.err);
  if (label === 'api') say('The API server could not keep running — see its messages above (often: MySQL not started, or wrong password in server/.env). Check with: npm run db:check', C.err);
  stopAll(code || 1);
}

function kill(child) {
  if (child.exitCode !== null || child.killed) return;
  if (isWin) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}
function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) kill(c);
  setTimeout(() => process.exit(code), 800);
}
process.on('SIGINT', () => { say('\nStopping…', C.dim); stopAll(0); });
process.on('SIGTERM', () => stopAll(0));

say(`Starting ProctorExam (API on port ${apiPort}, website on port 5173)…`, C.dim);
run('api', server, process.execPath, ['src/index.js']);
// Phone-detection runtime files (same step as the client's "predev" script).
// Vite is started directly with Node (no npm/shell layer), so stopping it is reliable.
const viteBin = path.join(client, 'node_modules', 'vite', 'bin', 'vite.js');
const ort = spawnSync(process.execPath, ['scripts/copy-ort.mjs'], { cwd: client, stdio: 'inherit' });
if (ort.status !== 0) {
  say('Phone detection files could not be prepared (see above). Stopping.', C.err);
  stopAll(1);
} else if (!fs.existsSync(viteBin)) {
  say('Vite is not installed in client/node_modules — run "npm install --prefix client".', C.err);
  stopAll(1);
} else {
  run('web', client, process.execPath, [viteBin, '--clearScreen', 'false'], { API_PORT: String(apiPort) });
}

// ---- 3. wait for the API, then say where to go ----
const started = Date.now();
(async function waitForApi() {
  while (!stopping && Date.now() - started < 120000) {
    try {
      const res = await fetch(`http://localhost:${apiPort}/api/health`);
      const h = await res.json().catch(() => ({}));
      if (h.db) {
        const db = h.db.mode === 'mysql' ? (h.db.connected ? `MySQL connected (${h.db.description})` : 'MySQL NOT connected') : `${h.db.description} — NOT MySQL`;
        const ai = !h.ai?.enabled ? 'Gemini not configured' : `Gemini key set (${h.ai.model}) — test with: npm run ai`;
        say(`\n${'='.repeat(64)}`, C.ok);
        say(`  ProctorExam is running.  Open:  http://localhost:5173/`, C.ok);
        say(`  Database: ${db}`, h.db.connected ? C.ok : C.err);
        say(`  AI:       ${ai}`, C.ok);
        say('  Press Ctrl+C to stop both services.', C.ok);
        say(`${'='.repeat(64)}\n`, C.ok);
        return;
      }
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (!stopping) say(`\nThe API did not answer on http://localhost:${apiPort}/api/health within 2 minutes — see the [api] messages above.`, C.err);
})();
