# ProctorExam — November 2026 upgrade report

Redesign, three roles with management authority, profiles and account security, theme,
analytics dashboards, PDF report emails, system check, autosave indicators and violation
review — implemented in the existing ProctorExam-Final project (same architecture; no data
dropped). Full details: README → "What's new in this version (November 2026)".

## Start on Windows

```powershell
cd C:\path\to\ProctorExam-Final
npm run dev
```
or double-click `start-proctorexam.cmd`. Open http://localhost:5173/ .
Single port (built website on 5000): `npm run demo`.

Existing installation: keep your `server/.env`, back up MySQL (README section 0), then
`npm run install:all` and start — new tables/columns are added automatically.

## Accounts

| Role | Username | Password | Where |
|---|---|---|---|
| Student | `demo_student` | `Student@123` | development / demo only |
| Faculty | `demo_faculty` | `Faculty@123` | development / demo only |
| Management | `management` | `Management@123` | development / demo only |

Production management account: `npm run create-management -- --username coe --email coe@college.edu --password "<strong password>" --name "Controller of Examinations"`.
Demo accounts are refused at sign-in when `NODE_ENV=production` (unless `ALLOW_DEMO_ACCOUNTS=true`).

## Email

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `APP_URL` in
`server/.env` (README → "Email setup"). Without them, emails wait as *pending*.

## Test results (this round)

| Suite | Result |
|---|---|
| Server, MySQL 8.0 | 105 / 105 passed |
| Server, local demo store | 93 passed, 0 failed, 5 skipped (MySQL-only) |
| Client unit tests | 44 / 44 passed |
| Browser end-to-end (Playwright, `scripts/e2e-ui.mjs`) | 15 / 15 passed |
| Load test, 100 students at once (MySQL) | 0 errors, all correctness checks passed; answer save p95 38 ms, submit p95 78 ms; sign-in p95 17.9 s (CPU-bound password hashing on 2 cores) |
| Load test, 100 students over 60 s | 0 errors, all checks passed; sign-in p95 0.46 s, answer save p95 15 ms |
| PDF report emails under load | 100 / 100 delivered with PDF to a local SMTP server, none duplicated |

Bug found by the load test and fixed: background work started inside a database transaction
could later run on another request's transaction connection (allowed a double evaluation of
simultaneous submits in 1 of 100 students). Fixed in `server/src/db/mysqlStore.js` and
`jsonStore.js`; regression test `server/test/txContext.test.js`.

## Not tested here (limitations)

- No physical webcam or real phone in front of a camera: Chromium's synthetic camera was used
  for the system check and photo capture; phone-detection accuracy is from the real-model test
  on photos and the robustness table (README section 10).
- No external email provider: SMTP was tested end-to-end against a local SMTP server.
- Camera checks see only the visible frame: hidden or out-of-frame phones cannot be detected.
- Load measured on one 2-core machine running server, MySQL and the load generator together.

## Files

New:
client/src/components/PhotoPicker.jsx, SystemCheck.jsx, ThemeToggle.jsx, charts.jsx;
client/src/pages/Account.jsx, Analytics.jsx, Public.jsx, admin/EmailReports.jsx,
management/Management.jsx; client/src/theme.jsx; scripts/e2e-ui.mjs;
server/src/routes/insights.js, management.js, reports.js; server/src/scripts/createManagement.js;
server/src/services/analyticsPdf.js, audit.js, facultyAdmin.js, insights.js, mailer.js,
notify.js, photos.js, reminders.js, reports.js; server/test/platform.test.js, txContext.test.js.
(From the previous request: server/src/scripts/demoData.js, server/test/demoData.test.js.)

Modified:
README.md, package.json, scripts/loadtest.mjs, database/schema.sql, shared/validation.mjs,
client/index.html, client/package.json, client/src/App.jsx, api.js, auth.jsx, format.js,
main.jsx, styles.css, components/ChatWidget.jsx, Layout.jsx, ProctoringTimeline.jsx,
ResultView.jsx, ui.jsx, pages/CameraCheck.jsx, Login.jsx, Register.jsx,
pages/admin/AdminDashboard.jsx, AdminFaculty.jsx, pages/student/StudentPages.jsx, TakeExam.jsx,
server/.env.example, server/package.json, server/src/app.js, index.js, seed.js, seedData.js,
util.js, db/jsonStore.js, db/migrations.js, db/mysqlSchema.js, db/mysqlStore.js,
middleware/auth.js, routes/ai.js, attempts.js, auth.js, exams.js, faces.js, profile.js,
users.js, violations.js, scripts/createAdmin.js, services/access.js, faceRecognition.js,
users.js, and tests academic, auth, faces, helpers, storage, validation.

Removed: none.
