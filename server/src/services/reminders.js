// Exam reminders: about one hour before a published exam's scheduled start, every active
// student gets an in-app reminder (and an email copy if they keep "Exam reminders" on).
// Each exam is reminded once (marker in app_meta).
import { db } from '../db/index.js';
import { accountStatus } from './users.js';
import { examInStudentDepartment } from './studentAccess.js';
import { notify, wants } from './notify.js';
import { registerJob } from './mailer.js';

const LEAD_MS = 60 * 60 * 1000;

export async function sendExamReminders(now = Date.now()) {
  const exams = (await db().find('exams', { status: 'published' })).filter((e) => {
    if (!e.scheduledAt) return false;
    const t = new Date(e.scheduledAt).getTime();
    return t > now && t - now <= LEAD_MS;
  });
  let sent = 0;
  for (const e of exams) {
    const key = `exam-reminder:${e._id}:${e.scheduledAt}`;
    if (await db().findOne('meta', { _id: key })) continue;
    await db().insert('meta', { _id: key, at: new Date(now).toISOString() });
    // only students who can see the exam (its department; every student for exams not linked to a department)
    const students = (await db().find('users', { role: 'student' })).filter((u) => accountStatus(u) === 'active' && wants(u, 'examReminders') && examInStudentDepartment(e, u));
    const when = new Date(e.scheduledAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: process.env.REPORT_TIME_ZONE || 'Asia/Kolkata' });
    for (const u of students) {
      await notify(u, { category: 'examReminders', type: 'exam-reminder', title: `Exam starting soon: ${e.title}`, body: `"${e.title}" opens at ${when} (${e.duration} minutes). Run the system check before you start.`, link: '/student/exams', email: true });
      sent += 1;
    }
  }
  return sent;
}

registerJob(() => sendExamReminders());
