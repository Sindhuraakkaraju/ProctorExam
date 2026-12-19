// Management role, demo accounts, profile & settings, password change / reset, sessions,
// PDF report emails (delivered to a real SMTP server running inside the test), analytics
// permissions and the audit log.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
import { MANAGEMENT, TEST_PHOTO, facultyFields, startApp } from './helpers.js';

let t, smtp, mails = [];
const login = (identifier, password, portal) => t.api('POST', '/api/auth/login', { body: { identifier, password, portal } });
const tok = async (...a) => (await login(...a)).body.token;

before(async () => {
  smtp = new SMTPServer({ authOptional: true, disabledCommands: ['STARTTLS'], logger: false, onData(stream, _s, cb) { simpleParser(stream).then((m) => { mails.push(m); cb(); }).catch(cb); } });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  t = await startApp({ env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.server.address().port), MAIL_FROM: 'ProctorExam <noreply@test.local>', APP_URL: 'http://app.test' } });
});
after(async () => { await t.stop(); smtp.close(); for (const k of ['SMTP_HOST', 'SMTP_PORT', 'MAIL_FROM', 'APP_URL']) delete process.env[k]; });

test('the three demo accounts sign in on their own portal only; demo accounts are refused in production', async () => {
  for (const [id, pw, portal, role] of [['demo_student', 'Student@123', 'student', 'student'], ['demo_faculty', 'Faculty@123', 'faculty', 'admin'], ['management', 'Management@123', 'management', 'management']]) {
    const r = await login(id, pw, portal);
    assert.equal(r.status, 200, id);
    assert.equal(r.body.user.role, role);
    assert.equal(r.body.user.demo, true, 'clearly labelled as demo');
  }
  assert.equal((await login('management', 'Management@123', 'faculty')).body.details.code, 'WRONG_PORTAL');
  assert.equal((await login('demo_faculty', 'Faculty@123', 'management')).status, 403);
  const token = await tok('demo_student', 'Student@123');
  process.env.NODE_ENV = 'production';
  try {
    assert.equal((await login('demo_student', 'Student@123')).body.details.code, 'DEMO_DISABLED');
    assert.equal((await t.api('GET', '/api/auth/me', { token })).status, 403, 'an existing demo session stops working too');
    assert.equal((await t.api('GET', '/api/health')).body.demoAccounts, false);
  } finally { delete process.env.NODE_ENV; }
  assert.equal((await t.api('GET', '/api/auth/me', { token })).status, 200);
});

test('registration can never create management; management APIs are management-only', async () => {
  const s = (await t.api('GET', '/api/academic/structure')).body;
  const bad = await t.api('POST', '/api/auth/register', { body: { accountType: 'management', role: 'management', name: 'Evil Boss', email: 'boss@x.org', mobileCountry: 'IN', mobileNumber: '9123400001', password: 'Strong#2026', confirmPassword: 'Strong#2026', departmentId: s.departments[0]._id } });
  assert.equal(bad.status, 400);
  const fac = await t.api('POST', '/api/auth/register', { body: { accountType: 'teacher', role: 'management', status: 'active', name: 'Sneaky Teacher', email: 'sneaky@college.edu', mobileCountry: 'IN', mobileNumber: '9123400002', password: 'Strong#2026', confirmPassword: 'Strong#2026', departmentId: s.departments[0]._id, ...facultyFields() } });
  assert.equal(fac.status, 201);
  assert.equal(fac.body.user.role, 'admin');
  assert.equal(fac.body.user.status, 'pending');
  const noPhoto = await t.api('POST', '/api/auth/register', { body: { accountType: 'teacher', name: 'No Photo', email: 'nophoto@college.edu', mobileCountry: 'IN', mobileNumber: '9123400003', password: 'Strong#2026', confirmPassword: 'Strong#2026', departmentId: s.departments[0]._id, ...facultyFields(), photo: 'data:image/jpeg;base64,AAAA' } });
  assert.equal(noPhoto.status, 400);
  assert.ok(noPhoto.body.details.fields.photo, 'a fake image is rejected');
  const st = await tok('demo_student', 'Student@123');
  const fa = await tok('demo_faculty', 'Faculty@123');
  const mg = await tok(MANAGEMENT.identifier, MANAGEMENT.password);
  for (const url of ['/api/management/overview', '/api/management/faculty', '/api/management/audit', '/api/management/requests', '/api/management/email', '/api/insights/management.pdf']) {
    assert.equal((await t.api('GET', url, { token: st })).status, 403, `student → ${url}`);
    assert.equal((await t.api('GET', url, { token: fa })).status, 403, `faculty → ${url}`);
    assert.equal((await t.api('GET', url, { token: mg })).status === 200, true, `management → ${url}`);
  }
  // management sees the registration photo; a student cannot
  assert.equal((await fetch(`${t.base}/api/profile/photo/${fac.body.user._id}`, { headers: { Authorization: `Bearer ${mg}` } })).headers.get('content-type'), 'image/jpeg');
  assert.equal((await t.api('GET', `/api/profile/photo/${fac.body.user._id}`, { token: st })).status, 404);
  // approval emails the applicant
  mails = [];
  const ok = await t.api('PATCH', `/api/management/faculty/${fac.body.user._id}`, { token: mg, body: { action: 'approve', accessScope: 'assigned', assignments: [{ departmentId: s.departments[0]._id }] } });
  assert.equal(ok.status, 200);
  const { processEmailQueue } = await import('../src/services/mailer.js');
  assert.equal((await processEmailQueue()).sent >= 1, true);
  assert.ok(mails.some((m) => m.to.text === 'sneaky@college.edu' && /approved/i.test(m.subject)), 'approval email delivered over SMTP');
  // faculty can sign in with the employee ID
  assert.equal((await login(fac.body.user.employeeId.toLowerCase(), 'Strong#2026', 'faculty')).status, 200);
  // revoke removes all data access
  const rv = await t.api('PATCH', `/api/management/faculty/${fac.body.user._id}`, { token: mg, body: { action: 'revoke', note: 'Left the department' } });
  assert.equal(rv.body.access.accessScope, 'assigned');
  assert.equal(rv.body.access.assignments.length, 0);
});

test('rejected faculty can correct and resubmit; management is notified', async () => {
  const s = (await t.api('GET', '/api/academic/structure')).body;
  const r = await t.api('POST', '/api/auth/register', { body: { accountType: 'teacher', name: 'Retry Teacher', email: 'retry@college.edu', mobileCountry: 'IN', mobileNumber: '9123400009', password: 'Strong#2026', confirmPassword: 'Strong#2026', departmentId: s.departments[0]._id, ...facultyFields() } });
  const mg = await tok(MANAGEMENT.identifier, MANAGEMENT.password);
  await t.api('PATCH', `/api/management/faculty/${r.body.user._id}`, { token: mg, body: { action: 'reject', note: 'Photo unclear' } });
  const l = await login('retry@college.edu', 'Strong#2026', 'faculty');
  assert.equal(l.body.details.code, 'ACCOUNT_REJECTED');
  assert.equal(l.body.details.note, 'Photo unclear');
  assert.equal((await t.api('POST', '/api/auth/resubmit', { body: { identifier: 'retry@college.edu', password: 'wrong' } })).status, 401);
  const rs = await t.api('POST', '/api/auth/resubmit', { body: { identifier: 'retry@college.edu', password: 'Strong#2026', photo: TEST_PHOTO, designation: 'Assistant Professor' } });
  assert.equal(rs.status, 200);
  assert.equal((await login('retry@college.edu', 'Strong#2026', 'faculty')).body.details.code, 'ACCOUNT_PENDING');
  const n = (await t.api('GET', '/api/profile/notifications', { token: mg })).body;
  assert.ok(n.items.some((x) => /resubmitted/.test(x.title)));
});

test('profile: permitted fields only, live rules enforced, email change needs the password', async () => {
  const token = await tok('demo_student', 'Student@123');
  const me = (await t.api('GET', '/api/profile', { token })).body.user;
  const r = await t.api('PUT', '/api/profile', { token, body: { name: 'K. Demo Student', role: 'management', studentId: 'HACK001', status: 'active', branch: 'Data Science', yearOfStudy: 3, semester: 6 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.name, 'K. Demo Student');
  assert.equal(r.body.user.role, 'student');
  assert.equal(r.body.user.studentId, me.studentId, 'registration number cannot be changed');
  assert.deepEqual(r.body.changed.sort(), ['branch', 'name', 'semester']);
  assert.equal((await t.api('PUT', '/api/profile', { token, body: { name: 'R2D2' } })).status, 400);
  assert.equal((await t.api('PUT', '/api/profile', { token, body: { semester: 13 } })).body.details.fields.semester, 'Semester must be 1 to 12');
  const em = await t.api('PUT', '/api/profile', { token, body: { email: 'new.demo@example.com' } });
  assert.ok(em.body.details.fields.currentPassword);
  assert.equal((await t.api('PUT', '/api/profile', { token, body: { email: 'new.demo@example.com', currentPassword: 'Student@123' } })).body.user.email, 'new.demo@example.com');
  assert.equal((await t.api('PUT', '/api/profile/photo', { token, body: { photo: TEST_PHOTO } })).body.user.hasPhoto, true);
  // theme and notification preferences persist; essential notifications stay on
  const p = await t.api('PUT', '/api/profile/preferences', { token, body: { theme: 'dark', notifications: { examReminders: false, security: false } } });
  assert.equal(p.body.user.theme, 'dark');
  assert.equal(p.body.user.notificationPrefs.examReminders, false);
  assert.equal(p.body.user.notificationPrefs.security, true, 'security alerts cannot be switched off');
  const again = (await t.api('GET', '/api/auth/me', { token: await tok('demo_student', 'Student@123') })).body.user;
  assert.equal(again.theme, 'dark', 'theme follows the account to a new session');
  assert.equal((await t.api('PUT', '/api/profile/preferences', { token, body: { theme: 'neon' } })).status, 400);
});

test('change password: current password verified, reuse refused, other devices signed out', async () => {
  const a = await tok('demo_faculty', 'Faculty@123');
  const b = await tok('demo_faculty', 'Faculty@123');
  assert.equal((await t.api('GET', '/api/auth/sessions', { token: a })).body.filter((s) => s.current).length, 1);
  const wrong = await t.api('POST', '/api/auth/change-password', { token: a, body: { currentPassword: 'nope', newPassword: 'Better#Pass26', confirmPassword: 'Better#Pass26' } });
  assert.ok(wrong.body.details.fields.currentPassword);
  const same = await t.api('POST', '/api/auth/change-password', { token: a, body: { currentPassword: 'Faculty@123', newPassword: 'Faculty@123', confirmPassword: 'Faculty@123' } });
  assert.equal(same.status, 400);
  assert.equal((await t.api('POST', '/api/auth/change-password', { token: a, body: { currentPassword: 'Faculty@123', newPassword: 'weak', confirmPassword: 'weak' } })).status, 400);
  const ok = await t.api('POST', '/api/auth/change-password', { token: a, body: { currentPassword: 'Faculty@123', newPassword: 'Better#Pass26', confirmPassword: 'Better#Pass26' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.signedOut >= 1);
  assert.equal((await t.api('GET', '/api/auth/me', { token: a })).status, 200, 'this device stays signed in');
  assert.equal((await t.api('GET', '/api/auth/me', { token: b })).status, 401, 'other devices are signed out');
  assert.equal((await login('demo_faculty', 'Faculty@123')).status, 401);
  assert.equal((await login('demo_faculty', 'Better#Pass26')).status, 200);
  const act = (await t.api('GET', '/api/auth/activity', { token: a })).body;
  assert.ok(act.logins.length >= 3 && act.passwordChangedAt);
  assert.equal((await t.api('POST', '/api/auth/logout-all', { token: a, body: {} })).body.ok, true);
  assert.equal((await t.api('GET', '/api/auth/me', { token: a })).status, 401);
});

test('forgot password: same answer for unknown emails; emailed single-use, time-limited link', async () => {
  const { processEmailQueue } = await import('../src/services/mailer.js');
  mails = [];
  const unknown = await t.api('POST', '/api/auth/forgot', { body: { email: 'nobody@nowhere.org' } });
  const known = await t.api('POST', '/api/auth/forgot', { body: { email: 'student@example.com' } });
  assert.equal(unknown.status, 200);
  assert.equal(unknown.body.message, known.body.message, 'no disclosure of whether the email has an account');
  await processEmailQueue();
  const resets = mails.filter((m) => /Reset your/.test(m.subject));
  assert.equal(resets.length, 1, 'only the real account gets a reset email');
  assert.equal(resets[0].to.text, 'student@example.com');
  const link = /http:\/\/app\.test\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(resets[0].text)[1];
  assert.equal((await t.api('GET', `/api/auth/reset/check?token=${link}`)).body.valid, true);
  const st = await tok('student', 'student123');
  assert.equal((await t.api('POST', '/api/auth/reset', { body: { token: link, password: 'short', confirmPassword: 'short' } })).status, 400);
  assert.equal((await t.api('POST', '/api/auth/reset', { body: { token: link, password: 'Reset#Pass26', confirmPassword: 'Reset#Pass26' } })).status, 200);
  assert.equal((await t.api('POST', '/api/auth/reset', { body: { token: link, password: 'Other#Pass26', confirmPassword: 'Other#Pass26' } })).body.details.code, 'RESET_INVALID', 'single use');
  assert.equal((await t.api('GET', '/api/auth/me', { token: st })).status, 401, 'all sessions ended by the reset');
  assert.equal((await login('student', 'Reset#Pass26')).status, 200);
  // expired token
  const { db } = await import('../src/db/index.js');
  await t.api('POST', '/api/auth/forgot', { body: { email: 'student2@example.com' } });
  await processEmailQueue();
  const tok2 = /token=([A-Za-z0-9_-]+)/.exec(mails.filter((m) => /Reset your/.test(m.subject)).at(-1).text)[1];
  for (const r of await db().find('passwordResets', { usedAt: null })) await db().update('passwordResets', r._id, { expiresAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await t.api('GET', `/api/auth/reset/check?token=${tok2}`)).body.valid, false, 'expired after 30 minutes');
});

test('PDF report is emailed once after submission (with retries), viewable by the student and faculty only', async () => {
  const { processReports } = await import('../src/services/reports.js');
  const { db } = await import('../src/db/index.js');
  const st = await tok('demo_student', 'Student@123');
  const exams = (await t.api('GET', '/api/exams', { token: st })).body;
  const ex = exams.find((e) => e.title.startsWith('Data Structures'));
  const a = (await t.api('POST', '/api/attempts', { token: st, body: { examId: ex._id } })).body;
  const q = a.questions.find((x) => x.type !== 'coding');
  await t.api('PUT', `/api/attempts/${a._id}/answers/${q._id}`, { token: st, body: { selected: 0 } });
  mails = [];
  // SMTP temporarily unreachable: the report stays pending with an error and a retry time.
  process.env.SMTP_PORT = '1';
  const sub = await t.api('POST', `/api/attempts/${a._id}/submit`, { token: st, body: {} });
  assert.equal(sub.status, 200, 'submission is never blocked by email');
  const out1 = await processReports();
  assert.equal(out1.waiting, 1);
  let row = await db().findOne('reportDeliveries', { attemptId: a._id });
  assert.equal(row.status, 'pending');
  assert.equal(row.attempts, 1);
  assert.ok(row.lastError && row.nextAttemptAt > new Date().toISOString());
  process.env.SMTP_PORT = String(smtp.server.address().port);
  await db().update('reportDeliveries', row._id, { nextAttemptAt: new Date().toISOString() });
  assert.equal((await processReports()).sent, 1);
  row = await db().findOne('reportDeliveries', { attemptId: a._id });
  assert.equal(row.status, 'sent');
  const mail = mails.find((m) => /examination report/.test(m.subject));
  assert.equal(mail.to.text, 'new.demo@example.com', 'sent to the registered email');
  const pdf = mail.attachments.find((x) => x.contentType === 'application/pdf');
  assert.ok(pdf && pdf.content.slice(0, 5).toString() === '%PDF-', 'a real PDF is attached');
  assert.equal((await processReports()).sent, 0, 'never emailed twice');
  // download permissions
  const res = await fetch(`${t.base}/api/reports/attempt/${a._id}/pdf`, { headers: { Authorization: `Bearer ${st}` } });
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  const other = await tok('student3', 'student123');
  assert.equal((await t.api('GET', `/api/reports/attempt/${a._id}/pdf`, { token: other })).status, 403);
  const ad = await tok('admin', 'admin123');
  assert.equal((await t.api('POST', `/api/reports/attempt/${a._id}/resend`, { token: ad, body: {} })).status, 409, 'a sent report is not re-sent');
  assert.equal((await t.api('POST', `/api/reports/attempt/${a._id}/resend`, { token: st, body: {} })).status, 403);
  const list = (await t.api('GET', '/api/reports?status=sent', { token: ad })).body;
  assert.ok(list.rows.some((r) => r.attemptId === a._id));
  const email = (await t.api('GET', '/api/management/email', { token: await tok(MANAGEMENT.identifier, MANAGEMENT.password) })).body;
  assert.ok(email.reports.sent >= 1);
  // a permanently failing address is marked failed and can be resent by faculty
  await db().update('reportDeliveries', row._id, { status: 'failed', lastError: 'test' });
  assert.equal((await t.api('POST', `/api/reports/attempt/${a._id}/resend`, { token: ad, body: {} })).body.status, 'pending');
});

test('analytics come from real records and respect scope; per-event review is audited', async () => {
  const ad = await tok('admin', 'admin123');
  const mg = await tok(MANAGEMENT.identifier, MANAGEMENT.password);
  const fd = (await t.api('GET', '/api/insights/faculty', { token: ad })).body;
  const all = (await t.api('GET', '/api/results?pageSize=100&status=submitted', { token: ad })).body;
  assert.equal(fd.totals.attempts, all.rows.filter((r) => r.status === 'submitted').length);
  assert.equal(fd.charts.passFail.pass + fd.charts.passFail.fail, fd.totals.attempts);
  const empty = (await t.api('GET', '/api/insights/faculty?from=2001-01-01&to=2001-01-02', { token: ad })).body;
  assert.equal(empty.totals.attempts, 0);
  assert.equal(empty.totals.averageMarks, null, 'no data gives no numbers, not placeholders');
  const fac = await tok('sneaky@college.edu', 'Strong#2026');
  if (fac) assert.equal((await t.api('GET', '/api/insights/faculty', { token: fac })).body.totals.attempts, 0, 'revoked faculty see nothing');
  const csv = await (await fetch(`${t.base}/api/insights/faculty.csv`, { headers: { Authorization: `Bearer ${ad}` } })).text();
  assert.match(csv, /Registration number/);
  const st = await tok('demo_student', 'Student@123');
  assert.equal((await t.api('GET', '/api/insights/faculty', { token: st })).status, 403);
  const me = (await t.api('GET', '/api/insights/me', { token: st })).body;
  assert.ok(me.history.every((h) => h.attemptId));
  // violation review
  const exams = (await t.api('GET', '/api/exams', { token: st })).body;
  const ex = exams.find((e) => e.title.startsWith('Database'));
  const a = (await t.api('POST', '/api/attempts', { token: st, body: { examId: ex._id } })).body;
  const v = (await t.api('POST', `/api/attempts/${a._id}/violations`, { token: st, body: { type: 'TAB_SWITCH', occurredAt: new Date().toISOString(), questionNumber: 1 } })).body.violation;
  assert.equal((await t.api('GET', '/api/insights/faculty', { token: ad })).body.totals.unreviewedViolations >= 0, true);
  const rv = await t.api('PATCH', `/api/violations/${v._id}/review`, { token: ad, body: { status: 'dismissed', note: 'network glitch' } });
  assert.equal(rv.body.reviewStatus, 'dismissed');
  assert.equal((await t.api('PATCH', `/api/violations/${v._id}/review`, { token: st, body: { status: 'dismissed' } })).status, 403);
  const log = (await t.api('GET', '/api/management/audit?action=event.', { token: mg })).body.rows;
  assert.ok(log.some((r) => r.action === 'event.reviewed' && r.actorName === 'Demo Faculty'));
});
