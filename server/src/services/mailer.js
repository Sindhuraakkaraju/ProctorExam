// Outgoing email: SMTP (nodemailer) configured ONLY through server environment variables.
//   SMTP_HOST, SMTP_PORT (587), SMTP_SECURE (true for port 465), SMTP_USER, SMTP_PASS,
//   MAIL_FROM ("ProctorExam <no-reply@college.edu>"), APP_URL (links in emails)
// Credentials never leave the server: no API returns them and they are never logged.
//
// Every message goes through a database queue (email_messages / report_deliveries), so
// sending never blocks a request, survives restarts, and is retried on temporary failures
// (1, 5, 15, 60 min, then 3 h; failed after 6 attempts). Without SMTP_HOST, messages stay
// "pending" and are sent once email is configured — nothing pretends to have been sent.
import nodemailer from 'nodemailer';
import { db } from '../db/index.js';
import { newId } from '../util.js';

export const MAX_ATTEMPTS = 6;
const BACKOFF_MIN = [1, 5, 15, 60, 180];

let transport = null;
let transportKey = '';

export function emailConfig() {
  const host = (process.env.SMTP_HOST || '').trim();
  return {
    configured: Boolean(host),
    host,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    from: process.env.MAIL_FROM || (process.env.SMTP_USER ? `ProctorExam <${process.env.SMTP_USER}>` : 'ProctorExam <no-reply@localhost>'),
  };
}

// Safe description for status pages (never the password).
export function emailStatus() {
  const c = emailConfig();
  return { configured: c.configured, host: c.configured ? c.host : null, port: c.configured ? c.port : null, from: c.configured ? c.from : null };
}

export const appUrl = () => (process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '');

function getTransport() {
  const c = emailConfig();
  if (!c.configured) return null;
  const key = `${c.host}|${c.port}|${c.secure}|${c.user}`;
  if (!transport || key !== transportKey) {
    transport = nodemailer.createTransport({
      host: c.host,
      port: c.port,
      secure: c.secure,
      auth: c.user ? { user: c.user, pass: process.env.SMTP_PASS || '' } : undefined,
      tls: process.env.SMTP_TLS_REJECT_UNAUTHORIZED === 'false' ? { rejectUnauthorized: false } : undefined,
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000,
    });
    transportKey = key;
  }
  return transport;
}

// Permanent errors (bad address, auth refused) are not retried; network errors are.
const permanent = (err) => (err?.responseCode >= 500 && err?.responseCode < 600 && err.responseCode !== 554) || err?.code === 'EAUTH' || err?.code === 'EENVELOPE';
export const nextAttempt = (attempts) => new Date(Date.now() + (BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] || 180) * 60000).toISOString();

export async function sendMail({ to, subject, text, html, attachments }) {
  const t = getTransport();
  if (!t) { const e = new Error('Email is not configured (SMTP_HOST is not set in server/.env)'); e.notConfigured = true; throw e; }
  const info = await t.sendMail({ from: emailConfig().from, to, subject, text, html, attachments });
  return info.messageId || null;
}

// Classifies a send result into the fields stored on a queue row.
export function failurePatch(row, err) {
  const attempts = (row.attempts || 0) + 1;
  const giveUp = permanent(err) || attempts >= MAX_ATTEMPTS;
  return {
    status: giveUp ? 'failed' : 'pending',
    attempts,
    lastError: String(err?.message || err).replace(/\s+/g, ' ').slice(0, 480),
    nextAttemptAt: giveUp ? null : nextAttempt(attempts),
  };
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Simple branded HTML around plain paragraphs (and one optional button).
export function layoutHtml({ title, paragraphs = [], button }) {
  return `<!doctype html><html><body style="margin:0;background:#f3f5fb;font-family:Segoe UI,Arial,sans-serif;color:#1b2540">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:12px;border:1px solid #e3e7f1" cellpadding="0" cellspacing="0">
<tr><td style="background:#0d1b3e;color:#fff;padding:18px 24px;border-radius:12px 12px 0 0;font-weight:700;font-size:17px">ProctorExam</td></tr>
<tr><td style="padding:24px"><h1 style="font-size:19px;margin:0 0 14px;color:#0d1b3e">${esc(title)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 12px;line-height:1.55;font-size:14px">${esc(p)}</p>`).join('')}
${button ? `<p style="margin:20px 0 6px"><a href="${esc(button.url)}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:14px;display:inline-block">${esc(button.label)}</a></p>` : ''}
</td></tr><tr><td style="padding:14px 24px;color:#7a849c;font-size:12px;border-top:1px solid #eef0f6">This is an automated message from your institution's ProctorExam server.</td></tr>
</table></td></tr></table></body></html>`;
}

// Queues a transactional email. Returns the queue row (or null when there is no address).
export async function queueEmail({ userId = null, kind, to, subject, paragraphs = [], button = null }) {
  if (!to) return null;
  const text = [...paragraphs, button ? `${button.label}: ${button.url}` : ''].filter(Boolean).join('\n\n');
  const row = {
    _id: newId(), userId, kind, toEmail: to, subject,
    text, html: layoutHtml({ title: subject, paragraphs, button }),
    status: 'pending', attempts: 0, lastError: null, nextAttemptAt: new Date().toISOString(), sentAt: null, messageId: null,
    createdAt: new Date().toISOString(),
  };
  await db().insert('emailMessages', row);
  kick();
  return row;
}

// Sends due transactional emails. Returns { sent, failed, waiting }.
export async function processEmailQueue({ limit = 20 } = {}) {
  const out = { sent: 0, failed: 0, waiting: 0 };
  if (!emailConfig().configured) return out;
  const now = new Date().toISOString();
  const due = (await db().find('emailMessages', { status: 'pending', nextAttemptAt: { $lte: now } }, { sort: { createdAt: 1 }, limit }));
  for (const m of due) {
    try {
      const messageId = await sendMail({ to: m.toEmail, subject: m.subject, text: m.text, html: m.html });
      await db().update('emailMessages', m._id, { status: 'sent', sentAt: new Date().toISOString(), messageId, attempts: (m.attempts || 0) + 1, lastError: null, nextAttemptAt: null });
      out.sent += 1;
    } catch (err) {
      const patch = failurePatch(m, err);
      await db().update('emailMessages', m._id, patch);
      if (patch.status === 'failed') out.failed += 1; else out.waiting += 1;
    }
  }
  return out;
}

// ---- background worker (started by index.js; tests call the process functions directly) ----
const jobs = [];
let timer = null;
let running = false;
let kickTimer = null;
export function registerJob(fn) { jobs.push(fn); }
async function runJobs() {
  if (running) return;
  running = true;
  try {
    for (const j of jobs) {
      try { await j(); } catch (err) { console.error(`[mail] background job failed: ${err.message}`); }
    }
  } finally { running = false; }
}
export function startMailWorker(intervalMs = 30000) {
  if (timer) return;
  timer = setInterval(runJobs, intervalMs);
  timer.unref();
  setTimeout(runJobs, 2000).unref();
  const c = emailConfig();
  console.log(c.configured ? `[mail] Email delivery enabled via ${c.host}:${c.port}` : '[mail] Email is not configured (SMTP_HOST not set): report and notification emails will wait in the queue as "pending".');
}
export function stopMailWorker() { clearInterval(timer); timer = null; }
// Run the queue soon after something was queued (no-op unless the worker is running).
export function kick() {
  if (!timer || kickTimer) return;
  kickTimer = setTimeout(() => { kickTimer = null; runJobs(); }, 500);
  kickTimer.unref();
}
