// Gemini client robustness against a mock of the Gemini REST API: unavailable-model
// fallback via ListModels, thought-part filtering, invalid key, truncated answers,
// and the faculty connection check. (Real Gemini cannot be reached from CI.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { geminiText, mockGemini, startApp } from './helpers.js';

let t;
let gem;
let mode = 'ok';
before(async () => {
  gem = await mockGemini((body, req) => {
    if (req.method === 'GET' && req.url.startsWith('/models')) {
      return { body: { models: [
        { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
        { name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
      ] } };
    }
    const model = req.url.match(/models\/([^:]+):/)?.[1];
    if (mode === 'retired' && model === 'gemini-2.5-flash') return { status: 404, body: { error: { message: 'models/gemini-2.5-flash is not found for API version v1beta, or is not supported for generateContent.' } } };
    if (mode === 'badkey') return { status: 400, body: { error: { message: 'API key not valid. Please pass a valid API key.' } } };
    if (mode === 'truncated') return { body: { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'internal reasoning', thought: true }] } }] } };
    if (mode === 'thoughts') return { body: { candidates: [{ content: { parts: [{ text: 'secret chain of thought', thought: true }, { text: 'A queue is FIFO.' }] } }] } };
    return geminiText(`reply from ${model}`);
  });
  t = await startApp({ env: { GEMINI_API_KEY: 'k-test', GEMINI_API_BASE: gem.url } });
});
after(async () => { await t.stop(); gem.close(); });

const chat = (token, message) => t.api('POST', '/api/chat', { token, body: { message } });

test('default model is a current stable Flash model', async () => {
  const st = await t.login('student', 'student123');
  const r = await chat(st, 'hi');
  assert.equal(r.status, 200);
  assert.equal(r.body.reply.text, 'reply from gemini-3.8-flash');
});

test('a retired/unavailable model falls back to an available Flash model via ListModels', async () => {
  const { _resetGeminiForTests } = await import('../src/services/gemini.js');
  _resetGeminiForTests();
  process.env.GEMINI_MODEL = 'gemini-2.5-flash';
  mode = 'retired';
  const st = await t.login('student', 'student123');
  const r = await chat(st, 'what is a stack?');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.reply.text, 'reply from gemini-3.8-flash', 'newest stable flash chosen; tts/embedding ignored');
  delete process.env.GEMINI_MODEL;
  _resetGeminiForTests();
  mode = 'ok';
});

test('thought parts are never shown; truncated answers and invalid keys give clear errors', async () => {
  const st = await t.login('student', 'student123');
  mode = 'thoughts';
  const r = await chat(st, 'explain queues');
  assert.equal(r.body.reply.text, 'A queue is FIFO.');
  mode = 'truncated';
  const tr = await chat(st, 'long question');
  assert.equal(tr.status, 502);
  assert.equal(tr.body.details.code, 'AI_TRUNCATED');
  mode = 'badkey';
  const bk = await chat(st, 'x');
  assert.equal(bk.status, 502);
  assert.equal(bk.body.details.code, 'AI_BAD_KEY');
  assert.doesNotMatch(JSON.stringify(bk.body), /k-test/, 'key never echoed');
  mode = 'ok';
});

test('faculty can run a real connection check; students cannot; the key is never returned', async () => {
  const ad = await t.login('admin', 'admin123');
  const r = await t.api('POST', '/api/ai/check', { token: ad, body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.doesNotMatch(JSON.stringify(r.body), /k-test/);
  const st = await t.login('student', 'student123');
  assert.equal((await t.api('POST', '/api/ai/check', { token: st, body: {} })).status, 403);
  const status = await t.api('GET', '/api/ai/status', { token: st });
  assert.doesNotMatch(JSON.stringify(status.body), /k-test/);
  const health = await t.api('GET', '/api/health');
  assert.doesNotMatch(JSON.stringify(health.body), /k-test/);
});
