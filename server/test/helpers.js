// Shared test harness: isolated temporary database + app on a random port, plus small
// mock servers for Judge0 and Gemini. Mocks test OUR adapters' contract and failure
// handling; they do not execute code or run a language model.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Never load server/.env in tests (it may point at your real database); also inherited by
// server processes the tests start.
process.env.PROCTOR_SKIP_ENV_FILE = '1';

// MySQL test server, e.g. MYSQL_TEST_URL=mysql://user:password@127.0.0.1:3306
// When set, EVERY test gets its own fresh MySQL database (proctor_test_*), dropped afterwards.
// When not set, tests use the local demo store (a temporary JSON file).
export function mysqlTestConfig(database) {
  const raw = process.env.MYSQL_TEST_URL;
  if (!raw) return null;
  const u = new URL(raw);
  return { host: u.hostname, port: Number(u.port) || 3306, user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database, connectionLimit: 5 };
}
// A tiny valid JPEG (8x8 grey) for profile-photo fields in registration tests.
export const TEST_PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSgBBwcHCggKEwoKEygaFhooKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKP/AABEIAAgACAMBEQACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/APRaAP8A/9k=';
let empCounter = 0;
// Faculty registration fields (unique employee ID per call).
export const facultyFields = () => ({ employeeId: `EMP-${process.pid % 1000}-${(empCounter += 1)}`, designation: 'Associate Professor', photo: TEST_PHOTO });
// Signs in as the demo management account (the only role that approves faculty).
export const MANAGEMENT = { identifier: 'management', password: 'Management@123' };

let dbCounter = 0;
export const testDatabaseName = () => `proctor_test_${process.pid}_${Date.now() % 100000}_${(dbCounter += 1)}`;

export async function startApp({ env = {}, preload } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'proctor-test-'));
  process.env.DATA_DIR = tmp;
  for (const k of ['MYSQL_DATABASE', 'MYSQL_HOST', 'MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_PORT', 'GEMINI_API_KEY', 'CODE_EXECUTION_PROVIDER', 'NODE_ENV']) delete process.env[k];
  Object.assign(process.env, env);
  const { initDb, closeDb, db } = await import('../src/db/index.js');
  const { seed } = await import('../src/seed.js');
  const { createApp } = await import('../src/app.js');
  const mysqlCfg = mysqlTestConfig(testDatabaseName());
  if (mysqlCfg) {
    const { createDatabaseIfMissing } = await import('../src/db/mysqlStore.js');
    await createDatabaseIfMissing(mysqlCfg);
    await initDb({ mysql: mysqlCfg, attempts: 1 });
    // `preload` simulates a database written by an earlier version of the app.
    if (preload) {
      const { TABLE_ORDER } = await import('../src/db/mysqlSchema.js');
      for (const name of TABLE_ORDER) for (const doc of preload[name] || []) await db().insert(name, doc);
    }
  } else {
    if (preload) fs.writeFileSync(path.join(tmp, 'db.json'), JSON.stringify(preload));
    await initDb({ jsonFile: path.join(tmp, 'db.json') });
  }
  await seed();
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  // Exams now belong to a catalogue subject the creating faculty member is assigned to. Tests
  // written before the subject catalogue create exams without one: for those requests the
  // harness picks the caller's first assigned subject (tests of the subject rules pass
  // `subjectId` explicitly, or `subjectId: null` to send none).
  const subjectCache = new Map();
  async function withSubject(method, url, token, body) {
    if (method !== 'POST' || url !== '/api/exams' || !token || !body || typeof body !== 'object' || 'subjectId' in body) return body;
    if (!subjectCache.has(token)) {
      const r = await fetch(`${base}/api/subjects/mine`, { headers: { Authorization: `Bearer ${token}` } });
      subjectCache.set(token, r.ok ? (await r.json()).subjects?.[0]?._id || null : null);
    }
    const subjectId = subjectCache.get(token);
    return subjectId ? { ...body, subjectId } : body;
  }
  // Exams now start only with a hall ticket issued after a live face match (hallTickets.test.js
  // tests that flow end to end). Tests written before the hall ticket start attempts directly:
  // for a student's POST /api/attempts without `hallTicketId`, the harness stores a profile
  // photo if the student has none and issues a ticket (pass `hallTicketId: null` to send none).
  async function withHallTicket(method, url, token, body) {
    if (method !== 'POST' || url !== '/api/attempts' || !token || !body || typeof body !== 'object' || 'hallTicketId' in body || !body.examId) return body;
    let claims;
    try { claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()); } catch { return body; }
    if (claims.role !== 'student') return body;
    const { db } = await import('../src/db/index.js');
    if ((await db().find('attempts', { studentId: claims.sub, examId: body.examId, status: 'in_progress' })).length) return body; // resume: no ticket
    let photo = await db().findOne('profilePhotos', { userId: claims.sub });
    if (!photo) photo = await db().insert('profilePhotos', { _id: `ph-${claims.sub}`, userId: claims.sub, data: TEST_PHOTO, updatedAt: new Date().toISOString() });
    const now = Date.now();
    const t = await db().insert('hallTickets', { _id: `ht-${now}-${Math.random().toString(36).slice(2, 8)}`, ticketNumber: `TEST-${now}-${Math.random().toString(36).slice(2, 10)}`, userId: claims.sub, examId: body.examId, attemptId: null, status: 'issued', similarity: 0.9, photoVersion: String(photo.updatedAt || 'saved'), issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 30 * 60000).toISOString(), usedAt: null });
    return { ...body, hallTicketId: t._id };
  }
  async function api(method, url, { token, body } = {}) {
    body = await withHallTicket(method, url, token, body);
    if (body && typeof body === 'object' && body.hallTicketId === null) { const { hallTicketId, ...rest } = body; body = rest; } // eslint-disable-line no-unused-vars
    const injected = method === 'POST' && url === '/api/exams' && body && typeof body === 'object' && !('subjectId' in body);
    body = await withSubject(method, url, token, body);
    if (body && typeof body === 'object' && body.subjectId === null) { const { subjectId, ...rest } = body; body = rest; } // eslint-disable-line no-unused-vars
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const out = { status: res.status, body: await res.json().catch(() => ({})) };
    // Those older tests also use students of several departments with one exam. Their exams are
    // stored like exams created before the department rule (no department), so they stay open to
    // every student as before; the department rule itself is tested in studentDepartments.test.js.
    if (injected && out.status === 201 && out.body?._id) {
      const { db } = await import('../src/db/index.js');
      await db().update('exams', out.body._id, { departmentId: null });
      out.body.departmentId = null;
    }
    return out;
  }
  const login = async (username, password) => {
    const r = await api('POST', '/api/auth/login', { body: { username, password } });
    if (r.status !== 200) throw new Error(`login failed for ${username}: ${r.status}`);
    return r.body.token;
  };
  const stop = async () => {
    server.close();
    await closeDb();
    if (mysqlCfg) await dropTestDatabase(mysqlCfg);
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  return { api, login, stop, base, tmp };
}

export async function dropTestDatabase(cfg) {
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password });
  await conn.query(`DROP DATABASE IF EXISTS \`${cfg.database}\``);
  await conn.end();
}

export async function examByTitle(api, token, prefix) {
  const exams = (await api('GET', '/api/exams', { token })).body;
  return exams.find((e) => e.title.startsWith(prefix));
}

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      const out = await handler(req, body);
      if (out.delay) await new Promise((r) => setTimeout(r, out.delay));
      if (out.destroy) return req.socket.destroy(); // simulate a dropped connection
      res.writeHead(out.status || 200, { 'Content-Type': 'application/json', ...(out.headers || {}) });
      res.end(typeof out.body === 'string' ? out.body : JSON.stringify(out.body));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }));
  });
}

// Mock Judge0. Behaviour is driven by markers in the submitted source so tests can
// exercise every status: COMPILE_ERROR, TIMEOUT, CRASH, REVERSE (prints the words of
// stdin reversed), ECHO (prints stdin), SERVICE_DOWN (HTTP 500).
export async function mockJudge0() {
  const calls = [];
  const m = await listen((req, body) => {
    const src = Buffer.from(body.source_code || '', 'base64').toString();
    const stdin = Buffer.from(body.stdin || '', 'base64').toString();
    calls.push({ url: req.url, headers: req.headers, body, src, stdin });
    const enc = (s) => Buffer.from(s).toString('base64');
    if (src.includes('SERVICE_DOWN')) return { status: 500, body: { error: 'internal' } };
    if (src.includes('COMPILE_ERROR')) return { body: { status: { id: 6, description: 'Compilation Error' }, compile_output: enc('Main.java:3: error: ; expected'), stdout: null, time: null, memory: null } };
    if (src.includes('TIMEOUT')) return { body: { status: { id: 5, description: 'Time Limit Exceeded' }, stdout: null, time: '2.0', memory: 1000 } };
    if (src.includes('CRASH')) return { body: { status: { id: 11, description: 'Runtime Error (NZEC)' }, stderr: enc('Traceback: ZeroDivisionError'), stdout: null, time: '0.01', memory: 1000 } };
    let out = stdin;
    if (src.includes('REVERSE')) out = stdin.trim().split(/\s+/).reverse().join(' ');
    return { body: { status: { id: 3, description: 'Accepted' }, stdout: enc(`${out}\n`), time: '0.02', memory: 3000 } };
  });
  return { ...m, calls };
}

// Mock Gemini generateContent endpoint. `reply` decides the response for each request.
export async function mockGemini(reply) {
  const calls = [];
  const m = await listen((req, body) => {
    calls.push({ url: req.url, headers: req.headers, body });
    return reply(body, req);
  });
  return { ...m, calls };
}

export const geminiText = (text) => ({ body: { candidates: [{ content: { parts: [{ text }] } }] } });
