// Gemini features: missing key, upstream failures, chatbot privacy and exam restrictions,
// coding-problem draft validation. Uses a mock Gemini endpoint (GEMINI_API_BASE).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { examByTitle, geminiText, mockGemini, startApp } from './helpers.js';

let t;
let gem;
let mode = 'ok';
before(async () => {
  gem = await mockGemini((body) => {
    if (mode === 'error') return { status: 500, body: { error: { message: 'backend exploded' } } };
    if (mode === 'ratelimit') return { status: 429, body: { error: { message: 'quota' } } };
    if (mode === 'badjson') return geminiText('not json at all');
    if (mode === 'coding') return geminiText(JSON.stringify({
      title: 'Sum', statement: 'Add two numbers', inputFormat: 'a b', outputFormat: 'sum', constraints: 'small', suggestedDifficulty: 'easy',
      examples: [{ input: '1 2', output: '3', explanation: 'basic' }], hiddenTests: [{ input: '5 5', output: '10' }, { input: 'bad', output: '' }],
      referenceSolution: '```python\na,b=map(int,input().split())\nprint(a+b)\n```',
    }));
    if (mode === 'codingIncomplete') return geminiText(JSON.stringify({ title: '', statement: '', inputFormat: '', outputFormat: '', constraints: '', examples: [], hiddenTests: [], referenceSolution: '', suggestedDifficulty: 'easy' }));
    return geminiText(`Echo: ${body.contents.at(-1).parts[0].text}`);
  });
  t = await startApp();
});
after(async () => { await t.stop(); gem.close(); });

test('AI endpoints report "not configured" without a key', async () => {
  const st = await t.login('student', 'student123');
  const r = await t.api('POST', '/api/chat', { token: st, body: { message: 'hi' } });
  assert.equal(r.status, 503);
  assert.equal(r.body.details.code, 'AI_NOT_CONFIGURED');
  const h = await t.api('GET', '/api/chat', { token: st });
  assert.equal(h.body.ai.enabled, false);
});

test('chatbot: per-user history, privacy of context, clearing, upstream failures', async () => {
  process.env.GEMINI_API_KEY = 'test-key-123';
  process.env.GEMINI_API_BASE = gem.url;
  const st = await t.login('student', 'student123');
  const st2 = await t.login('student2', 'student123');
  mode = 'ok';
  const r = await t.api('POST', '/api/chat', { token: st, body: { message: 'What is a stack?', page: '/student/dashboard' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.reply.text, 'Echo: What is a stack?');
  assert.equal(r.body.reply.aiGenerated, true);
  const sent = JSON.stringify(gem.calls.at(-1));
  assert.equal(gem.calls.at(-1).headers['x-goog-api-key'], 'test-key-123', 'key sent only server-to-Gemini');
  assert.ok(!sent.includes('passwordHash') && !sent.includes('student123') && !sent.includes('Bearer'), 'no secrets sent');
  assert.ok(!sent.includes('Demo Student Two'), 'no other students in context');

  assert.equal((await t.api('GET', '/api/chat', { token: st })).body.messages.length, 2);
  assert.equal((await t.api('GET', '/api/chat', { token: st2 })).body.messages.length, 0, 'history isolated per user');

  mode = 'error';
  const e = await t.api('POST', '/api/chat', { token: st, body: { message: 'x' } });
  assert.equal(e.status, 502);
  assert.match(e.body.error, /backend exploded/);
  mode = 'ratelimit';
  assert.equal((await t.api('POST', '/api/chat', { token: st, body: { message: 'x' } })).status, 429);
  assert.equal((await t.api('GET', '/api/chat', { token: st })).body.messages.length, 2, 'failed turns not stored');

  assert.equal((await t.api('POST', '/api/chat', { token: st, body: { message: '' } })).status, 400);
  await t.api('DELETE', '/api/chat', { token: st });
  assert.equal((await t.api('GET', '/api/chat', { token: st })).body.messages.length, 0);
});

test('chatbot is blocked during a restricted exam and concept-only when permitted', async () => {
  mode = 'ok';
  // student2 (CSE): the sample exams are CSE exams, which an ECE student no longer sees
  const st = await t.login('student2', 'student123');
  const ad = await t.login('admin', 'admin123');
  const exam = await examByTitle(t.api, st, 'Database Management');
  const a = (await t.api('POST', '/api/attempts', { token: st, body: { examId: exam._id } })).body;
  const blocked = await t.api('POST', '/api/chat', { token: st, body: { message: 'answer q1' } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.details.code, 'EXAM_RESTRICTED');
  assert.ok((await t.api('GET', '/api/chat', { token: st })).body.restricted);
  assert.equal((await t.api('POST', '/api/ai/student-summary', { token: st, body: {} })).status, 403);
  await t.api('POST', `/api/attempts/${a._id}/submit`, { token: st, body: {} });
  assert.equal((await t.api('POST', '/api/chat', { token: st, body: { message: 'now?' } })).status, 200, 'available after submission');

  const full = (await t.api('GET', `/api/exams/${exam._id}`, { token: ad })).body;
  const ex2 = await t.api('POST', '/api/exams', { token: ad, body: { ...full, _id: undefined, title: 'Open-help exam', status: 'published', aiAssistance: 'concepts', questions: full.questions.map(({ _id, ...q }) => q) } });
  await t.api('POST', '/api/attempts', { token: st, body: { examId: ex2.body._id } });
  const ok = await t.api('POST', '/api/chat', { token: st, body: { message: 'explain normalization' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.conceptsOnly, true);
  assert.match(JSON.stringify(gem.calls.at(-1).body.systemInstruction), /conceptual help only/);
});

test('coding problem drafts are validated, invalid test cases dropped, solution unwrapped', async () => {
  const ad = await t.login('admin', 'admin123');
  mode = 'coding';
  const r = await t.api('POST', '/api/ai/generate-coding', { token: ad, body: { topic: 'Math', difficulty: 'easy', language: 'python' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.reviewRequired, true);
  assert.equal(r.body.verified, false);
  assert.equal(r.body.draft.hiddenTests.length, 1, 'case with empty expected output removed');
  assert.ok(!r.body.draft.referenceSolution.code.includes('```'));
  mode = 'codingIncomplete';
  assert.equal((await t.api('POST', '/api/ai/generate-coding', { token: ad, body: { topic: 'Math' } })).status, 502);
  mode = 'badjson';
  const bj = await t.api('POST', '/api/ai/generate-questions', { token: ad, body: { subject: 'CS', topic: 'Trees' } });
  assert.equal(bj.status, 502);
  assert.equal(bj.body.details.code, 'AI_BAD_JSON');
  const st = await t.login('student', 'student123');
  assert.equal((await t.api('POST', '/api/ai/generate-coding', { token: st, body: { topic: 'x' } })).status, 403);
});
