// In-app AI assistant (Gemini, server-side only).
// Privacy/security rules:
//  - History is stored per user in the "chats" collection and only ever read for req.user.
//  - Context sent to Gemini is limited to the CURRENT user's own aggregate analytics
//    (students) or anonymised aggregate statistics (faculty). No passwords, tokens,
//    other students' names or records, answer keys or hidden test cases are sent.
//  - While a student has a live attempt, the assistant follows that exam's policy:
//    "disabled" (default) refuses entirely; "concepts" allows conceptual help only.
import { Router } from 'express';
import { db } from '../db/index.js';
import { SUBMIT_GRACE_SECONDS, examSettings } from '../constants.js';
import { HttpError, bad, str } from '../util.js';
import { overview, studentAnalytics } from '../services/analytics.js';
import { chatCompletion, geminiStatus } from '../services/gemini.js';
import { loadScope } from '../services/access.js';

const router = Router();
const MAX_STORED = 40;
const CONTEXT_TURNS = 12; // recent messages sent to Gemini as conversation context
const CONTEXT_CHARS = 16000; // …but never more than this many characters in total
const MAX_MESSAGE = 4000;

// The most recent turns that fit the character budget (oldest dropped first), starting with
// a user turn so the conversation alternates correctly.
export function contextHistory(messages) {
  const out = [];
  let size = 0;
  for (const m of messages.slice(-CONTEXT_TURNS).reverse()) {
    if (!m || typeof m.text !== 'string') continue;
    size += m.text.length;
    if (size > CONTEXT_CHARS) break;
    out.unshift({ role: m.role === 'assistant' ? 'assistant' : 'user', text: m.text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

// Returns the live attempt (if any) and its AI policy for a student.
export async function liveExamPolicy(user) {
  if (user.role !== 'student') return null;
  const open = await db().find('attempts', { studentId: user._id, status: 'in_progress' });
  const live = open.find((a) => Date.now() <= new Date(a.expiresAt).getTime() + SUBMIT_GRACE_SECONDS * 1000);
  if (!live) return null;
  const exam = await db().findOne('exams', { _id: live.examId });
  return { attemptId: live._id, examTitle: live.examTitle, policy: examSettings(exam).aiAssistance };
}

async function contextFor(user, live) {
  const lines = [];
  if (user.role === 'student') {
    lines.push('The user is a STUDENT.');
    if (!live) {
      const a = await studentAnalytics(user._id);
      if (a.completedExams) {
        lines.push(`Their own verified results (computed by the platform): ${a.completedExams} completed exam(s), average ${a.averageScore}%, best ${a.bestScore}%, accuracy ${a.accuracy}%.`);
        if (a.weaknesses.length) lines.push(`Improvement areas (<70%): ${a.weaknesses.map((t) => `${t.topic} ${t.scorePercent}%`).join(', ')}.`);
        if (a.strengths.length) lines.push(`Strengths: ${a.strengths.slice(0, 6).map((t) => `${t.topic} ${t.scorePercent}%`).join(', ')}.`);
      } else lines.push('They have not completed any exams yet.');
    }
  } else {
    const o = await overview(await loadScope(user)); // only aggregates the faculty member may see
    lines.push('The user is a FACULTY member / administrator.');
    lines.push(`Platform aggregates: ${o.totals.exams} exams (${o.totals.publishedExams} published), ${o.totals.candidates} candidates, ${o.totals.completedAttempts} completed attempts, average score ${o.totals.averageScore}%, ${o.totals.violations} proctoring events, ${o.totals.flaggedAttempts} attempts flagged for review.`);
  }
  return lines.join('\n');
}

function systemPrompt(user, ctx, live) {
  const scope = user.role === 'student'
    ? `You help students with: programming in Java, Python and JavaScript (concepts, syntax, debugging, explaining compiler and runtime errors), data structures and algorithms, core computer-science subjects (DBMS, operating systems, networks, OOP), how to use this platform, and interpreting their OWN performance analytics given below.`
    : `You help faculty with: designing examinations, writing good MCQs and coding problems with test cases, configuring proctoring and escalation settings, interpreting reports and analytics, and programming/CS concepts.`;
  return `You are the ProctorExam assistant inside an online examination platform.
${scope}
Platform features: students take timed exams with MCQ and coding questions, browser-level and camera-based proctoring (events are review signals, never proof of cheating), results, topic analytics with a 70% weak-topic threshold, and recommendations. Faculty create exams and questions (AI drafts must be reviewed), review results, coding submissions, proctoring logs and flagged attempts, and export reports.
Rules:
- Be concise, accurate and friendly. Use short paragraphs and markdown code blocks for code.
- Marks and results are computed deterministically by the platform. Never claim to change, predict or decide official marks.
- Never reveal or guess answer keys, hidden test cases or another person's data. You only know the context below.
- If unsure, say so. Label suggestions as suggestions.
${live ? `- IMPORTANT: The student is currently taking the exam "${live.examTitle}". This exam allows conceptual help only. Do NOT solve, outline or give code for exam questions, and refuse requests that look like an exam question. Only explain general concepts or how to use the platform.` : ''}
Context:
${ctx}
Current page: ${str(user.page, 80) || 'unknown'}`;
}

async function loadChat(userId) {
  return (await db().findOne('chats', { _id: userId })) || { _id: userId, messages: [] };
}

router.get('/', async (req, res) => {
  const [chat, live] = await Promise.all([loadChat(req.user._id), liveExamPolicy(req.user)]);
  res.json({ messages: chat.messages, ai: geminiStatus(), restricted: live && live.policy === 'disabled' ? { examTitle: live.examTitle } : null, conceptsOnly: live?.policy === 'concepts' });
});

router.post('/', async (req, res) => {
  if (typeof req.body?.message !== 'string') throw bad('The request must include a text "message".', { code: 'CHAT_BAD_REQUEST' });
  if (req.body.message.length > MAX_MESSAGE) throw bad(`Your message is too long (maximum ${MAX_MESSAGE} characters).`, { code: 'CHAT_TOO_LONG' });
  const message = req.body.message.trim();
  if (!message) throw bad('Type a message first', { code: 'CHAT_EMPTY' });
  const live = await liveExamPolicy(req.user);
  if (live && live.policy === 'disabled') {
    throw new HttpError(403, `The assistant is disabled while you are taking "${live.examTitle}". It will be available again after you submit.`, { code: 'EXAM_RESTRICTED' });
  }
  const chat = await loadChat(req.user._id);
  const ctx = await contextFor(req.user, live);
  const reply = await chatCompletion({
    system: systemPrompt({ ...req.user, page: req.body?.page }, ctx, live),
    history: contextHistory(chat.messages),
    message,
  });
  const now = new Date().toISOString();
  const messages = [...chat.messages, { role: 'user', text: message, at: now }, { role: 'assistant', text: reply, at: now, aiGenerated: true }].slice(-MAX_STORED);
  if (await db().findOne('chats', { _id: req.user._id })) await db().update('chats', req.user._id, { messages, updatedAt: now });
  else await db().insert('chats', { _id: req.user._id, userId: req.user._id, messages, updatedAt: now });
  res.json({ reply: { role: 'assistant', text: reply, at: now, aiGenerated: true }, model: geminiStatus().model, conceptsOnly: live?.policy === 'concepts' });
});

router.delete('/', async (req, res) => {
  await db().remove('chats', req.user._id);
  res.json({ ok: true });
});

export default router;
