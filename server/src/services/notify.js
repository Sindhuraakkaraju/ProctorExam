// In-app notifications (bell menu) and their optional email copies, respecting each user's
// notification preferences. Security and account-status messages are essential and are
// always delivered; the other categories can be switched off by the user.
import { db } from '../db/index.js';
import { newId } from '../util.js';
import { appUrl, queueEmail } from './mailer.js';

export const NOTIFICATION_CATEGORIES = {
  examReminders: { label: 'Exam reminders', essential: false, default: true, roles: ['student'] },
  results: { label: 'Examination results', essential: false, default: true, roles: ['student'] },
  reportEmails: { label: 'PDF result report by email', essential: false, default: true, roles: ['student'] },
  facultyRegistration: { label: 'Faculty registration decisions', essential: true, default: true, roles: ['admin', 'management'] },
  pendingFaculty: { label: 'New faculty registrations to review', essential: false, default: true, roles: ['management'] },
  security: { label: 'Account security alerts', essential: true, default: true, roles: ['student', 'admin', 'management'] },
  announcements: { label: 'Management announcements', essential: false, default: true, roles: ['student', 'admin', 'management'] },
};

export function prefsFor(user) {
  const saved = user?.notificationPrefs && typeof user.notificationPrefs === 'object' ? user.notificationPrefs : {};
  const out = {};
  for (const [k, c] of Object.entries(NOTIFICATION_CATEGORIES)) {
    if (!c.roles.includes(user?.role)) continue;
    out[k] = c.essential ? true : saved[k] !== undefined ? Boolean(saved[k]) : c.default;
  }
  return out;
}
export const wants = (user, category) => {
  const c = NOTIFICATION_CATEGORIES[category];
  if (!c) return true;
  if (c.essential) return true;
  return prefsFor(user)[category] !== false;
};

// notify(user, { category, type, title, body, link, email: true|false })
export async function notify(user, { category, type, title, body = '', link = null, email = false, button = null }) {
  if (!user || !wants(user, category)) return;
  await db().insert('notifications', { _id: newId(), userId: user._id, type: type || category, title, body, link, readAt: null, createdAt: new Date().toISOString() });
  if (email && user.email) {
    await queueEmail({ userId: user._id, kind: type || category, to: user.email, subject: title, paragraphs: [`Hello ${user.name},`, ...String(body).split('\n').filter(Boolean)], button: button || (link ? { label: 'Open ProctorExam', url: `${appUrl()}${link}` } : null) });
  }
}

export async function notifyManagement(payload) {
  const managers = (await db().find('users', { role: 'management' })).filter((u) => !u.status || u.status === 'active');
  for (const m of managers) await notify(m, payload);
}
