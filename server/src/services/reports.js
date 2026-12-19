// Individual examination report (PDF) and its delivery by email.
//
// Flow: an attempt is submitted (manually, by the timer or automatically after the
// violation limit) → the background job finds submitted attempts without a delivery row,
// creates ONE row per attempt (unique attempt_id: a report is never emailed twice), builds
// the PDF from the saved result and emails it to the student's registered address.
// Statuses: pending → sent | failed (retried 1, 5, 15, 60 min, 3 h; failed after 6 tries,
// or at once for permanent errors). "skipped": no email address, or the student turned
// report emails off. Faculty can resend failed reports. Submissions are never delayed.
import PDFDocument from 'pdfkit';
import { db } from '../db/index.js';
import { newId } from '../util.js';
import { VIOLATION_TYPES, isQualifying } from '../constants.js';
import { emailConfig, failurePatch, kick, layoutHtml, registerJob, sendMail } from './mailer.js';
import { wants } from './notify.js';

const SINCE_KEY = 'report-emails-since';

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: process.env.REPORT_TIME_ZONE || 'Asia/Kolkata' }) : '—');
const fmtDuration = (s) => (Number.isFinite(s) ? `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, '0')} s` : '—');
const SUBMIT = { manual: 'Submitted by the student', exit: 'Submitted when the student left the exam', timeout: 'Submitted automatically when time ran out', violation_threshold: 'Submitted automatically after the proctoring violation limit' };
const REVIEW = { pending: 'Pending faculty review', no_concern: 'Reviewed — no concern', concern_noted: 'Reviewed — concern noted' };

export async function reportData(attempt) {
  const [exam, student, events] = await Promise.all([
    db().findOne('exams', { _id: attempt.examId }),
    db().findOne('users', { _id: attempt.studentId }),
    db().find('violations', { attemptId: attempt._id }, { sort: { timestamp: 1 } }),
  ]);
  const byType = {};
  for (const v of events) {
    if (v.counted === false || VIOLATION_TYPES[v.type]?.severity === 'info') continue;
    const k = VIOLATION_TYPES[v.type]?.label || v.type;
    byType[k] = (byType[k] || 0) + 1;
  }
  return { exam, student, byType, qualifying: events.filter((v) => v.counted !== false && (v.qualifying ?? isQualifying(v.type))).length, facultyPresent: events.filter((v) => v.type === 'FACULTY_PRESENT').length };
}

// Builds the PDF in memory and returns a Buffer.
export async function buildReportPdf(attempt) {
  const { exam, student, byType, qualifying, facultyPresent } = await reportData(attempt);
  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `Examination report — ${attempt.examTitle}`, Author: 'ProctorExam' } });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', resolve));
  const navy = '#0d1b3e';
  const muted = '#5b6880';
  const W = doc.page.width - 96;

  doc.rect(0, 0, doc.page.width, 92).fill(navy);
  doc.fill('#ffffff').font('Helvetica-Bold').fontSize(20).text('ProctorExam', 48, 28);
  doc.font('Helvetica').fontSize(11).fill('#c9d3ea').text('Individual examination report', 48, 54);
  doc.fill(navy).moveDown(3);
  doc.y = 116;

  const row = (label, value, y) => {
    doc.font('Helvetica').fontSize(10).fill(muted).text(label, 48, y, { width: 170 });
    doc.font('Helvetica-Bold').fontSize(10.5).fill('#17233a').text(String(value ?? '—'), 220, y, { width: W - 172 });
  };
  const section = (title) => {
    doc.moveDown(0.8);
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(12.5).fill(navy).text(title, 48, y);
    doc.moveTo(48, doc.y + 3).lineTo(48 + W, doc.y + 3).lineWidth(0.7).strokeColor('#dfe4ee').stroke();
    doc.moveDown(0.6);
  };
  const rows = (pairs) => { for (const [l, v] of pairs) { const y = doc.y; row(l, v, y); doc.y = Math.max(doc.y, y + 17); } };

  section('Candidate');
  rows([
    ['Student name', attempt.studentName || student?.name],
    ['Registration number', attempt.studentCode || student?.studentId],
    ['Department / section', [attempt.departmentName, attempt.sectionName].filter(Boolean).join(' / ') || '—'],
    ['Batch', attempt.batchLabel || '—'],
  ]);
  section('Examination');
  rows([
    ['Exam title', attempt.examTitle],
    ['Subject', attempt.subject || exam?.subject || '—'],
    ['Examination date', fmtDate(attempt.startedAt)],
    ['Submitted', fmtDate(attempt.submittedAt)],
    ['Submission', SUBMIT[attempt.submitReason] || attempt.submitReason || '—'],
    ['Time taken', fmtDuration(attempt.timeTaken)],
  ]);
  section('Result');
  const passMark = Number.isFinite(exam?.passPercentage) && exam.passPercentage > 0 ? exam.passPercentage : null;
  rows([
    ['Total marks', attempt.totalMarks],
    ['Marks obtained', attempt.score],
    ['Percentage', `${attempt.percentage ?? 0} %`],
    ['Correct answers', attempt.correctCount ?? 0],
    ['Incorrect answers', attempt.incorrectCount ?? 0],
    ['Unanswered', attempt.unansweredCount ?? 0],
    ['Accuracy', attempt.accuracy !== undefined && attempt.accuracy !== null ? `${attempt.accuracy} %` : '—'],
    ...(passMark ? [['Result', `${attempt.passed ? 'PASS' : 'FAIL'} (pass mark ${passMark} %)`]] : []),
  ]);
  section('Proctoring summary');
  const types = Object.entries(byType);
  rows([
    ['Recorded events', types.reduce((s, [, n]) => s + n, 0)],
    ['Counted towards auto-submission', `${qualifying}${attempt.autoSubmitAt ? ` of ${attempt.autoSubmitAt} allowed` : ''}`],
    ...types.map(([k, n]) => [`  ${k}`, n]),
    ...(facultyPresent ? [['Authorized faculty present', `${facultyPresent} time(s) — not counted as a violation`]] : []),
    ['Review status', attempt.flagged ? REVIEW[attempt.review?.status || 'pending'] || attempt.review?.status : 'Not flagged for review'],
  ]);
  doc.moveDown(1.5);
  doc.font('Helvetica').fontSize(8.5).fill(muted).text('Proctoring events are automated signals recorded during the exam (browser activity and camera checks of the visible frame) and are reviewed by faculty. They are not by themselves proof of misconduct. This report was generated automatically from the saved result.', 48, doc.y, { width: W });
  doc.text(`Generated ${fmtDate(new Date().toISOString())} · Attempt ${attempt._id}`, 48, doc.y + 6, { width: W });
  doc.end();
  await done;
  return Buffer.concat(chunks);
}

export const reportFileName = (a) => `ProctorExam-report-${String(a.studentCode || 'student').replace(/[^A-Za-z0-9_-]/g, '')}-${String(a.examTitle || 'exam').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50)}.pdf`;

// Attempts submitted after report emails were introduced on this database get a delivery row.
async function reportsSince() {
  const m = await db().findOne('meta', { _id: SINCE_KEY });
  if (m) return m.since;
  const since = new Date().toISOString();
  await db().insert('meta', { _id: SINCE_KEY, since });
  return since;
}

export async function ensureDeliveries({ limit = 200 } = {}) {
  const since = await reportsSince();
  const recent = await db().find('attempts', { status: 'submitted', submittedAt: { $gte: since } }, { sort: { submittedAt: 1 }, limit: 2000 });
  if (!recent.length) return 0;
  const have = new Set((await db().find('reportDeliveries', { attemptId: { $in: recent.map((a) => a._id) } })).map((r) => r.attemptId));
  let n = 0;
  for (const a of recent) {
    if (have.has(a._id) || n >= limit) continue;
    const student = await db().findOne('users', { _id: a.studentId });
    const now = new Date().toISOString();
    const skip = !student?.email ? 'No email address on the account' : !wants(student, 'reportEmails') ? 'The student turned report emails off' : null;
    try {
      await db().insert('reportDeliveries', {
        _id: newId(), attemptId: a._id, studentId: a.studentId, examId: a.examId, studentName: a.studentName || student?.name, examTitle: a.examTitle,
        departmentId: a.departmentId || null, sectionId: a.sectionId || null, toEmail: student?.email || null,
        status: skip ? 'skipped' : 'pending', attempts: 0, lastError: skip, nextAttemptAt: skip ? null : now, sentAt: null, messageId: null, createdAt: now, updatedAt: now,
      });
      n += 1;
    } catch (err) {
      if (!(err?.duplicateKey || err?.code === 'ER_DUP_ENTRY')) throw err; // created concurrently: fine
    }
  }
  return n;
}

export async function sendReport(row) {
  const attempt = await db().findOne('attempts', { _id: row.attemptId });
  if (!attempt) throw new Error('Attempt no longer exists');
  const pdf = await buildReportPdf(attempt);
  const subject = `Your examination report: ${attempt.examTitle}`;
  const paragraphs = [
    `Hello ${attempt.studentName || 'student'},`,
    `Your result for "${attempt.examTitle}" is ready: ${attempt.score} / ${attempt.totalMarks} marks (${attempt.percentage} %).`,
    'The full report is attached as a PDF. You can also see it under Results in ProctorExam.',
  ];
  return sendMail({ to: row.toEmail, subject, text: paragraphs.join('\n\n'), html: layoutHtml({ title: subject, paragraphs }), attachments: [{ filename: reportFileName(attempt), content: pdf, contentType: 'application/pdf' }] });
}

export async function processReports({ limit = 10 } = {}) {
  const out = { sent: 0, failed: 0, waiting: 0, created: await ensureDeliveries() };
  if (!emailConfig().configured) return out;
  const due = await db().find('reportDeliveries', { status: 'pending', nextAttemptAt: { $lte: new Date().toISOString() } }, { sort: { createdAt: 1 }, limit });
  for (const r of due) {
    // Claim the row (another server process may be running the same job).
    const fresh = await db().findOne('reportDeliveries', { _id: r._id });
    if (fresh.status !== 'pending') continue;
    try {
      const messageId = await sendReport(fresh);
      await db().update('reportDeliveries', r._id, { status: 'sent', sentAt: new Date().toISOString(), messageId, attempts: (fresh.attempts || 0) + 1, lastError: null, nextAttemptAt: null, updatedAt: new Date().toISOString() });
      out.sent += 1;
    } catch (err) {
      const patch = failurePatch(fresh, err);
      await db().update('reportDeliveries', r._id, { ...patch, updatedAt: new Date().toISOString() });
      if (patch.status === 'failed') out.failed += 1; else out.waiting += 1;
    }
  }
  return out;
}

// Resend (faculty): back to pending with a fresh retry budget. Creates the row if missing.
export async function requeueReport(attempt) {
  const student = await db().findOne('users', { _id: attempt.studentId });
  const now = new Date().toISOString();
  const row = await db().findOne('reportDeliveries', { attemptId: attempt._id });
  const patch = { status: student?.email ? 'pending' : 'skipped', toEmail: student?.email || null, attempts: 0, lastError: student?.email ? null : 'No email address on the account', nextAttemptAt: now, updatedAt: now };
  const saved = row ? await db().update('reportDeliveries', row._id, patch)
    : await db().insert('reportDeliveries', { _id: newId(), attemptId: attempt._id, studentId: attempt.studentId, examId: attempt.examId, studentName: attempt.studentName, examTitle: attempt.examTitle, departmentId: attempt.departmentId || null, sectionId: attempt.sectionId || null, sentAt: null, messageId: null, createdAt: now, ...patch });
  kick();
  return saved;
}

registerJob(() => processReports());
