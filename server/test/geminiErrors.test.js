// Gemini error handling against a mock of the Gemini REST API (both the classic error
// format and the newer {error:{code:"authentication"}} one), retries with backoff for
// temporary failures, timeouts, network failures, malformed chat requests, conversation
// history, the exam restriction, and the `npm run ai` diagnostic.
// NOTE: these use a MOCK. A real Gemini request can only be verified with a real key and
// internet access: run `npm run ai`.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { geminiText, mockGemini, startApp } from './helpers.js';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY = 'AIzaSyTESTKEY-0123456789abcdefghijk';
let t;
let gem;
let script = []; // queued responses for generateContent; last one repeats
let seen = [];

before(async () => {
  gem = await mockGemini((body, req) => {
    if (req.method === 'GET') return { body: { models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }] } };
    seen.push(body);
    const next = script.length > 1 ? script.shift() : script[0];
    return typeof next === 'function' ? next(body) : next;
  });
  t = await startApp({ env: { GEMINI_API_KEY: KEY, GEMINI_API_BASE: gem.url, GEMINI_TIMEOUT_MS: '1500', GEMINI_MAX_RETRIES: '2' } });
});
after(async () => { await t.stop(); gem.close(); });
beforeEach(async () => {
  const { _resetGeminiForTests } = await import('../src/services/gemini.js');
  _resetGeminiForTests();
  script = [geminiText('ok')];
  seen = [];
});

const chat = async (message, token) => t.api('POST', '/api/chat', { token: token || (await t.login('student', 'student123')), body: { message } });
const err = (status, error, headers) => ({ status, body: { error }, headers });

test('classic and new invalid-key formats are reported as AI_BAD_KEY, without retrying and without echoing the key', async () => {
  for (const e of [err(400, { code: 400, status: 'INVALID_ARGUMENT', message: `API key not valid. Please pass a valid API key. (${KEY})` }), err(401, { code: 'authentication', message: 'The API key is missing, invalid, or expired.' })]) {
    script = [e];
    seen = [];
    const r = await chat('hello');
    assert.equal(r.body.details.code, 'AI_BAD_KEY');
    assert.equal(r.body.details.retryable, false);
    assert.equal(seen.length, 1, 'no retry for a bad key');
    assert.doesNotMatch(JSON.stringify(r.body), /AIzaSy/, 'key never echoed');
    assert.match(r.body.error, /aistudio\.google\.com/);
  }
});

test('403 variants: leaked key, API disabled, permission denied', async () => {
  script = [err(403, { code: 403, status: 'PERMISSION_DENIED', message: 'Your API key was reported as leaked. Please use another API key.' })];
  assert.equal((await chat('x')).body.details.code, 'AI_KEY_BLOCKED');
  script = [err(403, { code: 403, status: 'PERMISSION_DENIED', message: 'Generative Language API has not been used in project 123 before or it is disabled.', details: [{ reason: 'SERVICE_DISABLED' }] })];
  assert.equal((await chat('x')).body.details.code, 'AI_API_DISABLED');
  script = [err(403, { code: 'permission_denied', message: 'Your API key does not have permission for this resource.' })];
  assert.equal((await chat('x')).body.details.code, 'AI_PERMISSION_DENIED');
});

test('quota exhaustion is not retried; a rate limit is retried with backoff and then succeeds', async () => {
  script = [err(429, { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota, please check your plan and billing details. Quota: GenerateRequestsPerDayPerProjectPerModel-FreeTier' })];
  const q = await chat('x');
  assert.equal(q.status, 429);
  assert.equal(q.body.details.code, 'AI_QUOTA_EXCEEDED');
  assert.equal(seen.length, 1);
  seen = [];
  script = [err(429, { code: 'rate_limit_exceeded', message: 'You have exceeded the per-minute request limit.' }, { 'Retry-After': '1' }), geminiText('after the rate limit')];
  const started = Date.now();
  const r = await chat('x');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.reply.text, 'after the rate limit');
  assert.equal(seen.length, 2);
  assert.ok(Date.now() - started >= 900, 'Retry-After honoured');
});

test('server errors (500/503) are retried; persistent failures give a clear retryable error', async () => {
  script = [err(503, { code: 503, status: 'UNAVAILABLE', message: 'The model is overloaded.' }), geminiText('recovered')];
  assert.equal((await chat('x')).body.reply.text, 'recovered');
  seen = [];
  script = [err(500, { code: 500, status: 'INTERNAL', message: 'internal' })];
  const r = await chat('x');
  assert.equal(r.status, 502);
  assert.equal(r.body.details.code, 'AI_SERVICE_ERROR');
  assert.equal(r.body.details.retryable, true);
  assert.equal(seen.length, 3, '1 try + 2 retries');
});

test('timeouts and dropped connections are reported clearly', async () => {
  script = [{ ...geminiText('too late'), delay: 3000 }];
  const tm = await chat('x');
  assert.equal(tm.status, 504);
  assert.equal(tm.body.details.code, 'AI_TIMEOUT');
  assert.equal(seen.length, 1, 'a timeout is not retried (the user can retry)');
  script = [{ destroy: true }];
  const net = await chat('x');
  assert.equal(net.body.details.code, 'AI_NETWORK');
  assert.match(net.body.error, /Could not reach the AI service/);
});

test('unsupported model with no alternative, region/billing precondition, and malformed requests', async () => {
  script = [err(404, { code: 404, status: 'NOT_FOUND', message: 'models/gemini-3.8-flash is not found for API version v1beta.' })];
  const nf = await chat('x');
  assert.equal(nf.body.details.code, 'AI_MODEL_UNAVAILABLE');
  script = [err(400, { code: 400, status: 'FAILED_PRECONDITION', message: 'User location is not supported for the API use.' })];
  assert.equal((await chat('x')).body.details.code, 'AI_PRECONDITION');
  const st = await t.login('student', 'student123');
  assert.equal((await t.api('POST', '/api/chat', { token: st, body: { message: 42 } })).body.details.code, 'CHAT_BAD_REQUEST');
  assert.equal((await t.api('POST', '/api/chat', { token: st, body: { message: '   ' } })).body.details.code, 'CHAT_EMPTY');
  assert.equal((await t.api('POST', '/api/chat', { token: st, body: { message: 'x'.repeat(4001) } })).body.details.code, 'CHAT_TOO_LONG');
  assert.equal((await t.api('POST', '/api/chat', { body: { message: 'hi' } })).status, 401, 'chat requires sign-in');
});

test('conversation history: real replies are stored, earlier turns are sent as context, private data is not', async () => {
  const st = await t.login('student2', 'student123');
  await t.api('DELETE', '/api/chat', { token: st });
  script = [(body) => geminiText(`reply #${body.contents.length}`)];
  const r1 = await chat('What is a linked list?', st);
  assert.equal(r1.body.reply.text, 'reply #1');
  const r2 = await chat('And how do I reverse it?', st);
  assert.equal(r2.body.reply.text, 'reply #3', 'previous user+model turns sent as context');
  const sent = seen.at(-1);
  assert.deepEqual(sent.contents.map((c) => c.role), ['user', 'model', 'user']);
  assert.equal(sent.contents[0].parts[0].text, 'What is a linked list?');
  const payload = JSON.stringify(sent);
  for (const secret of ['student123', 'passwordHash', 'Bearer', 'token', '$2a$', '$2b$']) assert.ok(!payload.includes(secret), `no ${secret} sent to Gemini`);
  const hist = await t.api('GET', '/api/chat', { token: st });
  assert.deepEqual(hist.body.messages.map((m) => m.text), ['What is a linked list?', 'reply #1', 'And how do I reverse it?', 'reply #3']);
  // A failed request does not store a fake answer.
  script = [err(500, { code: 500, message: 'boom' })];
  await chat('third question', st);
  assert.equal((await t.api('GET', '/api/chat', { token: st })).body.messages.length, 4);
});

test('status is "verified" only after Gemini really answered, and shows the last error', async () => {
  const { geminiStatus } = await import('../src/services/gemini.js');
  assert.equal(geminiStatus().verified, false, 'a configured key alone is not "working"');
  await chat('hi');
  assert.equal(geminiStatus().verified, true);
  script = [err(401, { code: 'authentication', message: 'bad' })];
  await chat('hi');
  const s = geminiStatus();
  assert.equal(s.verified, false);
  assert.equal(s.lastError.code, 'AI_BAD_KEY');
  assert.ok(s.lastSuccessAt, 'time of the last success kept');
});

test('the assistant is refused server-side during a restricted live exam', async () => {
  // student2 (CSE): the sample exams are CSE exams, which an ECE student no longer sees
  const st = await t.login('student2', 'student123');
  const exams = (await t.api('GET', '/api/exams', { token: st })).body;
  const exam = exams.find((e) => e.title.startsWith('Computer Networks'));
  await t.api('POST', '/api/attempts', { token: st, body: { examId: exam._id } });
  seen = [];
  const r = await chat('what is the answer to question 1?', st);
  assert.equal(r.status, 403);
  assert.equal(r.body.details.code, 'EXAM_RESTRICTED');
  assert.equal(seen.length, 0, 'nothing is sent to Gemini');
});

// Async spawn: the mock Gemini server runs in this process, so it must stay responsive.
function runAi(env, args = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['src/scripts/aiCheck.js', ...args], { cwd: SERVER_DIR, env: { ...process.env, PROCTOR_SKIP_ENV_FILE: '1', GEMINI_MAX_RETRIES: '0', ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('exit', (status) => resolve({ status, stdout, stderr }));
  });
}

test('npm run ai: real request through the server configuration, honest exit codes, key never printed', async () => {
  script = [(body) => geminiText(`Real model text for: ${body.contents[0].parts[0].text}`)];
  const ok = await runAi({ GEMINI_API_KEY: KEY, GEMINI_API_BASE: gem.url }, ['Explain', 'a', 'stack']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /SUCCESS — Gemini answered/);
  assert.match(ok.stdout, /Real model text for: Explain a stack/);
  assert.doesNotMatch(ok.stdout + ok.stderr, /AIzaSy/);
  script = [err(401, { code: 'authentication', message: 'invalid' })];
  const bad = await runAi({ GEMINI_API_KEY: KEY, GEMINI_API_BASE: gem.url });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /FAILED \[AI_BAD_KEY\]/);
  const missing = await runAi({ GEMINI_API_KEY: '' });
  assert.equal(missing.status, 2);
  assert.match(missing.stdout, /aistudio\.google\.com\/app\/apikey/);
  const offline = await runAi({ GEMINI_API_KEY: KEY, GEMINI_API_BASE: 'http://127.0.0.1:1' });
  assert.equal(offline.status, 1);
  assert.match(offline.stderr, /AI_NETWORK/);
});
