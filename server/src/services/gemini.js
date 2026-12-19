// Optional Gemini integration. The API key lives only on the server and is never sent to
// the browser. Gemini NEVER computes or decides marks: it drafts content for faculty review
// and writes explanations of already-computed, deterministic analytics.
import { HttpError } from '../util.js';
import { SUPPORTED_LANGUAGES } from '../constants.js';

// Default: a current stable Flash model (Google retires model IDs over time; older IDs such
// as gemini-2.5-flash are restricted to existing users). If the configured model is not
// available to this API key, a working Flash model is discovered via ListModels.
export const DEFAULT_MODEL = 'gemini-3.8-flash';
let discoveredModel = null;
const configuredModel = () => process.env.GEMINI_MODEL || DEFAULT_MODEL;
const MODEL = () => discoveredModel || configuredModel();
export const BASE = () => (process.env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
export const geminiEnabled = () => Boolean(process.env.GEMINI_API_KEY);

// Result of the most recent real request, so the UI never claims "working" merely because a
// key is present: verified=true only after Google actually returned an answer.
let lastResult = null; // { ok, at, model, code?, message? }
export const geminiStatus = () => ({
  enabled: geminiEnabled(),
  model: geminiEnabled() ? MODEL() : null,
  verified: Boolean(lastResult?.ok),
  lastSuccessAt: lastResult?.ok ? lastResult.at : (lastResult?.lastSuccessAt || null),
  lastError: lastResult && !lastResult.ok ? { code: lastResult.code, message: lastResult.message, at: lastResult.at } : null,
});
export const _resetGeminiForTests = () => { discoveredModel = null; lastResult = null; };

const headers = () => ({ 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY });
const timeoutMs = () => Number(process.env.GEMINI_TIMEOUT_MS) || 45000;
const maxRetries = () => (process.env.GEMINI_MAX_RETRIES === undefined ? 2 : Math.max(0, Number(process.env.GEMINI_MAX_RETRIES) || 0));
const modelUnavailable = (status, msg) => status === 404 || (status === 403 && /model|not (available|supported)|access to model/i.test(msg) && !/api key|leaked|SERVICE_DISABLED|has not been used/i.test(msg)) || /is not found|not supported for generateContent|no longer available|not available to new users/i.test(msg);

// Never echo anything that looks like an API key (Google keys start with "AIza").
export const sanitize = (text) => String(text || '').replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted key]').replace(/key=[^&\s]+/gi, 'key=[redacted]').slice(0, 400);

const STUDIO = 'https://aistudio.google.com/app/apikey';

// Maps a Gemini HTTP error to { status, code, message, retryable }. Handles both the
// classic format ({error:{code:400,status:"INVALID_ARGUMENT",message}}) and the newer one
// ({error:{code:"authentication"|"quota_exceeded"|…,message}}).
export function classifyGeminiError(httpStatus, data, headersIn) {
  const err = data?.error || {};
  const raw = `${err.status || ''} ${typeof err.code === 'string' ? err.code : ''} ${err.message || ''} ${JSON.stringify(err.details || '')}`;
  const msg = sanitize(err.message || '');
  const retryAfter = (() => {
    const h = Number(headersIn?.get?.('retry-after'));
    if (Number.isFinite(h) && h > 0) return h;
    const d = (err.details || []).find((x) => /RetryInfo/.test(x?.['@type'] || ''))?.retryDelay;
    return d ? Number.parseFloat(d) : null;
  })();
  if (httpStatus === 401 || /authentication|API key not valid|API_KEY_INVALID|API key expired|invalid api key/i.test(raw)) {
    return { status: 502, code: 'AI_BAD_KEY', retryable: false, message: `Google rejected the configured GEMINI_API_KEY (missing, invalid or expired). Create a new key at ${STUDIO}, put it in server/.env and restart the server.` };
  }
  if (/leaked/i.test(raw)) {
    return { status: 502, code: 'AI_KEY_BLOCKED', retryable: false, message: `Google has blocked this API key because it was reported as leaked. Create a new key at ${STUDIO} and replace GEMINI_API_KEY in server/.env.` };
  }
  if (httpStatus === 403) {
    if (/SERVICE_DISABLED|has not been used|is disabled|API has not been enabled/i.test(raw)) {
      return { status: 502, code: 'AI_API_DISABLED', retryable: false, message: 'The Generative Language API is not enabled for this key\'s Google Cloud project. Create the key in Google AI Studio (which enables it automatically) or enable the API for the project.' };
    }
    return { status: 502, code: 'AI_PERMISSION_DENIED', retryable: false, message: `This API key is not allowed to use the Gemini API or this model (${msg || 'permission denied'}).` };
  }
  if (httpStatus === 429) {
    const quota = /quota_exceeded|daily quota|exceeded your current quota|quota exceeded|per day|PerDay/i.test(raw) && !/per.?minute|PerMinute/i.test(raw);
    return quota
      ? { status: 429, code: 'AI_QUOTA_EXCEEDED', retryable: false, message: 'The Gemini quota for this API key is used up (e.g. the free daily limit). Try again after the quota resets, or enable billing / use another key.' }
      : { status: 429, code: 'AI_RATE_LIMITED', retryable: true, retryAfter, message: `Too many AI requests right now (rate limit). Please wait ${retryAfter ? `about ${Math.ceil(retryAfter)} seconds` : 'a minute'} and try again.` };
  }
  if (httpStatus === 400 && /FAILED_PRECONDITION|failed_precondition|location is not supported|billing/i.test(raw)) {
    return { status: 502, code: 'AI_PRECONDITION', retryable: false, message: `Gemini cannot be used with this key right now (${msg || 'precondition failed'}). This usually means the API is not available in your region or the project needs billing.` };
  }
  if (httpStatus === 404) {
    return { status: 502, code: 'AI_MODEL_UNAVAILABLE', retryable: false, message: `The Gemini model "${MODEL()}" is not available to this API key and no alternative Flash model was found. Set GEMINI_MODEL in server/.env to a model listed for your key (run "npm run ai" to see details).` };
  }
  if (httpStatus === 400) {
    return { status: 502, code: 'AI_BAD_REQUEST', retryable: false, message: `Gemini rejected the request as invalid (${msg || 'bad request'}).` };
  }
  const detail = msg ? ` (${msg})` : '';
  if (httpStatus === 503) return { status: 503, code: 'AI_OVERLOADED', retryable: true, retryAfter, message: `The AI service is temporarily overloaded${detail}. Please try again in a moment.` };
  if (httpStatus === 504) return { status: 504, code: 'AI_TIMEOUT', retryable: true, message: 'The AI service did not finish in time. Please try again.' };
  if (httpStatus >= 500) return { status: 502, code: 'AI_SERVICE_ERROR', retryable: true, message: `The AI service had an internal error (${httpStatus}${msg ? `: ${msg}` : ''}). Please try again.` };
  return { status: 502, code: 'AI_ERROR', retryable: false, message: `AI service error (${httpStatus}${msg ? `: ${msg}` : ''}).` };
}

function networkError(err) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return new HttpError(504, `The AI service did not respond within ${Math.round(timeoutMs() / 1000)} seconds. Please try again.`, { code: 'AI_TIMEOUT', retryable: true });
  }
  const c = err?.cause?.code || err?.code || '';
  const reason = /ENOTFOUND|EAI_AGAIN/.test(c) ? 'the server cannot resolve generativelanguage.googleapis.com (no internet / DNS problem)'
    : /ECONNREFUSED/.test(c) ? 'the connection was refused'
      : /ECONNRESET|UND_ERR_SOCKET/.test(c) ? 'the connection was interrupted'
        : /CERT|SSL|TLS/i.test(c) ? 'a TLS/certificate problem (check proxies or antivirus HTTPS scanning)'
          : /ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT/.test(c) ? 'the connection timed out (firewall or proxy?)'
            : 'a network error';
  return new HttpError(502, `Could not reach the AI service: ${reason}.`, { code: 'AI_NETWORK', retryable: true });
}

// Lists the models this API key can use for generateContent (names without "models/").
export async function listModels() {
  let res;
  try {
    res = await fetch(`${BASE()}/models?pageSize=200`, { headers: headers(), signal: AbortSignal.timeout(timeoutMs()) });
  } catch (err) {
    throw networkError(err);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = classifyGeminiError(res.status, data, res.headers);
    throw new HttpError(e.status, e.message, { code: e.code, retryable: e.retryable });
  }
  return (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''));
}

// Picks the best available text model: newest stable "flash" (not lite/image/tts/live).
export async function discoverModel() {
  const names = (await listModels()).filter((n) => /^gemini-[\d.]+-flash$/.test(n));
  const version = (n) => n.match(/gemini-([\d.]+)-/)[1].split('.').map(Number);
  names.sort((a, b) => { const x = version(a), y = version(b); return (y[0] - x[0]) || ((y[1] || 0) - (x[1] || 0)); });
  return names[0] || null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt, retryAfter) => Math.min(8000, (retryAfter ? retryAfter * 1000 : 600 * 2 ** attempt) + Math.random() * 250);

// One HTTP call (no retries). Returns { res, data } or throws a network HttpError.
async function generate(model, body) {
  let res;
  try {
    res = await fetch(`${BASE()}/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs()) });
  } catch (err) {
    throw networkError(err);
  }
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

function record(ok, extra = {}) {
  const at = new Date().toISOString();
  lastResult = ok ? { ok: true, at, model: MODEL() } : { ok: false, at, lastSuccessAt: lastResult?.ok ? lastResult.at : lastResult?.lastSuccessAt, ...extra };
}

async function request(body) {
  if (!geminiEnabled()) throw new HttpError(503, 'The AI assistant is not configured: GEMINI_API_KEY is missing in server/.env. An administrator can add it and restart the server.', { code: 'AI_NOT_CONFIGURED' });
  try {
    const text = await requestWithRetries(body);
    record(true);
    return text;
  } catch (err) {
    record(false, { code: err.details?.code || 'AI_ERROR', message: err.message });
    throw err;
  }
}

async function requestWithRetries(body) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await requestOnce(body);
    } catch (err) {
      const d = err.details || {};
      if (!d.retryable || attempt >= maxRetries() || d.code === 'AI_TIMEOUT') throw err;
      await sleep(backoff(attempt, d.retryAfter));
    }
  }
}

async function requestOnce(body) {
  let { res, data } = await generate(MODEL(), body);
  const msg = data?.error?.message || '';
  if (!res.ok && !discoveredModel && modelUnavailable(res.status, msg)) {
    const alt = await discoverModel().catch(() => null);
    if (alt && alt !== MODEL()) {
      console.warn(`[ai] Model "${MODEL()}" is not available to this API key (${sanitize(msg) || res.status}); using "${alt}". Set GEMINI_MODEL to choose explicitly.`);
      discoveredModel = alt;
      ({ res, data } = await generate(alt, body));
    }
  }
  if (!res.ok) {
    const e = classifyGeminiError(res.status, data, res.headers);
    throw new HttpError(e.status, e.message, { code: e.code, retryable: e.retryable, retryAfter: e.retryAfter });
  }
  const cand = data?.candidates?.[0];
  if (!cand) {
    const reason = data?.promptFeedback?.blockReason;
    throw new HttpError(502, reason ? `The AI service declined this request (${reason}).` : 'The AI service returned an empty response.', { code: reason ? 'AI_BLOCKED' : 'AI_EMPTY', retryable: !reason });
  }
  // Thinking models may return thought-summary parts; only the answer text is used.
  const text = (cand.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
  if (!text.trim() && cand.finishReason === 'MAX_TOKENS') throw new HttpError(502, 'The AI response was cut off before any answer was produced. Please ask a shorter question.', { code: 'AI_TRUNCATED' });
  if (!text.trim() && ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'RECITATION'].includes(cand.finishReason)) throw new HttpError(502, 'The AI service declined to answer this request.', { code: 'AI_BLOCKED' });
  lastUsage = data.usageMetadata || null;
  return text;
}
let lastUsage = null;

// Sends a minimal request to confirm the key and model really work (used by `npm run ai`
// and the faculty "Test connection" action). Returns the model's actual reply.
export async function checkConnection(prompt = 'In one short sentence, confirm that you are working and name one data structure.') {
  const started = Date.now();
  const text = await request({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 1024 } });
  if (!text.trim()) throw new HttpError(502, 'Gemini answered with empty text.', { code: 'AI_EMPTY' });
  return { ok: true, model: MODEL(), reply: text.trim(), sample: text.trim().slice(0, 200), latencyMs: Date.now() - started, usage: lastUsage };
}

async function callJson(prompt, schema, temperature = 0.4) {
  const text = await request({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature, responseMimeType: 'application/json', responseSchema: schema },
  });
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(502, 'The AI service returned a response that was not valid JSON. Please try again.', { code: 'AI_BAD_JSON' });
  }
}

export async function chatCompletion({ system, history, message }) {
  const contents = [...history.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] })), { role: 'user', parts: [{ text: message }] }];
  const text = await request({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { temperature: 0.5, maxOutputTokens: 4096 } });
  if (!text.trim()) throw new HttpError(502, 'The AI service returned an empty answer. Please try again.', { code: 'AI_EMPTY' });
  return text.trim();
}

// ---------------- MCQ drafts ----------------
export async function generateQuestions({ subject, topic, difficulty, count }) {
  const schema = {
    type: 'OBJECT',
    properties: {
      questions: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { questionText: { type: 'STRING' }, options: { type: 'ARRAY', items: { type: 'STRING' } }, correctAnswer: { type: 'INTEGER' }, explanation: { type: 'STRING' } },
          required: ['questionText', 'options', 'correctAnswer', 'explanation'],
        },
      },
    },
    required: ['questions'],
  };
  const prompt = `You are helping a university faculty member draft multiple-choice exam questions.
Subject: ${subject}
Topic: ${topic}
Difficulty: ${difficulty}
Write exactly ${count} distinct, technically accurate MCQs for final-year computer science students.
Each must have exactly 4 options with exactly one correct option. correctAnswer is the 0-based index of the correct option.
Avoid "all of the above"/"none of the above". Keep the explanation to one or two sentences.`;
  const out = await callJson(prompt, schema);
  const valid = (out.questions || []).filter(
    (q) => typeof q.questionText === 'string' && q.questionText.trim() && Array.isArray(q.options) && q.options.length === 4 &&
      q.options.every((o) => typeof o === 'string' && o.trim()) && new Set(q.options.map((o) => o.trim().toLowerCase())).size === 4 &&
      Number.isInteger(q.correctAnswer) && q.correctAnswer >= 0 && q.correctAnswer < 4
  );
  return valid.slice(0, count).map((q) => ({
    type: 'mcq', questionText: q.questionText.trim(), options: q.options.map((o) => o.trim()), correctAnswer: q.correctAnswer,
    explanation: (q.explanation || '').trim(), topic, difficulty, marks: 1,
  }));
}

// ---------------- Coding problem drafts ----------------
const caseSchema = { type: 'OBJECT', properties: { input: { type: 'STRING' }, output: { type: 'STRING' }, explanation: { type: 'STRING' } }, required: ['input', 'output'] };

export async function generateCodingProblem({ topic, difficulty, language }) {
  const schema = {
    type: 'OBJECT',
    properties: {
      title: { type: 'STRING' }, statement: { type: 'STRING' }, inputFormat: { type: 'STRING' }, outputFormat: { type: 'STRING' },
      constraints: { type: 'STRING' }, suggestedDifficulty: { type: 'STRING', enum: ['easy', 'medium', 'hard'] },
      examples: { type: 'ARRAY', items: caseSchema }, hiddenTests: { type: 'ARRAY', items: caseSchema },
      referenceSolution: { type: 'STRING' },
    },
    required: ['title', 'statement', 'inputFormat', 'outputFormat', 'constraints', 'examples', 'hiddenTests', 'referenceSolution', 'suggestedDifficulty'],
  };
  const prompt = `Draft one programming problem for a university coding exam.
Topic: ${topic}
Target difficulty: ${difficulty}
Programs read from standard input and write to standard output.
Return: a short title; a clear statement; input format; output format; constraints; 2 visible examples (with a one-line explanation each); 5 hidden test cases including edge cases; a suggested difficulty; and a complete reference solution in ${language}${language === 'java' ? ' (the class must be named Main)' : ''}.
Every expected output MUST be exactly what the reference solution prints for that input. Keep inputs small. Do not include markdown fences in the solution.`;
  const out = await callJson(prompt, schema, 0.3);
  const cases = (list) => (Array.isArray(list) ? list : []).filter((t) => typeof t?.input === 'string' && typeof t?.output === 'string' && t.output.trim()).slice(0, 20)
    .map((t) => ({ input: t.input, output: t.output, ...(t.explanation ? { explanation: String(t.explanation) } : {}) }));
  const draft = {
    type: 'coding', topic, difficulty: ['easy', 'medium', 'hard'].includes(out.suggestedDifficulty) ? out.suggestedDifficulty : difficulty,
    title: String(out.title || '').trim(), questionText: String(out.statement || '').trim(), inputFormat: String(out.inputFormat || ''),
    outputFormat: String(out.outputFormat || ''), constraints: String(out.constraints || ''), examples: cases(out.examples), hiddenTests: cases(out.hiddenTests),
    languages: [...SUPPORTED_LANGUAGES], starterCode: {}, timeLimitSec: 2, memoryLimitMb: 128, marks: 10,
    referenceSolution: { language, code: String(out.referenceSolution || '').replace(/^```\w*\n?|```$/g, '') },
  };
  if (!draft.title || !draft.questionText || !draft.examples.length || !draft.hiddenTests.length) {
    throw new HttpError(502, 'The AI draft was incomplete (missing title, statement or test cases). Please try again.', { code: 'AI_INVALID_DRAFT' });
  }
  return draft;
}

// ---------------- Code feedback (only when an exam allows it) ----------------
export async function codeFeedback({ question, language, code, errorOutput }) {
  const schema = { type: 'OBJECT', properties: { feedback: { type: 'STRING' }, hints: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['feedback', 'hints'] };
  const prompt = `A student is working on a programming exam problem where hints are permitted. Give brief guidance WITHOUT writing the solution or corrected code. Explain any compiler/runtime error in plain language and give up to 3 short hints. Do not reveal test cases or the final algorithm verbatim.
Problem: ${question.title}
${question.questionText}
Language: ${language}
Student code:
${code}
${errorOutput ? `Latest error/output:\n${errorOutput}` : ''}`;
  const out = await callJson(prompt, schema, 0.3);
  return { feedback: String(out.feedback || ''), hints: (out.hints || []).map(String).slice(0, 3), aiGenerated: true };
}

// ---------------- Narrative summaries ----------------
const summarySchema = {
  type: 'OBJECT',
  properties: { summary: { type: 'STRING' }, keyPoints: { type: 'ARRAY', items: { type: 'STRING' } }, recommendations: { type: 'ARRAY', items: { type: 'STRING' } } },
  required: ['summary', 'keyPoints', 'recommendations'],
};

export async function summarizeStudent(name, analytics) {
  const data = {
    completedExams: analytics.completedExams, averageScore: analytics.averageScore, bestScore: analytics.bestScore,
    accuracy: analytics.accuracy, proctoringEvents: analytics.totalViolations,
    topics: analytics.topicStats.map((t) => ({ topic: t.topic, scorePercent: t.scorePercent, correct: t.correct, total: t.total })),
    history: analytics.history.map((h) => ({ exam: h.examTitle, percentage: h.percentage, accuracy: h.accuracy })),
  };
  const prompt = `Write a short, encouraging, factual performance summary for the student ${name} using ONLY this data (percentages are already computed; do not recompute or invent numbers). Topics under 70% are improvement areas. Proctoring events are review signals, not proof of misconduct — do not accuse the student.
DATA: ${JSON.stringify(data)}
Return: summary (3-4 sentences), keyPoints (3-5 bullets), recommendations (3-5 specific study actions).`;
  return callJson(prompt, summarySchema);
}

export async function summarizeExamReport(report) {
  const data = { exam: report.exam.title, summary: report.summary, topics: report.topicPerformance.map((t) => ({ topic: t.topic, scorePercent: t.scorePercent })), hardestQuestions: [...report.questionStats].sort((a, b) => a.correctRate - b.correctRate).slice(0, 3).map((q) => ({ number: q.number, topic: q.topic, correctRate: q.correctRate })) };
  const prompt = `Write a concise faculty report summary for the examination "${report.exam.title}" using ONLY this data (all numbers are already computed; do not invent figures). Proctoring events are risk signals for human review, not proof of cheating.
DATA: ${JSON.stringify(data)}
Return: summary (3-5 sentences), keyPoints (3-5 bullets), recommendations (3-5 teaching actions).`;
  return callJson(prompt, summarySchema);
}
