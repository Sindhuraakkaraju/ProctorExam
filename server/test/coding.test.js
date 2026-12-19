// Coding questions: validation, "not configured" handling, Judge0 adapter contract
// (via a mock Judge0 server), hidden-test protection, scoring, limits, final evaluation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { examByTitle, mockJudge0, startApp } from './helpers.js';
import { normalizeOutput } from '../src/services/execution/grader.js';

let t;
let judge;
before(async () => {
  judge = await mockJudge0();
  t = await startApp();
});
after(async () => { await t.stop(); judge.close(); });

const codingQ = (over = {}) => ({
  type: 'coding', title: 'Echo', questionText: 'Print the input.', marks: 4, topic: 'IO', languages: ['python'],
  examples: [{ input: 'a', output: 'a' }], hiddenTests: [{ input: 'b', output: 'b' }], ...over,
});

test('output normalisation ignores trailing whitespace and line-ending style only', () => {
  assert.equal(normalizeOutput('1 2  \r\n3\n\n'), '1 2\n3');
  assert.notEqual(normalizeOutput('1  2'), normalizeOutput('1 2'), 'internal spacing still matters');
});

test('coding question validation', async () => {
  const ad = await t.login('admin', 'admin123');
  const post = (q) => t.api('POST', '/api/exams', { token: ad, body: { title: 'C', duration: 10, questions: [q] } });
  assert.match((await post(codingQ({ title: '' }))).body.error, /title/);
  assert.match((await post(codingQ({ languages: ['cobol'] }))).body.error, /language/);
  assert.match((await post(codingQ({ hiddenTests: [] }))).body.error, /hidden test/);
  assert.match((await post(codingQ({ examples: [] }))).body.error, /example/);
  assert.match((await post(codingQ({ hiddenTests: [{ input: 'x', output: '' }] }))).body.error, /expected output/);
  assert.match((await post(codingQ({ timeLimitSec: 60 }))).body.error, /time limit/);
  const ok = await post(codingQ());
  assert.equal(ok.status, 201);
  assert.equal(ok.body.questions[0].hiddenTests.length, 1, 'faculty sees hidden tests');
});

test('without an execution service, run/submit fail clearly and nothing is faked', async () => {
  const st = await t.login('student2', 'student123');
  const exam = await examByTitle(t.api, st, 'Programming Fundamentals');
  const a = (await t.api('POST', '/api/attempts', { token: st, body: { examId: exam._id } })).body;
  assert.equal(a.execution.enabled, false);
  const cq = a.questions.find((q) => q.type === 'coding');
  const run = await t.api('POST', `/api/attempts/${a._id}/code/${cq._id}/run`, { token: st, body: { language: 'python', code: 'print(1)' } });
  assert.equal(run.status, 503);
  assert.equal(run.body.details.code, 'EXECUTION_NOT_CONFIGURED');
  const sub = await t.api('POST', `/api/attempts/${a._id}/code/${cq._id}/submit`, { token: st, body: { language: 'python', code: 'print(1)' } });
  assert.equal(sub.status, 503);
  const done = (await t.api('POST', `/api/attempts/${a._id}/submit`, { token: st, body: {} })).body;
  const r = done.questionResults.find((x) => x.questionId === cq._id);
  assert.equal(r.status, 'unanswered');
  assert.equal(r.marksAwarded, 0);
  assert.equal(r.draftNotSubmitted, true, 'draft saved by run is reported as not submitted');
});

test('run and submit via Judge0 adapter: hidden tests protected, partial scoring, statuses, limits', async () => {
  process.env.CODE_EXECUTION_PROVIDER = 'judge0';
  process.env.JUDGE0_URL = judge.url;
  process.env.JUDGE0_AUTH_TOKEN = 'secret-token';
  const st = await t.login('student', 'student123');
  const ad = await t.login('admin', 'admin123');
  const exam = await examByTitle(t.api, st, 'Programming Fundamentals');
  const a = (await t.api('POST', '/api/attempts', { token: st, body: { examId: exam._id } })).body;
  assert.equal(a.execution.enabled, true);
  const [rev, kadane] = a.questions.filter((q) => q.type === 'coding');
  assert.equal(rev.hiddenTests, undefined, 'hidden tests not sent to the student');
  assert.equal(rev.hiddenTestCount, 3);
  const url = (q, op) => `/api/attempts/${a._id}/code/${q._id}/${op}`;

  // validation
  assert.equal((await t.api('POST', url(rev, 'run'), { token: st, body: { language: 'cobol', code: 'x' } })).status, 400);
  assert.equal((await t.api('POST', url(rev, 'run'), { token: st, body: { language: 'python', code: '   ' } })).status, 400);
  assert.equal((await t.api('POST', url(rev, 'run'), { token: st, body: { language: 'python', code: 'x'.repeat(70000) } })).status, 400);

  // Run: visible examples only, with actual output shown; auth header forwarded
  const run = await t.api('POST', url(rev, 'run'), { token: st, body: { language: 'python', code: '# REVERSE' } });
  assert.equal(run.status, 200);
  assert.equal(run.body.results.length, 2);
  assert.ok(run.body.results.every((r) => !r.hidden && r.passed));
  assert.equal(judge.calls.at(-1).headers['x-auth-token'], 'secret-token');
  assert.equal(judge.calls.at(-1).body.language_id, 71);
  assert.equal(judge.calls.at(-1).body.expected_output, undefined, 'expected outputs never sent to the executor');

  // Custom input run
  const custom = await t.api('POST', url(rev, 'run'), { token: st, body: { language: 'java', code: '// ECHO', customInput: 'my input' } });
  assert.equal(custom.body.results[0].stdout.trim(), 'my input');
  assert.equal(judge.calls.at(-1).body.language_id, 62);

  // Compile error
  const ce = await t.api('POST', url(rev, 'submit'), { token: st, body: { language: 'java', code: 'COMPILE_ERROR' } });
  assert.equal(ce.body.status, 'compile_error');
  assert.equal(ce.body.score, 0);
  assert.match(ce.body.results[0].compileOutput, /expected/);

  // Partial: echo passes the single-word hidden test only ('single'); examples fail
  const partial = await t.api('POST', url(rev, 'submit'), { token: st, body: { language: 'python', code: '# ECHO' } });
  assert.equal(partial.body.status, 'partially_accepted');
  assert.equal(partial.body.passed, 1);
  assert.equal(partial.body.total, 5);
  assert.equal(partial.body.score, 1, '5 marks × 1/5');
  const hidden = partial.body.results.filter((r) => r.hidden);
  assert.equal(hidden.length, 3);
  assert.ok(hidden.every((r) => r.input === undefined && r.expected === undefined && r.stdout === undefined), 'hidden test IO never returned');

  // Full marks
  const full = await t.api('POST', url(rev, 'submit'), { token: st, body: { language: 'python', code: '# REVERSE' } });
  assert.equal(full.body.status, 'accepted');
  assert.equal(full.body.score, 5);
  assert.equal(full.body.remainingSubmissions, 2);

  // Runtime error and timeout on the other question
  assert.equal((await t.api('POST', url(kadane, 'submit'), { token: st, body: { language: 'python', code: 'CRASH' } })).body.status, 'runtime_error');
  assert.equal((await t.api('POST', url(kadane, 'submit'), { token: st, body: { language: 'javascript', code: 'TIMEOUT' } })).body.status, 'time_limit_exceeded');

  // Service failure is reported, stored for audit, but not scored or counted toward the limit
  const down = await t.api('POST', url(kadane, 'submit'), { token: st, body: { language: 'python', code: 'SERVICE_DOWN' } });
  assert.equal(down.body.status, 'service_error');
  assert.equal(down.body.counted, false);
  assert.equal(down.body.remainingSubmissions, 3);

  // Submission limit (5 per question by default)
  await t.api('POST', url(rev, 'submit'), { token: st, body: { language: 'python', code: '# ECHO' } });
  await t.api('POST', url(rev, 'submit'), { token: st, body: { language: 'python', code: '# ECHO' } });
  assert.equal((await t.api('POST', url(rev, 'submit'), { token: st, body: { language: 'python', code: '# ECHO' } })).status, 409);

  // AI code feedback is disabled by default
  assert.equal((await t.api('POST', url(rev, 'feedback'), { token: st, body: { language: 'python', code: 'x' } })).status, 403);

  // MCQs + final evaluation: best coding submission counts
  const mcqs = a.questions.filter((q) => q.type === 'mcq');
  const key = (await t.api('GET', `/api/exams/${exam._id}`, { token: ad })).body.questions;
  await t.api('PUT', `/api/attempts/${a._id}/answers/${mcqs[0]._id}`, { token: st, body: { selected: key.find((k) => k._id === mcqs[0]._id).correctAnswer } });
  const res = (await t.api('POST', `/api/attempts/${a._id}/submit`, { token: st, body: {} })).body;
  const rr = res.questionResults.find((r) => r.questionId === rev._id);
  assert.equal(rr.status, 'correct');
  assert.equal(rr.marksAwarded, 5, 'best submission (5) counts, not the later partial ones');
  const kr = res.questionResults.find((r) => r.questionId === kadane._id);
  assert.equal(kr.status, 'incorrect');
  assert.equal(res.codingScore, 5);
  assert.equal(res.mcqScore, 1);
  assert.equal(res.score, 6);
  assert.equal(res.totalMarks, 17);
  assert.equal(res.percentage, 35.29);
  // Student result view hides hidden tests; faculty view includes them
  const sv = res.codeSubmissions.find((s) => s.status === 'accepted');
  assert.ok(sv.results.filter((r) => r.hidden).every((r) => r.input === undefined));
  const fv = (await t.api('GET', `/api/attempts/${a._id}`, { token: ad })).body.codeSubmissions.find((s) => s.status === 'accepted');
  assert.ok(fv.results.filter((r) => r.hidden).every((r) => typeof r.input === 'string'));
  assert.ok(fv.code.includes('REVERSE'), 'source code stored');

  // Faculty reference-solution verification
  const q = key.find((k) => k._id === rev._id);
  const ver = await t.api('POST', '/api/exams/verify-coding', { token: ad, body: { question: q, solution: { language: 'python', code: '# REVERSE' } } });
  assert.equal(ver.body.allPassed, true);
  const bad = await t.api('POST', '/api/exams/verify-coding', { token: ad, body: { question: { ...q, hiddenTests: [{ input: 'a b', output: 'a b' }] }, solution: { language: 'python', code: '# REVERSE' } } });
  assert.equal(bad.body.allPassed, false, 'wrong expected output detected');
  assert.equal((await t.api('POST', '/api/exams/verify-coding', { token: st, body: {} })).status, 403);
});
