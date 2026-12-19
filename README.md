# ProctorExam

AI-powered online examination, automated proctoring and performance analytics platform.

- **Frontend:** React 19 + Vite, React Router, Chart.js, CodeMirror 6, in-browser vision models (`@vladmandic/human`, YOLOX via ONNX Runtime Web); light / dark / system themes
- **Backend:** Node.js + Express 5 REST API, served together with the built frontend
- **Database:** **MySQL Community Server 8.0+** (`mysql2` driver, parameterized queries, transactions, foreign keys). A local JSON *demo mode* exists for development only and is always clearly labelled.
- **Roles:** Student, Faculty and Management (institution authority that approves faculty)
- **Email:** SMTP (nodemailer) for PDF result reports, approvals, password reset and security alerts (optional)
- **AI:** Google Gemini, server-side only (optional)
- **Code execution:** Judge0, an external isolated sandbox (optional; required for coding questions)

> **Upgrading an existing installation?** Read [section 0](#0-whats-new-and-how-to-upgrade-safely) first. Your MySQL data is kept: the upgrade only *adds* tables and columns.

### Quick start (Windows PowerShell, after the one-time setup in section 1)

```powershell
cd C:\path\to\ProctorExam-Final
npm run dev
```

(Or double-click **`start-proctorexam.cmd`** in the project folder — it runs the same command.)

Wait for **`ProctorExam is running.  Open:  http://localhost:5173/`**, then open **<http://localhost:5173/>** in Chrome or Edge. That one command:
- installs missing packages on the first run;
- stops with an explanation if `server/.env` is missing (it never falls back to demo storage silently);
- starts the API server (port from `server/.env`, default 5000) **and** the website (port 5173, which forwards `/api` to the API);
- waits until `/api/health` answers and prints whether MySQL is connected.

**Ctrl + C** stops both. `http://localhost:5000/` is the API only during development; it now shows a page saying so instead of "Cannot GET /". For a single-port setup run `npm run demo` (builds the website, then serves everything on port 5000).

---

## What's new in this version (November 2026)

| Area | What changed |
|---|---|
| **Complete redesign** | New navy / white / indigo design system, Inter typeface (bundled, works offline), rounded cards, icons, transitions, responsive layouts for desktop, tablet and phone. New landing page; redesigned sign-in, registration, dashboards, exam start page, results, analytics and violation monitoring |
| **Navigation** | Separate sidebar per role (Student, Faculty, Management) and a top bar with notifications and a profile menu: *My profile*, *Settings*, *Change password*, *Theme*, *Log out*. The exam itself stays full-screen and distraction-free |
| **Three roles** | **Management** is the institution authority: only management approves, rejects, suspends, reactivates or revokes faculty, reviews registration history and activity, decides account requests, publishes announcements and reads the audit log. Public registration can never create management (`npm run create-management`) |
| **Faculty registration** | Name, employee ID, official email, department and designation (no photo or camera step; faculty add an optional profile photo in *Settings → Profile photo* after approval). Pending until management approves (with a data-access scope); the applicant is emailed the decision. Rejected applicants can correct and resubmit (`FACULTY_RESUBMISSION`) |
| **Profiles and settings** | *My profile* for every role with photo; permitted fields only (identifiers, role, status and access are read-only). *Settings*: theme, notification preferences, change password (strength meter, show/hide), active sessions, sign-in history, security alerts, log out from all devices, deactivation request |
| **Forgot password** | Emailed single-use link valid 30 minutes (only a hash is stored); the same answer whether or not the email has an account; all devices signed out after a reset |
| **Theme** | Light, Dark or System default; applied before the page paints, kept in the browser **and** in the account; charts, tables, forms and the exam adapt |
| **Analytics** | Faculty (scoped), management (institution-wide) and student dashboards with interactive Chart.js charts (tooltips, legends), exam / department / date / student filters, CSV and PDF export — all from actual records |
| **PDF reports by email** | After every submission (manual, timer or automatic) the student's PDF report is emailed once, from a database queue with retries (Pending / Sent / Failed / Skipped). Faculty see delivery status, open PDFs and resend failed ones; management sees delivery statistics. Submission is never delayed |
| **Violation timeline** | Per-event review (Confirm / Dismiss, recorded with name and time), *confirmed* vs *uncertain* detections, authorized-faculty presence, and how the attempt ended (manual, timer-based or automatic submission) |
| **Pre-exam system check** | Webcam, camera permission, face visibility, lighting (measured brightness), connection to the server (round-trip time), browser compatibility and phone-model availability; required items must pass before *Start exam* |
| **Autosave** | Saving / Saved (with time) / Save failed indicator; answers saved on every change, retried every 20 s and as soon as the connection returns; recovered after a refresh |
| **Audit log and notifications** | Every management/administrative action (approvals, access changes, reviews, password changes, resends…) is recorded with actor, time and address; in-app notifications with optional email copies |
| **Names** | Dots after initials are now accepted (`K. Ramesh`, `Dr. Meera Rao`), as well as hyphens and apostrophes; digits and symbols are still refused |
| **7 Dec 2026 — digital hall ticket with live face verification** | **Start exam** now opens identity verification. A fresh webcam capture is compared with the student's **saved profile photograph**; that photo's face data is computed **on the server** from the stored photo, so the browser cannot supply it. Only a clear match issues the **hall ticket**, from the college, with the student, exam and a unique ticket number, always showing the saved profile photo. The exam and its **timer start only when the student presses Start Examination** on the ticket. A different person, an unclear face, a denied camera or a missing photo each get a clear message and a retry; nothing uncertain is approved. The server refuses to start an exam without a valid, unused ticket. **Upgrade:** new server packages, so run `npm run install:all` once. See section 3 |
| **4 Dec 2026 — faculty profile photo in Settings** | **Faculty registration no longer has a photo upload or camera**, and no photo is needed to register or be approved. After approval, faculty upload, preview, save, change or remove their profile photo in **Settings → Profile photo**. It is checked for type and size and stored for their own account only, and it is shown in the top bar, profile and dashboard. Biometric face enrolment is separate and unchanged. See section 3 |
| **30 Nov 2026 — examinations per department** | **Every department now has at least 5 examinations of its own subjects.** 75 sample examinations (5 per department, 5 MCQs each with answers and explanations, instructions, duration and marks) are stored in the database by a one-time migration, only for departments that have fewer than 5 suitable exams, and never duplicated on restart. A CSE student sees CSE exams, an ECE student ECE exams, and so on; the dashboard's *Available examinations* now also shows each exam's subject and marks. See section 3 |
| **30 Nov 2026 round** | **Department-wise subjects and exams for students.** The dashboard lists the subjects of the student's registered department, and the Examinations page has a subject filter. A student sees and can start only exams of their own department, plus general exams not linked to any department. The server enforces this: another department's exam gives *not found* / *403*. A department change made by faculty or management applies immediately. See section 3 |
| **28 Nov 2026 round** | **Subject catalogue** for 15 engineering departments (CSE, ECE, EEE, Civil, Mechanical, AI & ML, Cyber Security, Data Science, IT, EIE, Automobile, Mechatronics, Biotechnology, Chemical, Agricultural; 385 subjects, specializations per department). **Management assigns** department, specialization and subjects to each faculty member (*Management → Subjects & faculty*); faculty create exams **only for their assigned subjects** (checked on the server). **Faster proctoring:** face models run in a background worker as often as the computer allows (measured 0.9 → 5.4 checks per second on the test machine), the phone model is loaded before the exam starts, and alerts appear the moment a violation is detected, then show the server's count. Run `npm run install:all` once after updating (one new package). See sections 3, 10 and 11 |
| **27 Nov 2026 round** | Camera calibration fixed for every exam: a fresh calibration per exam and per camera stream, live readiness checks, and *Start* blocked until they pass. Student **face registration** (consent, live webcam only) with identity verification before and during exams. Faculty registration **webcam** fixed, with Capture / Retake. **Field-by-field validation** on the faculty registration form. See sections 3, 10 and 11 |

### Demo accounts (development / demonstration only)

| Role | Username | Password | Notes |
|---|---|---|---|
| Student | `demo_student` | `Student@123` | CSE-A, registration number `DEMO2026001` |
| Faculty | `demo_faculty` | `Faculty@123` | Assigned to CSE (shows scoped results); can create exams |
| Management | `management` | `Management@123` | Approves faculty; a pending registration (*Demo Pending Faculty*) is provided to demonstrate approval |

- Created **once per database, only if missing** (an existing account with the same username, email or ID is never touched), with bcrypt-hashed passwords, and labelled *Demo account* everywhere in the app.
- **Development only.** With `NODE_ENV=production` they are not created, and if present they are **refused at sign-in** (older demo accounts that still use their public password too) unless `ALLOW_DEMO_ACCOUNTS=true` is set for a demonstration server. The sign-in page lists them only with `SHOW_DEMO_CREDENTIALS=true`.
- Demo accounts get no special permissions: they cannot skip biometric verification or any server check.
- For a full class with real results, run `npm run demo:data` (see *Demo data for presentations* in section 3).

### Management account (production)

```powershell
npm run create-management -- --username coe --email coe@college.edu --password "A-long-strong-passw0rd" --name "Controller of Examinations" --designation "Controller of Examinations" --employee-id COE-001
```
Run it on the server (it uses `server/.env`). Re-running it with an existing **management** username only resets that account's password; it never changes the role of another account. Until a management account exists, pending faculty registrations simply wait.

### Email setup (SMTP)

Add to `server/.env` (never to the frontend), then restart:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=exams@college.edu
SMTP_PASS=<app password>
MAIL_FROM=ProctorExam <exams@college.edu>
APP_URL=https://exams.college.edu
```

- **Gmail / Google Workspace:** turn on 2-step verification and create an *App password*; use it as `SMTP_PASS`. **Outlook / Office 365:** `smtp.office365.com`, port 587. **Sandbox for testing:** a Mailtrap or Ethereal inbox (copy its SMTP host, port, user, password).
- The server prints `Email (SMTP): host:port` at start-up. Without `SMTP_HOST`, emails wait as *pending* and are sent automatically once it is configured. In development without SMTP, password-reset links are printed in the server console (never in production).
- Report emails: one per submitted attempt (unique in the database, so never twice), retried after 1, 5, 15, 60 and 180 minutes, *failed* after 6 tries or a permanent error (bad address, authentication refused). Faculty can resend failed reports on *Email reports*.

---

## 0. What's new, and how to upgrade safely

| Area | What changed |
|---|---|
| **Gemini chatbot** | Real Gemini requests with exact error messages (missing/invalid/blocked key, API disabled, rate limit vs. quota, timeout, network, model unavailable, bad request, exam restriction). `npm run ai` sends a real test request. No demo answers, ever |
| **Student academic details** | Department, section and academic year/batch, chosen from lists stored in the database (Faculty → *Academic structure*). Existing students fill them in **once** on first sign-in; nobody re-registers. Class changes keep a history, and each exam attempt keeps a snapshot of the class at that time |
| **Faculty data access** | When approving a faculty account the administrator chooses *All departments* or *Only assigned departments / sections*. Every list, result, analytic and export is filtered on the server |
| **Results dashboard** | Filters (department, section, batch, exam, dates, name/roll number, status), class-wise summary, server-side pagination, CSV export, links to each attempt's proctoring timeline and the student's history |
| **Eye-gaze monitoring** | 5-point calibration (follow a dot), iris-based gaze, head direction, blink handling, sustained and repeated look-away detection with grace periods. See [section 10](#10-computer-vision-proctoring-what-is-real-and-its-limits) for measured accuracy and limits |
| **3-violation auto-submit** | The 3rd *qualifying* violation submits the exam automatically (server-enforced, exactly once). Warning after the 1st, final warning after the 2nd |
| **Live form validation** *(newest)* | Sign-in, registration and profile forms check each field while you type or when you leave it (names: letters, spaces, hyphens, apostrophes; email; registration number; password rules) and enable the button only when everything is valid. The server applies the same rules (one shared file) |
| **Authorized faculty recognition** *(newest)* | Faculty can enrol their face (consent, webcam or photo upload); an administrator verifies it. When an enrolled, verified faculty member appears beside a student, the server recognises them and logs *Authorized faculty present* instead of a *multiple faces* violation. Unknown or uncertain faces are never authorized |
| **Phone detection** *(newest)* | Box drawn on the exam camera preview with a *Phone detected* warning; automated test with the real model on real phone photos; robustness measured for distance, tilt, lighting and partial cover |
| **100 students at once** *(newest)* | Reproducible load test (`npm run loadtest`); password checks moved to worker threads so sign-ins no longer block exams in progress |
| **One-command start** *(latest)* | `npm run dev` starts the API and the website together, checks the setup first and prints the address to open |
| **Sign-in page** *(latest)* | Separate **Student** and **Faculty** sign-in on the same page; the server refuses a student account on the Faculty side and vice versa. Demo credentials are no longer shown unless `SHOW_DEMO_CREDENTIALS=true` |
| **Phone detection fixed** *(latest)* | It never loaded under `npm run dev` (Vite blocked the ONNX Runtime file). Now fixed, and the default model is the more accurate **YOLOX-S** — see section 10 |
| **Camera check page** *(newest)* | Students and faculty can run the real exam camera checks on their own webcam without an exam: live face / head / eye readings against their calibration, phone detection with boxes drawn on the picture, and the list of events an exam would record. Nothing is saved |
| **Real Gemini test of the chat path** *(newest)* | `npm run test:ai-live` sends real messages through the website's chat endpoint with your key (temporary database; key never printed) |
| **Exit / Back / Refresh** | *Exit exam* and the browser Back button ask for confirmation; confirming submits. Refresh resumes the same attempt (timer keeps running). Answers made while offline are kept on the device and saved when the connection returns |

### Upgrade steps (keeps all existing data)

1. **Back up first** (one command, in a Command Prompt; enter your MySQL password when asked):
   ```
   "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqldump.exe" -u root -p --single-transaction --routines proctorexam > proctorexam-backup.sql
   ```
2. Keep your existing **`server/.env`** — copy it into this project's `server` folder. Do not create a new one: the same `DATA_ENCRYPTION_KEY` is needed to read stored mobile numbers.
3. `npm run install:all` (also needed after the 28 Nov 2026 update: it adds `@tensorflow/tfjs-backend-wasm`, which provides the WebAssembly files for the face models; and after the 7 Dec 2026 update: the server now uses the face model too, for the hall ticket, so it gets `@vladmandic/human`, TensorFlow.js (WebAssembly), `jpeg-js` and `pngjs`, all pure JavaScript/WebAssembly with nothing to compile)
4. Optional preview, changes nothing: `npm run db:migrate -- --dry-run`
5. `npm run db:migrate` (or just start the server — it runs the same upgrade automatically and logs every step).
6. `npm run demo` and sign in as before.

What the upgrade does:
- **adds** tables `departments`, `sections`, `batches`, `faculty_assignments`, `schema_migrations`;
- **adds** NULL-able columns to `users`, `attempts` and `violations`, plus indexes and foreign keys;
- inserts default departments (CSE, IT, ECE, EEE, MECH, CIVIL), sections A–C and the current four batches **only if none exist** — rename or add your own under *Academic structure*;
- keeps **all-department access** for faculty who were already active, so nobody loses access;
- copies each existing attempt's student name/roll number onto the attempt; attempts that were **in progress** during the upgrade keep the old rules (no auto-submit);
- marks old proctoring events as qualifying or informational;
- *(28 Nov 2026)* **adds** tables `specializations`, `subjects`, `faculty_subjects` and NULL-able columns `users.specialization_id`, `exams.subject_id`, `exams.department_id`. It inserts the missing catalogue departments, specializations and subjects, and links existing exams to a subject only where the name matches without ambiguity. The free-text subject is kept.

It never drops, renames or empties anything. Each data step runs in a transaction and is recorded in `schema_migrations`, so running it again does nothing. Verified on a copy of a real database: same users, password hashes, faculty approvals, exams, questions, attempts, scores and violations before and after.

To restore the backup (only if something went wrong): `mysql -u root -p proctorexam < proctorexam-backup.sql`.

---

## 1. Windows setup, step by step

This takes about 20–30 minutes the first time. You type commands into a **terminal**, a window where you write commands.

### Step 1 — Install Node.js

1. Go to <https://nodejs.org> and download the **LTS** version (22.x or newer) "Windows Installer (.msi)".
2. Run it and keep all the default options.
3. Check it worked: open a **new** terminal (Start menu → type `PowerShell` → open *Windows PowerShell*) and run:
   ```powershell
   node -v
   npm -v
   ```
   Both should print a version number, e.g. `v22.11.0`.

### Step 2 — Install MySQL Community Server

1. Go to <https://dev.mysql.com/downloads/installer/> and download **MySQL Installer for Windows** (the larger "mysql-installer-community" file). You do not need an Oracle account; click **"No thanks, just start my download."**
2. Run the installer and choose:
   - **Setup type:** *Server only* (or *Custom* and tick **MySQL Server 8.x** and **MySQL Workbench**, a graphical tool to look at your data).
   - Click **Execute** to install, then **Next**.
3. **Type and Networking:** keep *Development Computer*, **Port 3306**, and *Open Windows Firewall port* ticked.
4. **Authentication Method:** keep *Use Strong Password Encryption* (recommended).
5. **Accounts and Roles:** choose a **root password** and **write it down**. You will need it in Step 5.
6. **Windows Service:** keep *Configure MySQL Server as a Windows Service* and *Start the MySQL Server at System Startup* ticked. The service is called **MySQL80** (or MySQL84 and so on, depending on the version).
7. Click **Execute** and then **Finish**.

MySQL now runs in the background whenever Windows starts. To check: Start menu → type `Services` → find **MySQL80**. Its status should be *Running*.

> **Optional, recommended for real use: a separate database user.** Using `root` is fine for a local project. To use a dedicated account instead, open **MySQL Workbench** → connect to *Local instance* with your root password → paste and run (⚡ button):
> ```sql
> CREATE DATABASE IF NOT EXISTS proctorexam CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;
> CREATE USER IF NOT EXISTS 'proctor'@'localhost' IDENTIFIED BY 'Choose-A-Strong-Password-1';
> GRANT ALL PRIVILEGES ON proctorexam.* TO 'proctor'@'localhost';
> FLUSH PRIVILEGES;
> ```
> Then use `proctor` and that password in Step 5 instead of `root`.

### Step 3 — Open the project

1. Extract **ProctorExam-MySQL.zip**, for example to `C:\Projects\ProctorExam-MySQL`. Right-click → *Extract All…*.
2. Open that folder in **Google Antigravity** (File → Open Folder…). You should see `client`, `server`, `database`, `README.md` and `package.json`.
3. Open a terminal inside the editor: **Terminal → New Terminal**. The prompt should end with `ProctorExam-MySQL>`. All the commands below are typed here.

> If PowerShell says *"running scripts is disabled on this system"* when you run `npm`, run this once and answer `Y`:
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`
> (or type `npm.cmd` instead of `npm`).

### Step 4 — Install the project's packages

```powershell
npm run install:all
```

This downloads the libraries the server and website need. It takes a few minutes, and warnings are normal.

### Step 5 — Connect the project to MySQL

```powershell
npm run setup
```

Answer the questions. Pressing **Enter** accepts the value shown in [brackets]:

| Question | What to type |
|---|---|
| MySQL host `[127.0.0.1]` | Enter |
| MySQL port `[3306]` | Enter |
| MySQL user `[root]` | Enter (or `proctor` if you created that user) |
| MySQL password | the password from Step 2. It is hidden: the screen shows `*` |
| Database name `[proctorexam]` | Enter |
| GEMINI_API_KEY | Enter to skip, or paste a key (section 6) |

Setup then:
- tests the connection;
- **creates the `proctorexam` database and all tables**;
- generates the security keys;
- saves everything in `server/.env`.

This file holds your password, so **never share it or upload it** (it is excluded from Git).

<details><summary>Prefer to edit the file by hand?</summary>

Copy `server/.env.example` to `server/.env` and fill in:
```
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD='your MySQL password'
MYSQL_DATABASE=proctorexam
```
Use single quotes if the password contains `#` or spaces. Then run `npm run db:init` to create the database and tables.
</details>

### Step 6 — Check the database connection

```powershell
npm run db:check
```

You should see `Connected: MySQL 127.0.0.1:3306 (database "proctorexam")`, a list of tables, and **`OK`**. If not, see *Troubleshooting* below.

### Step 7 — Start the application

```powershell
npm run dev
```

This starts the API server and the website together. When you see **`ProctorExam is running.  Open:  http://localhost:5173/`**, open **<http://localhost:5173/>** in Chrome or Edge and sign in on the **Student** or **Faculty** side.

(Alternative: `npm run demo` builds the website once and serves everything from **<http://localhost:5000>** — use this for a presentation on a slower computer.)

The first start of a **new** database adds the **demo accounts** and **5 sample exams** (they are not shown on the sign-in page), plus **5 examinations per department** for all 15 departments (section 3):

| Role | Sign in with | Password |
|---|---|---|
| Faculty / Admin | `admin` (or `faculty@example.com`) | `admin123` |
| Student | `student` (or `student@example.com`, or `STU001`) | `student123` |
| Students | `student2`, `student3` | `student123` |

On the faculty dashboard, **System status** shows **"MySQL connected"**. No yellow "Local demo mode" banner appears.

### Stopping and starting again

- **Stop:** click in the terminal and press **Ctrl + C** (stops both services).
- **Start again later:** open the folder, open a terminal, and run `npm run dev`. MySQL starts with Windows, so nothing else is needed. All data is kept in MySQL.

### Troubleshooting

| Message | Fix |
|---|---|
| `access denied: check MYSQL_USER and MYSQL_PASSWORD` | Wrong user or password. Run `npm run setup` again. |
| `nothing is listening at that address: is the MySQL server running?` | Start MySQL: Start menu → *Services* → **MySQL80** → *Start*. |
| `the database does not exist yet: run "npm run db:init"` | Run `npm run db:init`. |
| `this MySQL user has no permission on the database` | Run the `GRANT …` line from Step 2 in Workbench, or use `root`. |
| `Port 5000 is already in use` | The server is already running in another terminal. Close it, or set `PORT=5001` in `server/.env`. |
| `'npm' is not recognized` | Close and reopen the terminal after installing Node.js, or restart Windows. |
| Yellow "Local demo mode" banner | `MYSQL_DATABASE` is not set in `server/.env`, so data is **not** in MySQL. Run `npm run setup`. |
| Camera does not start | Use `http://localhost:5173` (or `:5000` after `npm run demo`), not your IP address, and allow camera access in the browser. |
| `Cannot GET /` or *"ProctorExam API server is running"* on port 5000 | That port is the API during development. Open **http://localhost:5173/** (after `npm run dev`), or run `npm run demo` to serve the website on 5000. |
| Sign-in page says *"The ProctorExam server is not reachable"* / `/api/health` proxy errors | Only the website was started. Stop it and run `npm run dev` from the **project folder** (it starts both). |
| `[copy-ort] The "onnxruntime-web" package is not installed` (formerly `ENOENT … ort-wasm-simd-threaded.wasm`) | The website packages are missing or incomplete: `npm install --prefix client` (or delete `client/node_modules` and run it again). |
| *Phone check: unavailable — ONNX Runtime file … is missing* | Same fix as above, then start with `npm run dev` or `npm run build` (they copy the file). |
| `Port 5173 is already in use` | Another copy is running — close that terminal, or press Ctrl + C there. |

### Looking at the data in MySQL Workbench

Connect to *Local instance*, double-click **proctorexam** in the *Schemas* panel, then run queries such as:
```sql
SELECT name, email, role, status FROM users;
SELECT title, status, question_count FROM exams;
SELECT exam_title, score, total_marks, percentage, flagged FROM attempts WHERE status = 'submitted';
SELECT type, severity, occurred_at, description FROM violations ORDER BY occurred_at DESC LIMIT 20;
```
Passwords are stored only as bcrypt hashes, and mobile numbers only in encrypted form.

---

## 2. Database design (MySQL)

The complete schema is in **[`database/schema.sql`](database/schema.sql)**. It is generated from `server/src/db/mysqlSchema.js`, the single definition the application also uses. You do not have to run it yourself, because `npm run setup` / `npm run db:init` and the server create any missing tables. You can also run it manually in MySQL Workbench (File → Open SQL Script → ⚡) or with `mysql -u root -p < database/schema.sql`. Running it again is safe: nothing is dropped.

| Table | Contents | Key relationships |
|---|---|---|
| `users` | Students and faculty: name, email, student ID, role, account status, bcrypt password hash, encrypted mobile number, approval details | UNIQUE `email`, `username_key`, `student_code_key` |
| `sessions` | Login sessions (a token is valid only while its session exists) | `user_id` → users (CASCADE) |
| `exams` | Exam details and settings (duration, pass mark, attempts, AI policy, proctoring settings) | `created_by` → users (SET NULL) |
| `questions` | MCQ (options, correct answer) and coding questions (examples, hidden tests, languages, limits) | `exam_id` → exams (CASCADE) |
| `attempts` | One exam attempt: saved answers, review marks, timing, escalation level, flag/review status and the evaluated result | `student_id` → users, `exam_id` → exams (RESTRICT) |
| `code_submissions` | Graded code submissions with per-test Judge0 results | `attempt_id` → attempts (CASCADE) |
| `violations` | Proctoring events: type, severity, time, question, detection confidence | `attempt_id` → attempts (CASCADE) |
| `performance` | Per-attempt topic analysis and recommendations | `attempt_id` → attempts (CASCADE) |
| `chats` | AI assistant history, one row per user | `user_id` → users (CASCADE, UNIQUE) |
| `app_meta` | Internal markers (e.g. demo accounts provisioned once) | – |

```
users ─┬─< sessions
       ├─< exams ──< questions
       ├─< attempts >── exams
       │      ├─< code_submissions
       │      ├─< violations
       │      └─< performance
       └─< chats                     (─< means "one to many")
```

Design notes:
- **Keys.** Every table has a string primary key `id` (UUID) and an `AUTO_INCREMENT` `seq` column that keeps insertion order. Columns that are searched, joined or sorted on have indexes, e.g. `(student_id, exam_id)`, `(exam_id, sort_order)` and `(attempt_id, occurred_at)`.
- **JSON columns.** Nested data that is always read together lives in MySQL `JSON` columns: MCQ options, saved answers, test cases, review history, proctoring settings.
- **The `extra` column.** Each table has a JSON `extra` column for any additional field, so no data is ever lost.
- **Character set.** `utf8mb4` with binary collation. The application normalises emails, usernames and student IDs, so login is case-insensitive.
- **Times.** All times are stored in UTC as `DATETIME(3)`.
- **Deleting.** An exam or student with attempts cannot be deleted (`RESTRICT`); the app also checks this and shows a clear message.
- **Safety.** All queries use bound parameters (`?`); table and column names come only from the fixed schema. Multi-step writes run in transactions: saving an exam with its questions, deleting an exam, and submitting an attempt. A submission locks the attempt row, so a double submit (a click plus the auto-submit timer) is evaluated exactly once.

### MySQL vs demo mode (never silent)

| Situation | Behaviour |
|---|---|
| `MYSQL_DATABASE` set and MySQL reachable | **MySQL mode.** The log shows `[db] Connected: MySQL …`; `/api/health` returns `"mode":"mysql","connected":true`; the faculty dashboard shows *MySQL connected* |
| `MYSQL_DATABASE` set but MySQL unreachable, wrong password or missing database (any mode) | The server **refuses to start** and prints the cause and the fix. There is **no** silent fallback (development can opt in with `ALLOW_DEMO_FALLBACK=true`, which is then labelled everywhere) |
| MySQL stops while the server is running | `/api/health` returns **503** `connected:false`; the faculty pages show *Database unavailable* |
| Development without `MYSQL_DATABASE` | **Local demo mode**: data in `server/data/demo-db.json`, with a warning in the log, a yellow banner on faculty pages and `"mode":"json"` in `/api/health` |
| Production (`NODE_ENV=production`) without MySQL, `JWT_SECRET` or `DATA_ENCRYPTION_KEY` | The server refuses to start |
| Every start | Existing data is never overwritten. Demo accounts are added once per database; demo sample exams only when there are no exams (the department examinations of section 3 are added once, by a migration, only to departments with fewer than 5) |

### Moving existing data into MySQL

- **From local demo mode:** `npm run migrate:json`. It copies `server/data/demo-db.json` into MySQL.
- **From the previous MongoDB / Atlas version:** `npm run migrate:mongo -- "mongodb+srv://user:password@cluster…/proctorexam"`.

Both commands:
- insert parents before children;
- skip records that already exist, so they are safe to re-run;
- never delete the source data.

Keep the same `DATA_ENCRYPTION_KEY` as the old installation so that encrypted mobile numbers stay readable.

---

## 3. Accounts and sign-in

### Signing in and creating accounts

- The sign-in page has two sides: **Student** (roll number, email or username) and **Faculty** (email or username). The server checks the side matches the account — a student account is refused on the Faculty side and vice versa (only after the password is verified, so nothing is revealed). The chosen side is remembered on that computer.
- Matching ignores letter case and surrounding spaces.
- **Create student account** (Student side) and **Request faculty account** (Faculty side) open the matching registration form; **/register** without a choice first asks *"What type of account do you want to create?"*:

| | Student | Teacher / Faculty |
|---|---|---|
| Fields | Full name, email, student ID, mobile (country code + number), password, confirm password | Full name, official email, mobile (country code + number), password, confirm password |
| After submitting | Account is **active**; signed in immediately | Account is **pending**; cannot sign in |
| Activation | — | An existing **active administrator** approves it under **Faculty accounts** |

- **Live validation:** each field is checked while you type and when you leave it; a green border marks a valid field, a red message explains what to fix, and the *Create account* / *Sign in* button is enabled only when every required field is valid (a list under the form names what is still missing). The same rules are applied again by the server (`shared/validation.mjs` is used by both, so they cannot drift apart). Rules:
  - **Name:** letters (any language), single spaces, hyphens and apostrophes — e.g. *Anne-Marie O'Brien*. No digits, dots or other symbols; titles and initials are written without dots (*Dr Meera Rao*, *R K Narayan*). 2–120 characters, starting and ending with a letter.
  - **Email:** a complete address without spaces (*name@college.edu*).
  - **Registration number:** 4–20 letters or digits, no spaces or symbols (stored in capitals).
  - **Password (new accounts):** at least 8 characters, three of lower-case / upper-case / number / symbol, not a common password, not equal to the email or registration number; confirmation must match. **Sign-in** only checks that the fields are filled in and plausible, so every existing account keeps working with its current password.
- **Field-by-field order (student and faculty registration):** each field is enabled only when every field before it is valid; locked fields cannot be focused or typed in, and say which field to complete first. If an earlier field becomes invalid again, every later field is locked again. Student order: name → email → registration number → department → section → batch → mobile → password → confirm. Faculty order (the form's existing order): name → official email → employee ID → designation → department → mobile → password → confirm. *Submit* is enabled only when everything is valid; the server applies the same rules and still creates faculty accounts as **pending** for management approval.
- **Faculty profile photo (Settings, since 4 Dec 2026):** the faculty registration form has **no photo upload and no camera**, and a photo is not required to register or to be approved. After approval, faculty open *Settings → Profile photo* (or *Add a profile photo* on their dashboard):
  - **Upload photo** from the device → a **preview** of the cropped, resized photo is shown → **Save photo** (or *Choose another* / *Cancel*). Nothing is stored before *Save*.
  - **Change photo** replaces the saved photo; **Remove photo** deletes it (initials are shown again).
  - **Checks in the browser:** JPEG, PNG or WebP only; at most 5 MB; the file must open as an image. Each case shows its own message.
  - **Checks on the server, as for every photo:** JPEG/PNG/WebP data only, at most 300 KB after resizing, and a real image file signature. A rejected file leaves the saved photo unchanged, and the error is shown next to the preview.
  - **Storage:** the photo is stored in `profile_photos`, linked to the signed-in account. The only write endpoint is `PUT/DELETE /api/profile/photo`, which takes no user id, so faculty can change **only their own** photo. Changes are audited.
  - **Where it is shown:** the top bar, *My profile*, the faculty dashboard's welcome card, and management's faculty lists. A changed photo appears at once everywhere.
  - **Not biometric:** this photo is never used for identity verification. Faculty face enrolment (*Face recognition* page) and student face registration work exactly as before.
  - **Unchanged:** students keep their existing photo option (*My profile → Change photo*). The API still accepts an optional photo at registration, validated as before, so older clients keep working. The rejected-registration resubmission form no longer asks for a photo.
- **Validation** happens in the browser and again on the server, which is authoritative:
  - email format;
  - a mobile number that is valid for the selected country code (libphonenumber);
  - student ID of 4–20 letters or digits;
  - password of 8–72 bytes using three of lower-case, upper-case, number and symbol, not a common password, and not equal to the email or student ID;
  - password confirmation.
- **Duplicates.** Emails and student IDs are rejected regardless of letter case. Emails are stored lower-case; MySQL UNIQUE keys back the check.
- **Passwords** are hashed with bcrypt (cost 12) and never stored in plain text.
- **Mobile numbers** are stored encrypted (AES-256-GCM, `DATA_ENCRYPTION_KEY`). Administrators see only a masked form such as `+91 ••••••6789`, and no API returns the full number.
- **Pending, rejected and disabled accounts** get a clear message at sign-in. Every API request re-checks account status, so disabling an account ends its existing sessions.
- **Faculty accounts page** (administrators only): approve, reject, disable or enable accounts, with an optional note. Decisions are stored with who made them and when. An administrator cannot act on their own account, and the last active administrator cannot be disabled.
- **Optional settings:**
  - `FACULTY_EMAIL_DOMAINS=college.edu` accepts teacher sign-ups only from your domain.
  - `ALLOW_STUDENT_REGISTRATION=false` turns self-registration off.
  - Registration is limited to 10 per hour per IP address in production.
- **First administrator:**
  ```bash
  npm run create-admin -- --username faculty --email faculty@college.edu --password '<strong password>' --name 'Exam Coordinator'
  ```

### Demo accounts

Demo accounts are **not listed on the sign-in page** unless `SHOW_DEMO_CREDENTIALS=true` is set in `server/.env` (for a local demonstration only). They still exist and can sign in like any account; disable them under *Faculty accounts* / *Candidates* if you do not want them.

Demo accounts are created **once per database**: the first time the server starts in development, or in production with `SEED_DEMO_DATA=true`. They are **not** re-created on later startups, even if you delete them. **Existing accounts are never modified.** If a real user already owns one of these usernames, that account keeps its own password. Accounts from older versions are upgraded in place so login is case-insensitive.

| Role | Username | Password |
|---|---|---|
| Faculty | `admin` or `faculty@example.com` | `admin123` |
| Student | `student`, `student@example.com` or `STU001` | `student123` |
| Students | `student2`, `student3` | `student123` |

**Sample exams** (seed data, no fake results):

| Exam | Notes |
|---|---|
| Data Structures and Algorithms | MCQ |
| Database Management Systems | MCQ |
| Computer Networks | MCQ |
| Quick Demo Quiz | 2 minutes, for showing auto-submit |
| Programming Fundamentals | 2 MCQs + 2 coding problems with hidden tests |

### Demo data for presentations (teachers, students and their results)

One command adds a complete, clearly marked demo class to the database configured in `server/.env`:

```bash
npm run demo:data              # add (prints the sign-in list)
npm run demo:data -- --remove  # remove everything it added, nothing else
```

| Faculty (password `Faculty#2026`) | Sees |
|---|---|
| `lakshmi.iyer` | Administrator, all departments |
| `ravi.kumar` | CSE teacher, all CSE sections only |
| `meera.nair` | ECE teacher, section A only |

| Students (password `Student#2026`, sign in with the registration number) | Class |
|---|---|
| `22CSA01` Aarav Sharma, `22CSA02` Diya Patel, `22CSA03` Kabir Reddy | CSE-A |
| `22CSB01` Ananya Rao, `22CSB02` Rohan Gupta, `22CSB03` Sneha Iyer | CSE-B |
| `22ECA01` Vikram Singh, `22ECA02` Pooja Menon, `22ECA03` Arjun Das | ECE-A |
| `22ITA01` Nisha Verma, `22ITA02` Karthik Joshi, `22ITA03` Fatima Khan | IT-A |

What it does:
- **Exams:** adds two exams marked "(demo)": copies of *Data Structures and Algorithms* and *Database Management Systems*.
- **Attempts:** every demo student **takes both exams through the real API**: start, answer, proctoring events, submit. Scores, class analytics and proctoring timelines are therefore produced by the application's own evaluation; no score is written directly.
- **Proctoring events:** a few students have events such as a tab switch or window blur. `22CSB02` reaches 3 violations, so that exam is submitted automatically.

Safety:
- **Existing records are never changed.** An account whose username, email or registration number already exists is skipped.
- **Records are tracked.** Everything created is listed in `meta/demo-data`.
- **Removal is exact.** `--remove` deletes only those records and the demo students' attempts.
- **Runs once.** Running the add command a second time changes nothing.

The demo emails end in `@demo.college.edu`. These passwords are public, so do not load demo data on a server real students use, or remove it afterwards.

---

### Subject catalogue and faculty subjects (Management)

**Catalogue.** Departments → sub-departments / specializations → subjects, stored in MySQL (`departments`, `specializations`, `subjects`). The first start after updating adds, once and only where missing, 15 engineering departments with their subjects and specializations:

| Department | Subjects | Department | Subjects |
|---|---|---|---|
| Computer Science and Engineering (CSE) | 40 | Information Technology (IT) | 25 |
| Electronics and Communication Engineering (ECE) | 35 | Electronics and Instrumentation Engineering (EIE) | 20 |
| Electrical and Electronics Engineering (EEE) | 35 | Automobile Engineering (AUTO) | 20 |
| Civil Engineering (CIVIL) | 35 | Mechatronics Engineering (MCT) | 20 |
| Mechanical Engineering (MECH) | 35 | Biotechnology (BT) | 20 |
| Artificial Intelligence and Machine Learning (AIML) | 20 | Chemical Engineering (CHEM) | 20 |
| Cyber Security (CYS) | 20 | Agricultural Engineering (AGRI) | 20 |
| Data Science and Data Analytics (DSDA) | 20 | | |

Existing departments are reused (matched by code or name), so nothing is duplicated; new departments get sections A, B, C like the original ones. A department never has two subjects with the same name; spelling, case and punctuation variants count as the same subject. The same subject name can exist in two departments, for example *Embedded Systems* in CSE, ECE and EEE. Every subject has a unique code, for example `CSE-04`. The list is in `server/src/config/subjectCatalogue.js`; after the first start, Management maintains it in the app.

**Management → Subjects & faculty** (management only; the server refuses everyone else):
- **Faculty allocation:** every faculty member with department, specialization and assigned subjects. Filter by department, specialization or subject; search by name or employee ID. *Assign subjects* sets the department, the specialization and any number of subjects (from any department). The × on a subject removes it. One row per faculty member and subject (`UNIQUE` in MySQL); repeated requests never create duplicates. Every change is written to the audit log.
- **Subject catalogue:** add departments; add, rename and deactivate specializations; add, edit and deactivate subjects. Subjects and specializations are deactivated, never deleted, so existing exams keep them. Each subject shows how many faculty teach it, with the list.

**Faculty.** Registration and management approval are unchanged; new faculty stay *pending* until approved. In *Create examination*, the **Subject** list shows only the subjects management assigned to you. The exam is linked to that subject and its department, and the server returns *403 — not assigned* for any other subject, even when the form is bypassed. Faculty cannot change their own or anyone else's assignments. Management may use any active subject. Exams created before the catalogue keep their free-text subject and still open and edit normally. Where the name matched one subject without ambiguity, the update linked them; *DBMS*, for example, became *Database Management Systems*. Students see exams exactly as before (published exams).

The demo faculty accounts (`demo_faculty`, `admin`) are given eight CSE subjects so they can create exams. This happens once, and only on databases with demo data.

### Department-wise subjects and exams for students

- **Department:** students choose it at registration (unchanged). It is stored on the account (`users.department_id`) and read from the database on every request.
- **Dashboard — *My subjects*:** the active subjects of the student's department in the catalogue, with the number of published exams for each. Every department works the same way: a CSE student sees only CSE subjects, an ECE student only ECE subjects, and so on.
- **Examinations page:**
  - Shows only the published exams of the student's department, with each exam's subject name.
  - Exams not linked to any department are general and visible to every student, as before.
  - A **Subject** filter lists the subjects of the student's department, plus *General / other*.
- **Server enforcement**, not only in the browser:
  - The exam list leaves out other departments' exams.
  - Opening one by its address returns *not found*.
  - Starting it returns **403** (`EXAM_NOT_IN_DEPARTMENT`), and so does the pre-exam identity check.
  - Exam reminders go only to students of the exam's department.
  - Publication, schedule, attempt limits and every other existing rule still apply.
- **Department changes:**
  - Only faculty and management can change a student's department, in *Candidates → student → Academic details* (audited). The new department's subjects and exams show on the student's next page load.
  - Students still cannot change their department themselves (the profile is locked after it is completed).
  - An attempt already **in progress** for an exam of the old department can still be resumed and submitted, so no work is lost. A new attempt cannot be started. Past results stay visible to the student.
- **Existing exams:**
  - Exams linked to a catalogue subject belong to that subject's department.
  - The built-in sample exams are linked to their CSE subjects: Data Structures, Database Management Systems, Computer Networks, Programming for Problem Solving. The *Quick Demo Quiz* (mixed topics) stays general.
  - An exam created before the subject catalogue that could not be linked automatically stays general, visible to all departments. To restrict it, open it in *Create / edit examination* and choose its subject.

### Department examinations (at least 5 per department)

- **What is added:** for each of the 15 departments, 5 published sample examinations, each on a subject of that department in the catalogue. Examples: CSE *Operating Systems*, ECE *Digital Electronics*, EEE *Power Systems*, Civil *Surveying*, Mechanical *Thermodynamics*, AI & ML *Machine Learning*, Cyber Security *Cryptography*, Data Science *Data Mining*, IT *Cloud Computing*. The full list is in `server/src/config/departmentExams.js`.
- **Each exam has** a title, its subject, a description, instructions, a duration of 15–20 minutes, 5 multiple-choice questions of 2 marks each (10 marks in total), a 40 % pass mark and up to 3 attempts. Every question has 4 options, one correct answer and an explanation shown in the result. Proctoring works as for every other exam.
- **Stored in the database:** the exams are ordinary rows in `exams` and `questions`, linked to the subject (`subject_id`) and the department (`department_id`). They are not static cards. The dashboard and the Examinations page load them from the server for the signed-in student's department.
- **When they are added:** once, by migration `2026-11-30-02-department-sample-exams`, the next time the server starts. It runs on MySQL and in demo mode.
  - Only departments with **fewer than 5 suitable exams** get samples, and only as many as needed to reach 5. A suitable exam is published and has at least 5 questions, so quick 1-question test exams do not count.
  - A sample is skipped if an exam with the same title already exists in that department.
  - Nothing is deleted or changed. The migration is recorded, so restarting adds nothing again.
  - Example: CSE already has 3 built-in samples with 10 questions each (the 4-question *Programming Fundamentals* sample does not count), so it gets 2 more. Other departments get 5 each, unless they already have suitable exams of their own.
- **Who can change them:** management can edit, unpublish or archive them like any exam. Faculty still create exams only for their assigned subjects, and management keeps its existing permissions.
- **Students:** the department rule above applies. A CSE student sees CSE exams, an ECE student ECE exams, and so on. Another department's exam cannot be opened or started. Publication, schedule and attempt limits apply as before.

### Digital hall ticket with live face verification (before every exam)

**What the student does**
1. Open an exam → camera check, calibration and instructions as before → **Start exam**.
2. **Identity verification** page: a live camera preview, a short notice with a consent box, and **Capture photo & verify**. The page captures a fresh picture and checks 3 live frames of the face.
3. **Result:**
   - **Verified:** the **hall ticket** is shown.
   - **Not a match:** "Verification failed: the face in the camera does not match the saved profile photograph…". The exam cannot be started, and the check is recorded for faculty review.
   - **Unclear face, two faces, a photo held up, or camera off or denied:** a specific message, and **Capture again** or **Allow camera**.
   - **No usable profile photo:** "Upload a clear photo of your face on your profile page" with a link to *My profile*.
4. **Hall ticket:**
   - **Header:** *Geethanjali Institute of Science and Technology*, *ONLINE EXAMINATION HALL TICKET*, and a unique **hall ticket number** such as `GIST-CSE-202612-W3GPHGMW`.
   - **Student details:** name, registration number and department, all from the account.
   - **Photograph:** always the **saved profile photograph**, never the live capture.
   - **Examination details:** exam, subject, date and time (from the schedule, or "open now"), duration and maximum marks.
   - **Buttons:** *Print hall ticket*, and **Start Examination**.
5. **Start Examination** creates the attempt. **The timer starts at this moment.** Monitoring, calibration, AI proctoring, autosave, violations and the 3-violation rule then work exactly as before.

**Rules the server enforces (no bypass)**
- A **new attempt** starts only with a hall ticket that is valid for this student and this exam. Without one, `POST /api/attempts` answers `409 HALL_TICKET_REQUIRED`. The ticket must also be:
  - issued in the last **30 minutes** (`HALL_TICKET_VALID_MINUTES`);
  - **unused**, since a ticket starts one attempt only;
  - issued for the profile photo saved **now** (a changed photo needs a new verification).
- **Resuming** an attempt already in progress needs no new ticket; that attempt was already verified.
- Verification is allowed only for a **published exam of the student's own department** that is open and has attempts left, using the same rules as starting.
- Students cannot change their name, registration number, department or photo through the hall ticket; it only displays them.

**How the face comparison works**
- **Reference (saved profile photo):** computed **on the server** from the photo stored in the database. It uses the FaceRes model of `@vladmandic/human` (the same model as the other face checks) with the TensorFlow.js **WebAssembly** backend, so there is no native build and it works on Windows.
  - It is computed when the student saves the photo (in the background), and again whenever the photo changes.
  - It is stored **AES-256-GCM encrypted** in `profile_photos.face_ref` and never returned by any API.
- **Live capture:** the student's browser computes the face data (1,024 numbers per frame) and the anti-spoofing/liveness scores from 3 live frames. **No image is uploaded or stored**; the captured picture is shown on the page only, and discarded.
- **Decision**, by cosine similarity per frame. A saved photo and a webcam frame are different pictures, so the bar is lower than webcam-vs-webcam (0.68):
  - **Verified:** at least 2 frames reach **0.57** or more, none is below 0.50, and the live-face check passes.
  - **Not a match:** at least 2 frames are **below 0.50**.
  - **Uncertain:** anything else. The student is asked to capture again; it is **never** approved.
  - The thresholds can be changed with `HALL_TICKET_MATCH_THRESHOLD` and `HALL_TICKET_MISMATCH_BELOW`.
- **Why 0.57.** I measured the server model on 18 public, labelled photos of 8 people, giving 153 pairs. These were the example photos of the open-source `face_recognition` project, used for this test only and not included in the project.
  - Same person, different photos: similarity **0.58–0.95**.
  - Different people: at most **0.54**.
  - At 0.57: **18 of 18** same-person pairs accepted, **0 of 135** different-person pairs accepted.
- **Records:** every check (decision, similarity, time) goes to `identity_events` (phase `hall-ticket`) and the audit log. The ticket goes to `hall_tickets`, and the attempt keeps `hall_ticket_number`.
- **Separate from the other face features:** the existing faculty face recognition and the optional student **face registration** (biometric enrolment, *Verify identity* before an exam, re-checks during it) are unchanged and separate.

**Limitations (honest)**
- A face match is a **risk signal, not proof**. The 0.57 threshold rests on a small public photo set, not on your students.
  - Old, low-quality or heavily filtered profile photos, poor lighting, or a very different look (beard, glasses) can make a genuine student *uncertain*. They can capture again, or upload a clearer recent photo.
  - **Test it with your own students' photos and cameras**, and adjust the thresholds if needed.
- As with the other face checks, the live face data is computed in the browser, so a modified browser could send fake numbers. The reference is computed on the server and cannot be faked that way. Anti-spoofing/liveness raises the effort for holding up a photo or screen, but does not make it impossible.
- **A student without a usable profile photo cannot start an exam.** Ask students to upload a clear, front-facing photo in *My profile* beforehand. Demo students created by `npm run demo:data` get a sample portrait.
- To switch the hall-ticket requirement off, for example for a trial run, set `HALL_TICKET_REQUIRED=false`; exams then start as before.

## 4. Commands

Run these in the project folder (the one containing `package.json`).

| Command | Purpose |
|---|---|
| `npm run install:all` | Install server and client packages (first time, or after updating) |
| `npm run setup` | Interactive: MySQL host/port/user/password/database and `GEMINI_API_KEY` (hidden input). Tests the connection, creates the database and tables, generates `JWT_SECRET` and `DATA_ENCRYPTION_KEY`, and writes `server/.env` |
| `npm run db:check` | Shows which `.env` was loaded, the MySQL target (password hidden), whether MySQL is reachable (with the cause if not) and the rows per table |
| `npm run db:init` | Creates the database (if missing) and all tables. Safe to re-run |
| `npm run db:schema` | Regenerates `database/schema.sql` from the schema definition (developers only) |
| `npm run create-management` | Creates (or resets the password of) a management account — the only role that approves faculty |
| `npm run demo:data` | Adds demo teachers, students and real exam results for presentations (`-- --remove` removes them). See *Demo data for presentations* |
| `npm run dev` | **Start everything for use/development**: API server + website (http://localhost:5173), with setup checks; Ctrl+C stops both |
| `npm run demo` | Build the frontend once and serve everything from the API server (http://localhost:5000) |
| `npm run build` / `npm start` | Production build, then start (`NODE_ENV=production` recommended for deployment) |
| `npm run ai` | **Sends one real request to Gemini** and prints the reply, or the exact problem and how to fix it. Exit code 0 = working, 1 = failed, 2 = no key configured. `npm run ai -- "your question"` sends your own question. (`npm run ai:check` is the same) |
| `npm run loadtest -- --url http://localhost:5000 --students 100 --admin <faculty login> --password <password>` | **Load test:** 100 students take one exam at the same time (sign in, start, save answers, heartbeats, violations incl. automatic submission, simultaneous double submits), then every result is checked. Run it against a **test database** — it creates accounts `LT00001…` and an exam. See section 8 |
| `npm run test:ai-live` | **Real Gemini test of the website chat path**: starts the app on a temporary demo database, signs in as the demo student, sends two messages through `POST /api/chat` (the chat widget's request) and checks the reply and the conversation context. Needs internet and `GEMINI_API_KEY` in `server/.env`; never prints the key; does not touch MySQL |
| `npm run db:migrate` | Upgrades an existing database (adds tables/columns, runs recorded data steps). `npm run db:migrate -- --dry-run` only shows what would change |
| `npm test` | Backend and client tests (backend uses demo storage unless `MYSQL_TEST_URL` is set) |
| `MYSQL_TEST_URL=mysql://user:password@127.0.0.1:3306 npm test` | Runs **every** backend test against real MySQL; each test gets its own temporary `proctor_test_*` database. The user needs permission to create and drop those databases |
| `npm run test:mysql` | Only the MySQL schema/storage tests (also needs `MYSQL_TEST_URL`) |
| `npm run create-admin -- --username faculty --email you@college.edu --password '<10+ chars>' --name 'Exam Coordinator'` | Create or reset a faculty account in the active database |
| `npm run migrate:json` | Copy records from `server/data/demo-db.json` into MySQL |
| `npm run migrate:mongo -- "<mongodb uri>"` | Copy records from the previous MongoDB/Atlas version into MySQL |
| `npm run seed` | **Deletes all data** (keeps the tables) and re-seeds demo data. Refused in production unless `--force` is passed |

On Windows PowerShell, set a variable for one command like this: `$env:MYSQL_TEST_URL="mysql://root:pass@127.0.0.1:3306"; npm test`.

---

## 5. Environment variables

`npm run setup` writes these for you. You can also copy `server/.env.example` to `server/.env`.
- The server always reads **`server/.env`** (then a root `.env`), whichever folder you start it from.
- Real environment variables take precedence over the file.
- Never commit or share `.env`; it is in `.gitignore`. On a hosting platform, set these in its environment settings instead.

| Variable | Required | Description |
|---|---|---|
| `MYSQL_HOST` | **yes** | MySQL server address; `127.0.0.1` for this computer |
| `MYSQL_PORT` | – | Default `3306` |
| `MYSQL_USER` | **yes** | e.g. `root` or `proctor` |
| `MYSQL_PASSWORD` | **yes** | The MySQL user's password (in single quotes if it contains `#` or spaces) |
| `MYSQL_DATABASE` | **yes** | e.g. `proctorexam` (letters, digits, `_`). **If empty, development runs in labelled demo mode** |
| `MYSQL_SSL` | – | `true` for cloud MySQL that requires TLS (`MYSQL_SSL_REJECT_UNAUTHORIZED=false` only for self-signed test servers) |
| `MYSQL_CONNECTION_LIMIT` | – | Connection pool size (default 10) |
| `REQUIRE_MYSQL` | – | `true`: development also refuses to start without `MYSQL_DATABASE` |
| `ALLOW_DEMO_FALLBACK` | – | Development only. `true`: if MySQL is configured but unreachable, use demo storage (labelled) instead of refusing to start |
| `NODE_ENV` | prod | `production` turns on strict checks: MySQL, `JWT_SECRET` and `DATA_ENCRYPTION_KEY` are required, there is no demo fallback, and demo accounts are off |
| `PORT` | – | API port, default `5000`. `npm run dev` and the website's `/api` forwarding read it from `server/.env` automatically |
| `JWT_SECRET` | **prod** | Long random string used to sign sessions (generated by `npm run setup`) |
| `DATA_ENCRYPTION_KEY` | **prod** | 64 hex characters used to encrypt mobile numbers (generated by `npm run setup`). **Back it up**: without it, stored mobile numbers cannot be decrypted |
| `ALLOW_STUDENT_REGISTRATION` | – | `false` disables the public registration page |
| `FACULTY_EMAIL_DOMAINS` | – | Comma-separated domains allowed for teacher sign-ups |
| `TRUST_PROXY` | – | `1` when behind a reverse proxy or load balancer |
| `SEED_DEMO_DATA` | – | `true` creates demo accounts and exams in production (demonstrations only) |
| `FACULTY_MATCH_THRESHOLD` | – | Face-recognition similarity needed to recognise enrolled faculty (default `0.68`, allowed 0.6–0.95). Do not lower it without testing — see section 10 |
| `HALL_TICKET_REQUIRED` | – | `true` (default): a new exam attempt needs a hall ticket from a live face match with the saved profile photo. `false` switches it off |
| `HALL_TICKET_MATCH_THRESHOLD` / `HALL_TICKET_MISMATCH_BELOW` | – | Live capture vs profile photo: verified at ≥ `0.57` on 2+ frames, mismatch below `0.50`, uncertain in between (never approved). Change only after testing with your own photos and cameras |
| `HALL_TICKET_VALID_MINUTES` | – | How long an issued hall ticket can be used to start the exam (default `30`) |
| `FACE_MODELS_DIR` | – | Where the server finds the face models (default `client/public/models`) |
| `FACULTY_MIN_REAL` | – | Anti-spoofing score a face must reach to count as a live person, not a photo/screen (default `0.5`, allowed 0.2–0.9) |
| `BCRYPT_THREADS` | – | Worker threads for password checks (default: CPU cores, or cores − 1 above 2 cores; max 8) |
| `SHOW_DEMO_CREDENTIALS` | – | `true` lists the demo accounts on the sign-in page (local demonstrations only; off by default in every mode) |
| `GEMINI_API_KEY` | – | Enables AI features (server-side only) |
| `GEMINI_MODEL` | – | Default `gemini-3.8-flash`; an available Flash model is chosen automatically if it is unavailable |
| `GEMINI_TIMEOUT_MS` / `GEMINI_MAX_RETRIES` | – | Request timeout (default 45 s) and retries for rate limits / temporary Google errors (default 2) |
| `CODE_EXECUTION_PROVIDER` | coding | `judge0` |
| `JUDGE0_URL` | coding | e.g. `http://localhost:2358` or `https://judge0-ce.p.rapidapi.com` |
| `JUDGE0_AUTH_TOKEN` / `JUDGE0_RAPIDAPI_KEY` / `JUDGE0_RAPIDAPI_HOST` | coding | Judge0 authentication |
| `JUDGE0_LANGUAGE_IDS` | – | JSON override of language IDs, e.g. `{"python":71,"java":62,"javascript":63}` |

---

## 6. Gemini setup (AI assistant)

### Get a key and add it (2 minutes)

1. Open **Google AI Studio**: <https://aistudio.google.com/app/apikey> and sign in with a Google account.
2. Click **Create API key** (choose or create a project when asked) and copy the key.
3. Open `server/.env` in Notepad and set the line
   ```
   GEMINI_API_KEY=paste-your-key-here
   ```
   No quotes or spaces are needed. **Never** put the key in the `client` folder, in a README, in a screenshot or in a chat message, and never commit `.env`. (`npm run setup` can also ask for it with hidden input.)
4. Test it — this sends **one real request** to Google:
   ```
   npm run ai
   ```
   Success prints `SUCCESS — Gemini answered in 1.2 s using model "gemini-3.8-flash":` followed by the model's actual reply (exit code 0). A failure prints `FAILED [CODE]: reason` plus a hint (exit code 1); no key prints setup instructions (exit code 2). The key itself is never printed. Common codes:

   | Code | Meaning / what to do |
   |---|---|
   | *(not configured)* | Add the key to `server/.env` (step 3) |
   | `AI_BAD_KEY` | Google rejected the key (mistyped, deleted or expired) — copy it again or create a new one |
   | `AI_KEY_BLOCKED` | Google blocked the key because it was reported as leaked — create a new key |
   | `AI_API_DISABLED` / `AI_PERMISSION_DENIED` / `AI_PRECONDITION` | The key's project cannot use the Gemini API (API disabled, region or billing). Creating the key in AI Studio enables the API automatically |
   | `AI_RATE_LIMITED` | Too many requests per minute — retried automatically, then asks you to wait |
   | `AI_QUOTA_EXCEEDED` | The daily / free-tier quota is used up — wait for the reset or enable billing |
   | `AI_MODEL_UNAVAILABLE` | The models your key can use are listed — set one as `GEMINI_MODEL` |
   | `AI_TIMEOUT` / `AI_NETWORK` | Google could not be reached in time (internet, firewall or proxy). Behind a proxy, set `HTTPS_PROXY` and `NODE_USE_ENV_PROXY=1` |
   | `AI_OVERLOADED` / `AI_SERVICE_ERROR` | Temporary problem at Google — try again later |
5. Test the **website's chat path** with real Gemini: `npm run test:ai-live` (expected: `Gemini (…) replied through /api/chat: PROCTOREXAM-OK` and `# pass 1`). Then start the app (`npm run dev`), sign in as a student, open the chat button (bottom right) **outside an exam** and ask a question — the answer comes from Gemini through the server. During an exam the assistant is refused by the server unless the exam allows it.
6. Restart the server if it was running. The faculty dashboard shows **AI assistant: Working** only after a real reply has been received; a key that has not yet answered is shown as *Key set · not yet verified*, and a failure as *Error · CODE*.

The assistant answers questions about:
- Java, Python and JavaScript;
- data structures and algorithms;
- core CS subjects (DBMS, OS, networks, OOP);
- how to use the platform;
- for students, their own performance: their aggregate analytics are sent as context;
- for faculty, exam design and report interpretation.

In the chat, every failure shows the specific reason. *Try again* appears only where retrying can help (rate limit, timeout, network, Google overloaded); configuration problems (missing or invalid key) say what an administrator must fix. The typed message is kept. The assistant never substitutes canned or demo answers.

What Gemini is used for:
- The floating chat assistant.
- Drafting MCQs and coding problems (statement, constraints, examples, hidden tests, reference solution, suggested difficulty).
- Student and exam report summaries.
- Optional code hints, only when an exam explicitly enables them.

Safeguards:
- **Gemini never decides marks.** All scoring is deterministic.
- Drafts must be ticked *Reviewed* before they can be added to an exam.
- AI test cases can be verified by running the reference solution through Judge0.
- During a live exam the assistant is **disabled by default**. The server enforces this; it is not just hidden in the UI.
- An exam may allow "concepts only" help, where the assistant is instructed never to answer exam questions.
- Only the current user's own aggregate analytics are sent as context. Passwords, tokens, answer keys, hidden tests and other students' data are never sent.
- Chat history is stored per user, capped at 40 messages, and can be cleared.

Without a key, the chat shows *"The AI assistant is not configured on this server. An administrator can enable it by setting GEMINI_API_KEY."*. Every other AI feature shows a similar message and all other features work normally.

---

## 7. Code execution setup (Judge0)

Student code is executed **only by Judge0**, which runs each program in an isolated sandbox with CPU-time, wall-time and memory limits. The Express server never runs submitted code: no `eval`, and no `child_process` for student code.

**Option A — self-hosted Judge0 CE** (requires Docker; recommended for institutions):

Follow the official deployment guide for the current release at <https://github.com/judge0/judge0> (releases page → "Deployment procedure"). At the time of writing it is roughly:

```bash
# download and unzip the latest judge0-vX.Y.Z.zip from the GitHub releases page, then:
cd judge0-vX.Y.Z
# set REDIS_PASSWORD and POSTGRES_PASSWORD (and optionally AUTHN_TOKEN) in judge0.conf
docker compose up -d db redis && sleep 10 && docker compose up -d
```

Then set:

```
CODE_EXECUTION_PROVIDER=judge0
JUDGE0_URL=http://<judge0-host>:2358
JUDGE0_AUTH_TOKEN=<token, if AUTHN enabled>
```

**Option B — RapidAPI-hosted Judge0 CE:**

```
JUDGE0_URL=https://judge0-ce.p.rapidapi.com
JUDGE0_RAPIDAPI_KEY=<key>
```

Check that language IDs match your instance (`GET {JUDGE0_URL}/languages`). The defaults are Python 71, Java 62, JavaScript 63. Java programs must use `public class Main`.

**How coding answers work:**
- **Run** executes the visible examples or custom input. It is not graded and is rate-limited to 20 runs per minute.
- **Submit code** runs all examples and hidden tests. The default limit is 5 submissions per question (configurable per exam).
- Hidden test inputs and outputs are **never sent to students**, during or after the exam; faculty can see them.
- If the execution service is down, the submission is stored for audit but not graded or counted.
- If Judge0 is not configured, students see a setup message and their code is still saved as a draft. Nothing is faked.

**Scoring rule:** each visible example and hidden test is one equally weighted test case.

- **Score:** `marks × passed ÷ total`, rounded to 2 decimal places.
- **Passing a test:** the program must exit normally and its output must match. Before comparing, line endings are normalised and trailing whitespace and trailing blank lines are trimmed.
- **Failures:** compilation errors, runtime errors and timeouts all fail the test.
- **Best submission counts.** A draft that was never submitted is not graded.

To add another provider, implement `{ provider, endpoint, languages, execute() }` and register it in `server/src/services/execution/index.js`.

---

## 8. Deployment (Render, Railway, a VM, etc.)

The server serves the built React app, so one web service is enough.

| Setting | Value |
|---|---|
| Build command | `npm run install:all && npm run build` |
| Start command | `npm start` |
| Environment | `NODE_ENV=production`, `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` (plus `MYSQL_SSL=true` for most cloud MySQL services), `JWT_SECRET`, `DATA_ENCRYPTION_KEY`, `TRUST_PROXY=1`, plus optional `GEMINI_*` and `JUDGE0_*` |
| Health check path | `/api/health` (returns 200 only when the database is reachable) |
| Protocol | Serve over **HTTPS**; browsers block camera access on plain HTTP except `localhost` |

You need a MySQL 8.0+ database the host can reach (for example a managed MySQL service). Tables are created automatically on first start. Then create a faculty account with `npm run create-admin` (in the host's shell, or locally with the production `MYSQL_*` values).

Verified in this build: the production build, startup in `NODE_ENV=production`, the health check, and restart persistence against MySQL 8.0 Community Server on Linux. A specific hosting provider and Windows itself were **not** tested.

---

### Capacity: 100 students at the same time (load test)

**Reproducible test:** `npm run loadtest -- --url http://localhost:5000 --students 100 --admin <faculty login> --password <password> [--spread 60]` against a running server with a **test database** (it creates accounts `LT00001…` and an exam; nothing is deleted). Every simulated student signs in, starts the exam, saves 10 answers with short pauses, sends heartbeats and submits; 30 % log a violation twice at the same moment (must merge into one), 10 % log three qualifying violations (must be submitted automatically, and a later answer refused), and 20 % press *Submit* twice at the same moment (must be evaluated once). Afterwards it checks every attempt in the database: submitted, the right reason, the right number of qualifying violations, every saved answer present, the score recomputed from the answers, and exactly one result per student. `--spread 60` lets students sign in at random times within 60 s (realistic); without it all sign in in the same second (worst case).

**Results here** — one 2-core cloud machine running MySQL 8.0, the server (`NODE_ENV=production`) **and** the load generator; same test, same database:

| | 100 students, all signing in in the same second — *before* | same — *after this version* | 100 students, sign-in spread over 60 s | 200 students, spread over 60 s |
|---|---|---|---|---|
| Start exam (p95) | 27.0 s | **85 ms** | 47 ms | 63 ms |
| Save answer (p95 / p99) | 565 ms / 9.9 s | **63 / 115 ms** | 35 / 57 ms | 49 / 69 ms |
| Heartbeat (p95 / p99) | 770 ms / 15.9 s | **48 / 73 ms** | 35 / 57 ms | 47 / 65 ms |
| Violation (p95) | 583 ms | **84 ms** | 62 ms | 90 ms |
| Submit (p95) | 864 ms | **112 ms** | 87 ms | 97 ms |
| Sign-in (p50 / p95) | 28.9 / 41.3 s | 14.7 / 28.2 s | **0.5 / 0.9 s** | 1.0 / 3.3 s |
| Server errors | 0 | 0 | 0 | 0 |
| Correctness checks | all passed | all passed | all passed | all passed (200 results) |

**November 2026 re-run (this version, with the new features under load)** — same 2-core machine, MySQL 8.0, server in development mode, report emails switched on and delivered to a local test SMTP server, so every submission also produced a PDF report email:

| | 100 students, all signing in in the same second | 100 students, sign-in spread over 60 s |
|---|---|---|
| Sign-in (p50 / p95) | 9.6 / 17.9 s | **0.28 / 0.46 s** |
| Start exam (p95 / p99) | 46 / 89 ms | 15 / 29 ms |
| Save answer (p95 / p99) | 38 / 55 ms | 15 / 27 ms |
| Heartbeat (p95) | 29 ms | 13 ms |
| Violation (p95) | 59 ms | 26 ms |
| Submit (p95 / max) | 78 / 128 ms | 46 / 60 ms |
| Server errors | 0 | 0 |
| Correctness checks | all passed | all passed |
| Server CPU (average / peak, % of one core) | 72 % / 104 % | 66 % / 70 % |
| Server memory (peak) | 179 MB | 186 MB |
| PDF report emails | 100 of 100 delivered (each with a PDF), the last 54 s after the first submission; none twice | — |

**A bug found and fixed by this load test.** The first run showed one problem in 100: two simultaneous *Submit* presses were both evaluated. Cause: the report-email job is scheduled from inside the submission's database transaction, and Node.js carries that transaction's context into the timer; when the job ran it reused a pooled connection that by then belonged to *another* request's transaction, giving that request a stale view. Now a transaction's connection is only used while that transaction is open (`server/src/db/mysqlStore.js`, same fix in the demo store), with a regression test (`server/test/txContext.test.js`) that fails on the old code. After the fix both runs above passed every correctness check, and capacity for 100 concurrent participants is verified **on this machine** for this workload.

**What changed.** Password checks (bcrypt, cost 12, ~0.33 s of CPU each on this machine) ran on the server's main thread, so a burst of sign-ins blocked every other request — answers, heartbeats and exam starts waited behind them. They now run in a pool of worker threads (`server/src/services/passwordPool.js`, same algorithm and cost, existing passwords unchanged), which keeps exams in progress fast during a sign-in rush.

**Limits.** Sign-in remains CPU-bound by design (slow password hashing protects stolen databases): 100 students pressing *Sign in* in the same second need about 33 s of CPU on this 2-core machine, so the last ones wait up to ~30 s. A 4–8-core server divides this by about 2–4 (`BCRYPT_THREADS`), and asking students to sign in a few minutes before the exam avoids it entirely (see the 60-s column). Camera checks (face, gaze, phone) run on each student's own computer, so they add no load to the server. Not tested here: a separate database server, a network between students and server, many exams at once, or more than 200 students.

## 9. Features

**Authentication**
- bcrypt-hashed passwords; JWTs bound to server-side sessions, so logout really ends the session.
- Session persists across page refreshes.
- Client route guards plus server-side role checks on every API route.
- Login throttling; a "session ended" notice on expiry.

**Exams**
- Create, edit, delete safely (blocked once attempts exist — unpublish instead), publish/unpublish, schedule.
- Settings: duration, pass percentage (pass marks shown), attempt limit, AI policy, code submission limit, escalation thresholds, proctoring settings.
- Questions cannot be changed while a candidate is mid-exam; submitted results keep a snapshot of the questions.
- Preview an exam as students see it, with an optional answer key.

**Questions**
- **MCQ:** 2–6 options, correct answer, marks, topic, difficulty, explanation.
- **Coding:** title, statement, input/output format, constraints, visible examples, hidden tests, languages (Python, Java, JavaScript), starter code, time/memory limits, reference-solution verification.
- Questions can be reordered and duplicated. Validation runs on both the client and the server.

**Live exam**
- Timer based on the server deadline, with warnings at 5 and 1 minutes and auto-submit at zero.
- Question palette, mark for review, answers saved on every change, resume after reload.
- CodeMirror editor with run, submit and per-test results.
- Submit confirmation listing unanswered and unsubmitted coding questions.

**Proctoring (all real signals)**
- Browser: tab visibility, window blur/focus.
- Devices: camera and microphone track state.
- Camera models (on the student's device): face presence, multiple faces, head direction, **eye gaze** (after calibration) and **mobile phone detection** — see section 10.
- Audio: sustained microphone level.
- Every event is timestamped and records the question number.
- Streams, the audio context and the models are released on submit, auto-submit, page exit and unmount.

**Violation policy and automatic submission**
- Only **qualifying** violations count towards the limit: tab switch, window lost focus, camera turned off (after a 15 s grace period), no face, multiple faces, head turned away, eyes away from the screen, repeated looking away, mobile phone, prohibited object.
- **Not counted** (shown as *info* on the timeline): calibration problems, poor tracking, pressing Back and choosing to stay, connection lost, resuming after a reload, devices unavailable at the start. Microphone events are recorded but do not count.
- Default limit **3**, configurable per exam (2–20, or 0 = never auto-submit, only flag):

| Qualifying violation | What the student sees |
|---|---|
| 1st | Warning: "violation 1 of 3" |
| 2nd | **Final warning** dialog: one more will submit the exam |
| 3rd | Exam **submitted automatically**; answers saved up to that moment are evaluated; the result page says why |

- The server decides what counts, de-duplicates repeats of the same continuing event (10 s window), and performs the submission inside a locked transaction. A violation, the timer, a manual submit and repeated requests arriving at the same moment produce exactly **one** submission and one result. A submitted attempt cannot be resumed or changed.
- The reason (`manual`, `exit`, `timeout`, `violation_threshold`), the time and the count are stored with the result. Flagging never changes marks and never labels a student as cheating: faculty review the timeline.

**Leaving, Back button, refresh and connection loss (exit policy)**
- **Exit exam** button → "Leave and submit this exam?" → *Submit and leave* submits with reason `exit`; *Stay in the exam* continues.
- **Browser Back** → the same dialog. Choosing to stay keeps the exam open and records an informational event. Back cannot leave the exam without submitting.
- **Refresh / closing the tab** → the browser's own "Leave site?" prompt. If the student leaves anyway, the attempt is **not** submitted: reopening the exam resumes it with saved answers, but the **timer keeps running** on the server, and calibration is repeated. The resume is recorded. When the deadline passes, the server submits it (`timeout`).
- **Connection lost** → a banner appears; answers are kept on the device (browser storage) and re-sent automatically. A reload while offline restores them. Nothing is counted against the student; the outage is recorded as information.
- A heartbeat every 20 s checks the attempt is still open on the server (e.g. submitted from another tab).

**Results and analytics**
- Score, MCQ and coding split, percentage, accuracy, correct/partial/incorrect/unanswered counts, time taken.
- Topic-wise bars with a 70% threshold, question-wise review, coding submissions with code and test results, proctoring log.
- Student analytics: averages, best score, score trend, strengths, weak areas, rule-based recommendations, exam history.

**Faculty**
- Dashboard with flagged and pending-review counts, pending faculty approvals, and live database/AI status.
- Faculty account approval (approve / reject / disable / enable with audit notes).
- Candidate management.
- **Results dashboard**: department / section / batch (as at the time of the attempt), exam, date range, name or roll number, status (submitted, auto-submitted by violation limit or timer, exited, in progress, passed, failed, flagged); class-wise summary; server-side pagination and sorting; CSV export of exactly the filtered rows; per-attempt result and proctoring timeline; student history.
- **Academic structure** page (administrators with all-department access): add or rename departments, sections and batches; deactivate instead of deleting.
- **Data access**: faculty approved with *assigned* access see only their departments/sections in every page, report and export; only all-department administrators can approve faculty or edit the academic structure.
- Proctoring dashboard with search and filters (exam, type, source, severity, flagged, date range).
- Exam reports: question difficulty, topic performance, candidate table.
- CSV export and print on every page.

**AI**
- Chat assistant.
- MCQ and coding drafts with mandatory review.
- Report summaries.
- Optional code hints.

---

## 10. Computer-vision proctoring: what is real, and its limits

### Camera blind spots (read this before relying on camera events)

The exam can only analyse **what is inside the webcam picture**. It cannot detect:
- a phone **below the desk**, on the lap, behind the monitor, beside the camera or anywhere outside the frame;
- a phone **mostly covered** by a hand, very small in the picture (far away), seen edge-on, or in very dark or strongly back-lit conditions (see the measured robustness table below);
- a second screen, notes, earphones or a person **outside the frame**, or someone speaking off-camera (sound content is never analysed);
- anything while the camera is covered or switched off (that itself is recorded as an event).

So the app says **"No phone detected in the visible camera frame"** — never "no phone present". The pre-exam **System check** measures lighting, connection, browser support and model availability so students can fix problems before starting, and every camera event is a **signal for faculty review**, shown as *confirmed* (rule-based or high-confidence) or *uncertain* (object detection below 60 % confidence).


| Signal | Model / API | Default | Validated here |
|---|---|---|---|
| No face visible ≥ 5 s | BlazeFace (Google, Apache-2.0) | on | Yes — empty camera feed logged NO_FACE after 5.4 s |
| Multiple faces ≥ 3 s | BlazeFace | on | Yes — group photo: 3 faces detected, logged after 3.8 s; single portrait: 1 face, no event |
| Head turned away ≥ 5 s (yaw > 30° or pitch > 25° from the calibrated position) | FaceMesh head pose | on | Angles verified on sample photos; sustained-event logic unit-tested |
| **Eyes away from the screen** ≥ 4 s, or ≥ 5 glances of ≥ 1.2 s within 60 s | FaceMesh + **Iris** landmarks, compared with the student's 5-point calibration | on | Partly — see *Eye-gaze monitoring* below |
| **Mobile phone** in view (2 of 3 checks ≥ 35 %, sustained 2 s) | **YOLOX-S** (default) or YOLOX-Tiny, COCO class 67 "cell phone" (Megvii, Apache-2.0), ONNX Runtime Web in a Web Worker | **on** | Yes — offline on COCO, in the browser, and end to end; **not with a physical phone** (see below) |
| Sustained audio level ≥ 8 s | Web Audio RMS level | on | Logic unit-tested; no speech content analysed |
| Face verification (identity), speech analysis | — | — | **Not implemented** |

### Mobile phone detection

**Why it was not working (root causes found and fixed in this version)**
1. **It never ran under `npm run dev`.** ONNX Runtime loads its WebAssembly glue file `/ort/ort-wasm-simd-threaded.mjs` with a dynamic `import()`. Vite's development server refuses imports of files in `public/` (it answers them with HTTP 500), so the model failed with *"no available backend found … Failed to fetch dynamically imported module"* and the panel showed *Phone check: unavailable*. Earlier tests used the production build (`npm run demo`), where it worked, so this was missed. Fixed with a small Vite plugin that serves `/ort/*` directly (`client/vite.config.js`); verified in the browser under `npm run dev`.
2. **`ENOENT … ort-wasm-simd-threaded.wasm`.** The copy step assumed a fixed path and crashed when the website packages were not installed (e.g. `npm install` run only in the project folder). `client/scripts/copy-ort.mjs` now finds the installed package, checks both files, re-copies when the version changes, and prints the exact fix. The phone worker also checks the files and reports *"ONNX Runtime file … is missing"* instead of a vague error. A loading failure is always shown as **unavailable**, never as "no phone".
3. **Low sensitivity.** YOLOX-Tiny at confidence 0.45 found a phone in only 30 % of COCO photos containing one (12 % when the phone was small). The default is now **YOLOX-S** at **0.35**, which finds 53 % (38 % small) with the same false-alarm rate (table below).

**What runs.** On each check (default every 1.5 s) one webcam frame is letterboxed to 640×640 and run through YOLOX-S (`client/public/models/yolox_s.onnx`, 35 MB, official release, SHA-256 verified) in a Web Worker with ONNX Runtime Web. Only class 67 "cell phone" is used; the worker verifies the label map and the output shape (1×8400×85) with a warm-up frame first.
- **Threads:** the app sends cross-origin-isolation headers, so the detector uses 2–4 CPU threads (measured 1.6× faster with 2 threads). Without isolation it uses one.
- **Slow computers:** if YOLOX-S takes more than 2.5 s per check (median of the first four), it switches to **YOLOX-Tiny** (`yolox_tiny.onnx`, 416×416), says so on the student's panel and records an informational *"Phone check switched to faster model"* event for faculty. Faculty can also choose YOLOX-Tiny per exam (Exam editor → Proctoring → Detection model).
- **Event rule:** `PHONE_DETECTED` is recorded when a phone is found at confidence ≥ 0.35 in 2 of the last 3 checks **and** this lasts at least 2 s. One event per continuous episode (20 s cooldown), so a phone left in view does not produce a stream of violations. It is a **qualifying** violation (counts towards the 3-violation limit). Stored: time, question, duration, peak confidence, model.
- The panel shows *Phone check: YOLOX-S · N threads · x s per check*, the confidence while a phone is in view, and warnings for a very dark or covered camera.
- **On the exam's camera preview** a box is drawn around every phone the detector sees (red at or above the exam threshold, amber below it) with a **"Phone detected · NN %"** warning, so the student sees immediately what was detected. The Camera check page shows the same boxes on an un-mirrored picture.
- **Automated test with the real model** (`client/src/proctoring/yoloxModel.test.js`, part of `npm test`): runs the bundled YOLOX-S and YOLOX-Tiny files with the browser's own pre/post-processing code on 4 real phone photos and 2 phone-free photos with people (`client/test-assets/phone`, COCO, CC BY 2.0). Result: YOLOX-S finds all 4 phones (they cover 9 %, 2.4 %, 1.4 % and 0.9 % of the picture) at 82–90 % confidence with the box on the phone (overlap 0.73–0.98), and gives no alarm on the phone-free photos; YOLOX-Tiny misses one. It also verifies the model files' checksums.
- Existing exams that still had the old defaults (Tiny, 0.45) were moved to YOLOX-S 0.35 by migration `2026-10-22-05`; exams where faculty had changed the phone settings were left as they were.

**Measured accuracy** — COCO val2017: all 214 images containing a phone, and 1,000 random images without one, same preprocessing as the browser. "Found" = a phone box overlapping the real phone (IoU ≥ 0.3) in that **single frame**:

| Model, confidence | All phones | Phone < 1 % of image | 1–2 % | 2–5 % | ≥ 5 % | Phone-free images flagged | CPU time |
|---|---|---|---|---|---|---|---|
| YOLOX-Tiny, 0.45 (old default) | 30 % | 12 % | 60 % | 36 % | 68 % | 0.2 % | 177 ms |
| YOLOX-Tiny, 0.35 | 36 % | 16 % | 64 % | 55 % | 73 % | 0.4 % | 177 ms |
| **YOLOX-S, 0.35 (new default)** | **53 %** | **38 %** | **72 %** | **82 %** | **78 %** | **0.5 %** | 402 ms |

(130 of the 214 phones cover under 1 % of the image; group sizes for 1–2 %, 2–5 % and ≥ 5 % are 25, 22 and 37, so those percentages are approximate. CPU time: one thread of the test machine, native.)

- **Browser = reference:** on 40 test images the in-browser YOLOX-S pipeline gave the same decision as the Python reference in 40/40 cases (mean score difference 0.003).
- **End to end in the browser (`npm run dev`):** a fake camera showing a person holding a phone → *"Mobile phone detected"* about 20 s after the exam started (this test machine is slow: 2.6 s per check with 2 threads; a typical laptop is several times faster).
- **Not tested here: a physical webcam and a real phone.** Use the manual test below.

**Robustness (distance, orientation, lighting, partial cover).** Measured on the 84 COCO val2017 photos in which the phone covers at least 1 % of the picture (closer than about 1 m in webcam terms), each transformed as listed; false alarms on 500 phone-free photos. Single frame, confidence ≥ 0.35:

| Condition | YOLOX-S (default) | YOLOX-Tiny |
|---|---|---|
| Original photo | **77 %** (false alarms 0.2 %) | 65 % |
| Farther away (picture shrunk to ½) | **70 %** | 55 % |
| Much farther (shrunk to ⅓) | **51 %** | 31 % |
| Whole picture tilted 30° | **64 %** | 58 % |
| Whole picture turned 90° | **48 %** (false alarms 0.0 %) | 32 % |
| Dim light (40 % brightness) | **76 %** (false alarms 0.2 %) | 56 % |
| Very dark (20 %) with sensor noise | **55 %** (false alarms 0.4 %) | 51 % |
| 30 % of the phone covered (hand/fingers) | **61 %** | 54 % |
| 50 % of the phone covered | **61 %** | 44 % |

Reading: distance and darkness lower detection gradually; with the whole scene turned sideways a phone is found about half the time, and a phone partly hidden in a hand about 6 times in 10; false alarms stay at or below 0.4 % of phone-free frames in every condition tested. Because an event needs the phone in 2 of 3 checks, a phone that stays in view for several seconds is caught more often than these single-frame figures; a quick glance at a hidden phone can be missed.

**Distance and direction — what a webcam can and cannot do.** A requirement of "any phone within 1 metre, in any direction" **cannot be met with one webcam**: the camera only sees what is in front of it (roughly a 70° cone). Phones behind the student, beside the laptop, on the lap or under the desk are invisible to it, and no software can change that. Within the camera's view, the phone's size in the picture decides detection. For a typical laptop webcam (about 70° wide, 640×480) and a phone facing the camera:

| Distance from camera | Phone's share of the picture | Expected per-frame detection (YOLOX-S) |
|---|---|---|
| 40–60 cm (held up near the face or above the keyboard) | about 2–4 % | about 8 of 10 frames |
| 60–80 cm | about 1–2 % | about 7 of 10 |
| about 1 m (far side of the desk) | under 1 % | under 4 of 10 — often missed |

Edge-on, partly covered or dark phones in dim light are detected less often. Because an event needs 2 of 3 checks, a phone that stays in view for several seconds is caught much more reliably than a single frame suggests; a brief glance at a phone may be missed.

**Recommended camera set-up (tell students before the exam):** laptop or webcam directly in front, tilted so the picture shows the face **and the desk surface / keyboard area**; light in front of the student, not behind; nothing between the camera and the desk. For wider coverage an institution would need a second camera (e.g. a phone camera filming the room from the side) — **not implemented** in this project.

**Manual test with a real webcam and phone (10 minutes) — please do this before relying on it:**
1. As faculty, open an exam → Proctoring: *Mobile phone detection* on, model **YOLOX-S**.
2. As a student, start the exam (`npm run dev` → http://localhost:5173). Wait until the panel shows **Phone check: Active** and *YOLOX-S · … s per check* (the first load downloads 35 MB).
3. Hold the phone with the screen or back facing the camera, about **40 cm** away, beside your face, for 5 s. Expected: *Phone in view NN %* and within about 5 s a red **"Mobile phone detected"** warning (this counts as a violation — use a test exam).
4. Put it away for 30 s (no new event), then repeat: on the desk in front of the keyboard (~50 cm), at the far edge of the desk (~80–100 cm), edge-on, and in dim light. Note which positions are detected.
5. As faculty, open the attempt's *Proctoring timeline*: each detection shows time, duration, confidence and model.

### Eye-gaze monitoring

**How it works.**
1. **Calibration** before the exam (and again after a reload): the student follows a dot to the centre and the four edges of the screen (about 7 s). This records *their own* range of iris positions and head direction while looking at *their* screen, so reading anywhere on it is normal.
2. During the exam, each frame (about once per second) gives the iris position between the eye corners (from FaceMesh + Iris, 478 landmarks) and the head direction.
3. Each frame is classified as *on screen*, *eyes away* (outside the calibrated range plus a margin of 0.12 eye widths horizontally, 0.16 vertically), *head turned* (beyond 30° yaw / 25° pitch from the calibrated position) or *unknown* (blink, eyes too small in the image, no face).
4. An event is logged only when a condition is **sustained**: eyes away for 4 s (`GAZE_AWAY`), head turned for 5 s (`LOOKING_AWAY`), or 5 glances of 1.2 s or more within 60 s (`REPEATED_LOOKING_AWAY`). Gaps shorter than 1 s (blinks, a dropped frame) do not end an episode; single frames never count. Each event stores time, duration, confidence, head angles and the gaze reading.
5. If tracking is poor for 20 s (eyes too small, bad light), an informational `TRACKING_DEGRADED` event is recorded — never a violation. Missing face is `NO_FACE`, handled separately.
6. After 3 failed calibrations the student may continue without gaze calibration — but only while the readiness checks (live camera, one well-placed face) pass: eye gaze is then **not** monitored, all other checks continue, and the timeline shows *Calibration failed — continued without it*.
7. **Readiness checks before calibration (every exam with camera checks):** camera stream live, face models loaded, exactly one face, face centred, distance, facing the camera and lighting are measured live (about once a second, same models). *Calibrate* is enabled only when they pass, and *Start exam* stays disabled until calibration has succeeded (or was explicitly skipped as above). Calibration belongs to one exam page and one camera stream: opening another exam, reloading, or a lost/replaced camera stream requires calibrating again. Camera permission denial, a disconnected camera, a calibration time-out and a face-model loading error (with a *Retry* button, 90 s limit) are each shown with their own message. If the camera is not on and the exam allows starting without it, the existing rule applies (recorded as *Started without camera*).

**What was measured (honestly).** Tested with the bundled models on still photos and synthetic video in headless Chromium; **not with a live webcam and a real person moving their eyes.**

| Check | Result |
|---|---|
| Iris landmark pairing | In the bundled model package, iris point 468 lies in the eye whose corners are 362/263 (the reverse of MediaPipe's documentation) on **every** test face (40+). The code now matches each iris to the eye it lies in. (Found during this upgrade; the earlier pairing gave wrong single-eye and turned-head readings.) |
| 5 faces looking at the camera, eye width 18–29 px, head yaw −20° … +2° | Gaze readings −0.07 … +0.03 — inside the calibration margin (0.12). No dependence on head yaw was measurable, so head-turn compensation is **off** by default (configurable per exam) |
| Synthetic iris shift (iris pixels moved left/right by 10–20 % of the eye width in a photo) | Faces with 24–30 px eyes: readings moved in the correct direction and order, but by only 9–43 % of the edit. Faces with 16–19 px eyes: one correct, one moved the wrong way — one reason eyes under 20 px are not used. Photo edits are not real eye movements, so this does not establish real-world sensitivity |
| Eyes smaller than 20 px in the image (sitting far away, low resolution) | Not used for gaze (reported as degraded tracking) — measurements at 6–13 px were unreliable |
| Browser, end to end (fake camera with a still face for ~70 s after calibration) | 0 gaze or head events (no false positives); after the face left the picture, `NO_FACE` after 5.1 s |
| Sustained/grace/glance/blink/calibration logic | 21 unit tests |

**Limits.** A normal webcam sees each eye at roughly 15–40 pixels wide, so gaze is approximate: it can tell "looking at the screen" from "looking well away for several seconds", not exactly where someone looks. It cannot see anything outside the camera's view (notes below the desk, a second screen behind the camera may look "on screen"), and glasses with strong reflections, low light or backlight reduce reliability (tracking is then reported as degraded rather than as violations). Camera events are **signals for faculty review, not proof** of cheating.

**Manual test with a real webcam (10 minutes) — please do this before relying on gaze:**
1. Create a test exam (Proctoring: camera checks on, eye gaze on), sign in as a student, allow the camera.
2. Calibrate, following the dot. Expected: *Calibration complete … quality: good, 4/4 screen edges measured*.
3. Read the questions normally for 1 minute, including the corners of the screen. Expected: **no** gaze events.
4. Look at your phone/desk below the screen for 6 s, then at a wall to the side for 6 s. Expected: one *Eyes away from the screen* warning each (they count as violations — use a test exam).
5. Blink often and glance away briefly (< 1 s) a few times. Expected: nothing.
6. Turn your head clearly to one side for 6 s. Expected: *Head turned away*.
7. Repeat steps 3–4 with glasses, in dim light and sitting further back, and note the results.
8. As faculty, open the attempt's *Proctoring timeline* and check the times, durations and confidence values.

### Authorized faculty recognition

**What it does.** When a second face appears in a student's camera, the exam normally records *Multiple faces* (a qualifying violation). If that person is an **enrolled and verified faculty member** (e.g. an invigilator checking on the student), the server recognises them and records **"Authorized faculty present: <name>"** with a timestamp — informational, **not counted** — and the student sees *Authorized faculty detected*. Phone detection, eye gaze, head direction, face absence and tab/focus checks continue unchanged.

**How it works**
1. **Enrolment (faculty, optional):** menu **Face recognition** → read the consent text and tick it → *Use webcam* (capture 2–5 photos) or *Upload photos*. Each photo is checked in the browser (exactly one face, large and clear enough). Only the **face descriptors** (1,024 numbers per photo, FaceRes model) and **one 160×160 face thumbnail** are sent; the photos themselves are not uploaded. Photos of different people, or of an already-enrolled colleague, are refused.
2. **Verification (administrator):** **Faculty accounts → Face recognition enrolments**: an all-department administrator compares the thumbnail with the person (e.g. staff ID) and presses *Verify* (or *Reject*). A faculty member cannot verify their own enrolment while another administrator exists. Pending, rejected, disabled or deleted accounts are never matched.
3. **During an exam:** only while **two or more faces** are visible, the student's browser computes descriptors for the faces it sees and sends them to the server. **Matching happens on the server** against the encrypted faculty templates, which never leave the server. A face counts as faculty only if:
   - its similarity to that person's enrolment is ≥ **0.68** and at least **0.05** above any other enrolled person;
   - the anti-spoofing model rates it as a live face (≥ 0.5, i.e. not a photo or screen);
   - every other face but one (the student) is also verified faculty;
   - and this repeats in **3 of the last 5 checks**.
   Anything less is *uncertain* → the normal *Multiple faces* rule applies. If the violation was logged while the check was still running, it is re-classified as not counted once the faculty member is verified (an exam already submitted automatically is never reopened).

**Privacy and data protection.** Enrolment is voluntary and needs explicit consent (text and version stored with the date). Descriptors and thumbnail are stored **encrypted** (AES-256-GCM with `DATA_ENCRYPTION_KEY`) in `face_enrollments`; no endpoint returns descriptors; students' browsers never receive them, and responses to students contain only the verified faculty name (no scores). Faculty can **delete their face data** at any time (*Delete my face data*), and it is deleted with the account. Students' own face descriptors are computed only while a second face is visible, used for the comparison and not stored. Inform faculty and students about this processing according to your institution's rules.

**Accuracy — measured, with limits.** Measured with the same model and settings on labelled photos of real people (60 photos, 13 people with several photos each; 137 same-person pairs, 1,633 different-person pairs), at full resolution and at webcam-like resolution (faces about 150–250 px):

| Setting (2 enrolment photos, margin 0.05) | Right person recognised (single check) | Wrong or unknown person accepted |
|---|---|---|
| Threshold 0.60 | 94–98 % | **5–15 %** (unsafe) |
| Threshold 0.65 | 86–96 % | 0 of 1,200 |
| **Threshold 0.68 (default)** | **77–87 %** | **0 of 1,200** |

In the browser (fake camera showing the photos), an enrolled person standing beside the student was recognised (similarity 0.77) and logged as *Authorized faculty present*; an unknown second person was reported as *Multiple faces* and counted.

Two problems were found and fixed during this testing: a face touching the top of the picture got a clipped box (similarity dropped from 0.73 to 0.57, and a second person was sometimes not even counted) — frames now get a grey margin before face detection; and on a slow computer the checks were too far apart to collect 3 votes — the vote window is now 60 s.

**Limits.**
- Not tested with a live webcam here. The anti-spoofing model rejected the *photos* shown by the fake camera (scores 0.47–0.48), as it should for a printed photo or screen. To test the rest of the chain in the browser, the anti-spoofing gate was lowered to 0.3 for that run only (`FACULTY_MIN_REAL`). On 71 genuine photos, 12 scored below 0.5, so a real faculty member is sometimes not confirmed in a single check; the 3-of-5 rule absorbs occasional misses. When unsure, the system reports the second face as usual and faculty review the timeline.
- Faces far from the camera (small), turned sideways, in poor light or partly outside the picture are often not recognised — they are then treated as unknown.
- Recognition is a convenience for invigilators, not an identity guarantee. A determined attacker with a high-quality video of an enrolled faculty member might fool a webcam system; the anti-spoofing model reduces, but does not exclude, this. All events remain visible on the faculty timeline.

**Set-up and test with your webcam (10 minutes):**
1. As a faculty member: **Face recognition** → tick consent → *Use webcam* → capture 3 photos (straight, slightly left, slightly right) → *Submit*.
2. As another all-department administrator: **Faculty accounts → Face recognition enrolments** → compare → *Verify*.
3. As the faculty member: **Camera check** → *Allow camera* → *Start live checks*. The *Faculty recognition test* card should show your name with a similarity ≥ 0.68 when you face the camera; ask a colleague who is not enrolled to appear — they must show *not recognised*. Hold a photo of yourself to the camera — it should show *photo/screen suspected* (if not, raise `FACULTY_MIN_REAL`).
4. Real exam: a student starts a test exam; stand beside them so your face is in their camera for 10 s. Expected: *Authorized faculty detected* for the student, and *Authorized faculty present* on the attempt's proctoring timeline; the multiple-faces event is shown as not counted.

### Student face registration and identity verification

**What it does.** A student registers their face once, on **My profile → Face registration**. Before an exam with camera checks, a registered student runs **Verify identity**; during the exam the face in the camera is re-checked about once a minute. The server compares the face only with **that student's own registration** (1:1) and decides *verified*, *uncertain* or *mismatch*. Every check is stored with a timestamp (`identity_events` table); *uncertain* and *mismatch* are also shown on the attempt's proctoring timeline and flag the attempt for faculty review. They are **never counted** towards automatic submission, never decide anything automatically, and an unknown face is never accepted as the student.

**How it works**
1. **Registration (student):** read the purpose, tick the consent box, *Start camera*. Live checks run on every frame (lighting, exactly one face, centred, distance, facing the camera, clear face, anti-spoofing / liveness). *Capture* takes 3 live frames about 0.6 s apart; every frame must pass. The student reviews the captured face and presses *Register this face* (or *Retake*). There is **no photo upload**.
2. Only the **face descriptors** (1,024 numbers per frame, FaceRes model of `@vladmandic/human`, the same model as faculty recognition), the model scores and one 160×160 face thumbnail are sent. Descriptors and thumbnail are stored **AES-256-GCM encrypted** (`DATA_ENCRYPTION_KEY`) in `student_face_enrollments` and are never returned by any API.
3. One registration per account **and** per registration number (`UNIQUE` in MySQL). A face that matches another student's registration, or an enrolled faculty member, is refused (the other person is never named); a faculty enrolment that matches a registered student is refused too.
4. **Re-registration / deletion:** the student requests deletion on the profile page; management or an all-department administrator approves it under **Face recognition → Student face registrations** (or declines it with a reason). Approval deletes the encrypted data; the student can then register again. Demo staff accounts cannot view or delete real students' registrations. Registration, deletion requests, deletions, declined requests, thumbnail views and blocked duplicates are written to the audit log.
5. **Before the exam:** registered students must run *Verify identity* (3 live frames) after calibration; the server refuses to start the attempt without a check from the last 15 minutes (`IDENTITY_CHECK_REQUIRED`). A failed or uncertain result can be retried; the student may still start, and the attempt is then flagged for review. Students who have not registered start exactly as before; the attempt notes *identity not verified*.
6. **During the exam:** about once a minute, when exactly one face is visible, the browser sends that face's descriptor. *Mismatch* is put on the timeline after 2 consecutive mismatches, *uncertain* after 3 consecutive uncertain checks (each at most once per 5 minutes). All other camera checks (no face, multiple faces, head, gaze, phone) run unchanged on the same frames.

**Thresholds.** Verified: similarity ≥ 0.68 (`FACULTY_MATCH_THRESHOLD`, the value that accepted no wrong person in the labelled-photo test above) and anti-spoofing/liveness ≥ 0.5. Mismatch: below 0.45 (`STUDENT_FACE_MISMATCH_BELOW`). In between: uncertain.

**Limitations (read before relying on it).**
- A webcam face match is a **risk signal for review, not proof of identity**. Lighting, angle, glasses, distance and camera quality change the similarity; a real student may sometimes be *uncertain*.
- The accuracy figures in this README come from the faculty-recognition test on labelled photos. Student 1:1 verification uses the same model and threshold but **has not been measured on a population of real students**. Tests here used synthetic descriptors (capacity, logic) and two sample photos shipped with the model library played as a camera video (end-to-end); see section 11.
- The server cannot prove that descriptors came from a live camera (they are computed in the browser). The UI accepts only live frames, every frame must pass the anti-spoofing / liveness models, and the frames must agree with each other — this raises the effort for a fake, it does not make it impossible.
- Nothing is identified 1:N during exams: the system only answers "is this the registered student?".

**Test with your webcam (10 minutes):**
1. As a student: **My profile → Face registration** → consent → *Start camera* → wait for all checks to show ✓ → *Capture* → *Register this face*.
2. Open a test exam with camera checks: *Allow camera & microphone* → readiness checks → *Calibrate* → *Verify identity*. Expected: *Identity verified*.
3. Ask another person to sit in front of the same account's camera and press *Verify identity*. Expected: **not** verified (mismatch or uncertain).
4. Start the exam as yourself; after about 10 s the sidebar shows *Identity check: Verified*. As faculty, open the attempt's timeline: *Identity verified*.
5. Request deletion on the profile; as a **real** (non-demo) management account approve it under **Face recognition → Student face registrations**; the profile then offers registration again.

### Camera check page — verify everything with your own webcam

**Menu → Camera check** (students and faculty). It uses exactly the same code and models as an exam, but no attempt is created and nothing is sent to the server.
- **Camera:** un-mirrored preview; phone boxes are drawn on it (red = would count, amber = seen but below the threshold) — this shows directly that detections land on the phone.
- **Face, head and eyes:** current state (*Looking at the screen / Eyes away / Head turned / Eyes not measurable / No face / N faces*), face confidence, head turn and tilt relative to the calibration, the eye reading and the allowed area, eye width in pixels and blink state.
- **Phone detection:** model, input size, threads, time per check, confidence, how many recent checks saw a phone, lighting warnings, and the slow-computer fallback note.
- **What an exam would record:** events appear only when an exam would log them (after the required duration; a continuing event appears once), marked *counts* or *info*.

Tested here in a browser with video files as the camera: the readings update continuously; a phone in view gave a red box exactly on the phone and *"Mobile phone detected — counts"* (YOLOX-S, 71 %); the slow-computer fallback is recorded once per session. **Not tested with a physical webcam** (none available here).

**5-minute check with your webcam and phone** (do this once before relying on the camera checks):
1. `npm run dev` → http://localhost:5173 → sign in → **Camera check** → *Allow camera* → *Start live checks* → *Calibrate* (follow the dot).
2. Read normally, including the screen corners, for 30 s → state stays *Looking at the screen*, no events.
3. Look down at the desk for 6 s, then at a wall to the side for 6 s → *Eyes away from the screen* events (or *Head turned away* if you turn your head).
4. Blink often and glance away briefly (< 1 s) → nothing recorded. Cover the camera for 6 s → *No face visible*.
5. Hold your phone about 40 cm away beside your face for 5 s → red box on the phone and *Mobile phone detected*. Repeat on the desk (~50 cm), at the far side of the desk (~80–100 cm), edge-on and in dim light, and note which are detected.
6. Optional: try with glasses and in dim light; note the *Eye width* and state readings.

If a result differs from the expected one, the panel values (eye width, confidence, time per check, lighting) show why.

### Design (all camera checks)
- Models run in the browser from `client/public/models` (face models about 9.5 MB, phone model 20 MB; cached by the browser).
- Frames are never uploaded or stored.
- **Speed (November 2026):**
  - **Face models run in a Web Worker,** so analysis never blocks typing, scrolling or the timer.
  - **Frames are analysed as often as the computer allows,** instead of once a second. The next frame starts 0.65 × the last analysis time after the previous one, at least 100 ms later and never later than the exam's interval. Frames the camera has not yet replaced are skipped.
  - **Software graphics:** computers without GPU acceleration (*SwiftShader*, *llvmpipe*, *Basic Render*) use the TensorFlow.js **WebAssembly** backend. It runs the same models faster than emulated WebGL there.
  - **Phone detection:** the model is loaded while the student reads the instructions. Frames are prepared inside the phone worker, and the next check starts as soon as the previous one finishes.
  - **Unchanged:** every rule still needs the same number of seconds (5 s no face, 3 s multiple faces, 2 s phone, and so on), so the false-positive behaviour stays the same. Measured results are in section 11.
- **Alerts:** a qualifying event is shown at once as *"… — detected at 12:04:31 · model score 92 % · Recording…"*. The server's answer then replaces it in place: the official count (*violation 2 of 3*), or nothing when the server merged it into an incident already recorded. Answers are saved first only when the event could be the one that submits the exam. The server alone counts and enforces the 3-violation rule.
- **Model score:** this is the detector's own confidence (face detector or YOLOX). It is **not** a measured accuracy; measured accuracy is in the sections above.
- Detection pauses while the tab is hidden.
- A condition must hold for its full sustained period before an event is logged, so brief flickers reset the timer.
- One event per episode, plus a 20 s cooldown per type.
- Confidence thresholds and durations are configurable per exam.

**Known false positives and limitations:**
- Poor lighting, strong backlight, heavy occlusion (hands, masks), or sitting far from the camera can cause NO_FACE.
- Posters, photos or a TV in the background can cause MULTIPLE_FACES.
- Head pose is approximate: looking down at notes may be legitimate (scratch paper), and cameras mounted at odd angles skew pitch.
- On low-end devices, inference is slower and checks run less often. With software rendering, the WebGL backend took 1–7 s per frame; the WebAssembly backend now used there measured about 0.1 s per frame on the test machine (section 11).
- A closed physical privacy shutter often produces black frames rather than a "camera off" event, so it surfaces as NO_FACE.
- All signals are **risk indicators for human review**, never proof.

---

## 11. Testing performed

All tests below were run against **MySQL Community Server 8.0.46** (Linux), the same major version as the Windows installer.

### Digital hall ticket round (7 December 2026)

Environment: the local demo store (MySQL not available here), Chromium, and a **simulated webcam**: a canvas stream showing face pictures, not a physical camera. The browser ran the real face models, and so did the server (FaceRes, WebAssembly).

| Check | Result |
|---|---|
| **Face-model measurement** (server model, 18 public labelled photos of 8 people, 153 pairs; photos used for this test only, not included) | Same person, different photos: 0.58–0.95. Different people: at most 0.54. At the chosen threshold 0.57: 18 / 18 same-person pairs accepted, 0 / 135 different-person pairs accepted. This is a small sample, and the margin is narrow (0.54 vs 0.58) |
| **Server tests** (`npm test`) | **129 passed, 0 failed**, 5 skipped (MySQL-only). New `hallTickets.test.js` (5 tests): <br>**Real model on real faces** (COCO portraits, `server/test/assets/faces`): the server computes the reference from the stored photo; matching frames → verified with a full ticket (college, title, name, registration number, department, the saved photo's address, exam, subject, duration, marks, unique number); another person → mismatch, no ticket; a profile photo with no face → clear message. <br>**Decisions:** uncertain, spoof (live-face check fails), unreadable, too few frames and no consent never issue a ticket. <br>**Starting:** no ticket → 409; another student's ticket, a ticket for another exam, a used, expired or replaced ticket, or a changed profile photo → refused. The timer starts at Start Examination (≥ 1 s after the ticket was issued in the test). Resume needs no new ticket. <br>**Eligibility:** another department's exam, an exam not yet open, an unpublished exam and staff accounts are refused. <br>**Records:** every check is in `identity_events`; no images or descriptors are returned or stored with it |
| **Browser test** (hall ticket, 23 checks) | **23 / 23 passed:** <br>- *Start exam* opens verification with a live preview, and the exam does not start. <br>- Starting without a ticket through the API is blocked. Capture needs consent. <br>- **Different person → "Verification failed…", no ticket.** No face → clear error and retry. <br>- **Right person → "Identity verified" and the hall ticket** in 2.4 s, with every field from the database. <br>- **The ticket photo is pixel-identical to the saved profile photo, not the live capture**, and the profile photo is unchanged. <br>- **The timer started at the click on Start Examination** (0.0 s after the click, 5.7 s after verification). The exam, timer and proctoring then run as before; resume works. <br>- **Camera permission denied** → message, Start exam disabled. **Camera switched off** on the verification screen → message plus *Allow camera*, capture disabled. <br>- **No profile photo** → asked to upload one, with a link to My profile. <br>- **ECE student** gets an ECE ticket (`GIST-ECE-…`) and cannot get one for a CSE exam. <br>- No page errors |
| **Live proctoring after the hall ticket** | 10 / 10: no false alarm; no face, two faces and a real phone photo each detected and alerted; the 3rd violation submits automatically; tab switch recorded; faculty review works |
| **Regression** (browser) | Student face registration + calibration + identity, now including the hall ticket: 33 / 33. Department subjects 50 / 50; subjects & faculty 25 / 25; sign-in 35 / 35; student registration 36 / 36; faculty registration + profile photo 39 / 39; face-data deletion 5 / 5; `scripts/e2e-ui.mjs` 16 / 16; client tests 46 / 46 |
| **Load test, 100 students at once** (fresh demo store; each student uploads a profile photo and passes real hall-ticket verification) | **100 / 100 completed**, 0 server errors, all correctness checks passed, finished in 28 s. Median / 95th percentile: hall-ticket verification 265 / 340 ms; exam start 264 / 375 ms; answer save 107 / 170 ms. Sign-in 13.4 / 23.9 s, unchanged: password checks are deliberately slow and 100 people signed in at the same second |
| **Problems found and fixed during testing** | 1. The first load run was slow: answer saves 1.5 s at the median, sign-ins 30 s. Server-side face detection ran on the main thread, and the demo store rewrote its whole file (7 MB once 100 profile photos were stored) on every change. Fixes: the face model runs in a **worker thread**, and the demo store uses **group commit**. Changes made at the same moment share one write, and every request still waits until its change is on disk. <br>2. A camera track stopped by software did not show as "camera off" on the verification screen; it is now checked every second. |
| **Not tested** | MySQL (not available here). A **physical webcam**: please try the flow on your laptop with your own profile photo; a few captures in different light are a good check of the 0.57 threshold. A population of real students. |

### Faculty profile photo round (4 December 2026)

Same environment: the local demo store (MySQL not available here) and Chromium.

| Check | Result |
|---|---|
| Server tests (`npm test`) | **124 passed, 0 failed**, 5 skipped (MySQL-only). New `facultyPhoto.test.js` (5 tests). Faculty registration without a photo gives a **pending** account with no photo; other fields are still validated, and a missing photo is not an error. After approval, faculty upload, replace and remove their photo: the stored image type changes, the record is replaced rather than duplicated, the timestamp changes, and the change is audited. GIF, PDF, fake JPEG, over 300 KB, empty and missing files are refused with a field error, and the saved photo is kept. One faculty member cannot change another's photo: no user id is accepted, and a `userId` in the body is ignored. Signed-out requests get 401. Student photo upload still works. A profile photo does not create a biometric enrolment. |
| Browser: faculty registration and profile photo (39 checks; replaces the old 34 registration and webcam checks) | The registration form has no file input, camera, webcam or photo control. Field-by-field locking still works, now without the photo step. *Submit* is enabled without a photo, the account is **pending**, and it cannot sign in before approval. Management approves as before. The dashboard shows initials and *Add a profile photo*, which opens *Settings → Profile photo*. GIF, PDF, a 6 MB file and a corrupt `.jpg` are each refused with their own message. A valid JPEG shows a preview, nothing is saved before *Save*, and *Cancel* discards it. *Save* stores it, and it shows in Settings, the top bar, *My profile* and the dashboard. *Change photo* shows the new image at once everywhere. A server-side rejection is shown and the preview is kept. *Remove* works, and face enrolment is unaffected. Students' Settings and *My profile → Change photo* are unchanged. No page errors. **39 / 39 passed** |
| Bug found and fixed by this test | After *Change photo*, the old picture stayed on screen for up to 5 minutes, because the browser cached the image address. The avatar now asks for a new address whenever the photo changes. This also fixes the same delay for students. |
| Regression (browser) | `scripts/e2e-ui.mjs` **16 / 16**: faculty registration now checks that there is no photo or camera, and a new step uploads a photo in Settings. Department subjects 50 / 50; subjects & faculty 25 / 25; sign-in 35 / 35; student registration 36 / 36; calibration + face registration + identity 32 / 32; face-data deletion 5 / 5; client tests 46 / 46 |

### Department examinations round (30 November 2026, second update)

Same environment as below: the local demo store (MySQL not available here) and Chromium.

| Check | Result |
|---|---|
| Server tests (`npm test`) | **119 passed, 0 failed**, 5 skipped (MySQL-only). New `departmentExams.test.js` (4 tests): the sample list covers all 15 departments, with 5 exams each, every one on a subject of its own department's catalogue, and every question with 4 options, a valid answer and an explanation. On a fresh database, every department has at least 5 published exams of 5+ questions, linked to its own subject, with questions stored and correct totals. A student of each of the 15 departments sees at least 5 exams of their department and none of another department, and gets 404 / 403 for another department's exam. An ECE student can start an ECE sample exam, and the answers are not sent. Re-running migrations adds nothing, and titles are unique per department. |
| Older tests adapted | Two tests that check "no sample exams are added to a database that already has exams" (`auth.test.js`, `demoData.test.js`) now leave out the department sample exams, which are added by design. They still check that the original demo samples are not added and that existing exams are kept. |
| Existing database (the test database used across earlier rounds, 70 exams) | On restart, the migration added only what was missing (71 exams); after that every department has exactly 5 suitable exams. Restarting again applied nothing, and no exams were duplicated. The first version of the rule counted 1-question test exams as "suitable", so ECE received no real exams. This was seen in a screenshot and fixed: exams need at least 5 questions to count. |
| Browser, a new student in **each of the 15 departments** | **76 / 76**: the dashboard lists exactly that department's subjects. *Available examinations* lists at least 5 exams of that department, none of another department, each with subject, questions, marks and duration. The Examinations page shows at least 5 of that department's exams. A sample exam opens with its instructions. No page errors. |
| Regression (browser) | department subjects 50 / 50; subjects & faculty (Management) 25 / 25; calibration + face registration + identity 32 / 32; face-data deletion 5 / 5; faculty registration + webcam 34 / 34; student registration 36 / 36; sign-in 35 / 35; `scripts/e2e-ui.mjs` 15 / 15; client tests 46 / 46 |
| Load test, 100 students (fresh demo store, 80 exams) | 100 / 100 completed, 0 server errors, all correctness checks passed |
| Not tested | MySQL (not available here); the migration uses the same store interface as the other migrations, which the MySQL tests cover. Please start the server once on your MySQL database and check the log line `Migration 2026-11-30-02-department-sample-exams applied (N department sample exams added)`. |

### Department-wise student subjects round (30 November 2026)

Same environment as below: the local demo store (MySQL not available here) and Chromium with a synthetic camera.

| Check | Result |
|---|---|
| Server tests (`npm test`) | **115 passed, 0 failed**, 5 skipped (MySQL-only). New `studentDepartments.test.js` (6 tests), using students of all 15 departments: each sees exactly its own department's subjects; each sees only its own department's exam plus the general exam; another department's exam gives 404 on details, 403 on start and 404 on the identity check, in every direction; staff move a student (Civil → Mechanical), and subjects and exams change at once; the in-progress attempt of the old department can still be finished, then disappears, and its result stays visible; students cannot change their own department (409); drafts, schedules and the staff view are unchanged; reminders go only to the exam's department; the sample-exam migration links only the built-in samples |
| Older tests adapted | Exams that older tests create without choosing a subject are now stored without a department (like exams created before the catalogue), because those tests use students of several departments with one exam. Two chatbot tests now use a CSE demo student, since the sample exams are CSE exams; the ECE demo student no longer sees them. |
| Browser, students of 9 departments (CSE, ECE, EEE, Civil, Mechanical, AI & ML, Cyber Security, Data Science, IT) | **50 / 50**: each dashboard lists exactly that department's subjects; the Examinations page shows only that department's exam, with the correct subject name; the subject filter offers only that department's subjects; another department's exam opened by its address shows *not found*; after an administrator moves the IT student to EEE, the dashboard and exams follow at once; the student cannot change their own department |
| Regression (browser) | subjects & faculty (Management) 25 / 25; calibration + face registration + identity 32 / 32; face-data deletion 5 / 5; faculty registration + webcam 34 / 34; student registration 36 / 36; sign-in 35 / 35; `scripts/e2e-ui.mjs` 15 / 15; client tests 46 / 46 |
| Load test, 100 students (fresh demo store) | 100 / 100 completed, 0 server errors, all correctness checks passed |

### Subject catalogue and faster proctoring round (28 November 2026)

**Test machine:** a 2-core cloud VM with **no GPU**. Chromium therefore runs WebGL in software (SwiftShader), the worst case for the face models. **No physical webcam was used.** The camera was a canvas stream showing sample face photos that ship with the face-model library. The harness switched the picture at known moments (one face → empty → two faces), and the real face models and the real YOLOX phone model ran on every frame. **MySQL was not available**, so the server suites ran on the local demo store.

**Phone detection:** no offline photo of a phone was available, so the phone timings used *simulated detector output*. The real YOLOX model still ran on every frame and was timed, but its result was replaced by a 0.9-confidence phone box from a known moment. The confirmation rule, event, server record and alert path are the real ones. These figures measure the phone **pipeline**, not phone recognition. Phone **accuracy** figures are the earlier COCO measurements in section 10.

**Detection and alert latency.** Latency is measured from the moment the picture changes to the moment the violation is sent to the server and the alert is visible. Each rule *must* wait its own duration first (no face 5 s, multiple faces 3 s, phone 2 s); that part was not changed. "Beyond the rule" is the extra delay added by the system.

| Measured on the test machine | Before | After |
|---|---|---|
| Face analysis time per frame | 785 ms (WebGL emulated) | **90 ms** (WebAssembly, in a worker) |
| Face checks per second | 0.89–0.96 | **5.3–5.4** |
| No face: picture → recorded, average / 95th percentile (10 runs) | 6.71 s / 7.97 s | **5.29 s / 5.39 s** |
| … beyond the 5 s rule | +1.71 s | **+0.29 s** |
| Multiple faces: average / 95th percentile (10 runs) | 5.61 s / 6.57 s | **3.37 s / 3.47 s** |
| … beyond the 3 s rule | +2.61 s | **+0.37 s** |
| Phone (pipeline, simulated detector output): average / 95th percentile (6 runs) | 5.43 s / 7.56 s | 6.19 s / 7.28 s — **no improvement on this machine** |
| Phone checks per second | ≈ 0.7 | ≈ 0.9 |
| Detection → alert visible | 48 ms average (127 ms p95), shown after the server replied | **≈ 0–10 ms**: shown immediately, then the server's count replaces it |
| Main-thread long tasks (> 50 ms) on the exam page during monitoring | 0 | 0 |
| CPU, all browser processes (% of one core; the machine has 2) | 128–129 % | 130–132 % |
| Memory, all browser processes (RSS) / page JavaScript heap | 1.69–1.72 GB / up to 41 MB | 1.47–1.48 GB / up to 12 MB |
| Automatic submission at the 3rd violation (status, reason, count of 3) | 6 / 6 correct | 6 / 6 correct |
| Unexpected qualifying events while one face was present (checked through the 3-violation count) | 0 in 6 attempts | 0 in 12 attempts (+ 6 concurrent) |

**What made the difference here, measured separately.** The same new build with WebGL forced (worker + adaptive cadence, but no WebAssembly) was **not** faster on this GPU-less machine: 802 ms per frame, 0.96 checks per second, no face 6.54 s, multiple faces 5.56 s. The gain on this machine comes from the WebAssembly backend running in the worker. Running WebAssembly on the page's own thread instead was also measured: it blocked the exam page about 39 % of the time (≈ 270 long tasks per minute), which is why the models run in a worker. On a computer **with** a GPU, WebGL is used, and the adaptive cadence lets the checks run several times a second. That was **not** measured here (no GPU available).

**Phone.** The phone check is limited by YOLOX-S inference time, about 1.1–1.3 s per frame on this CPU. The rule needs a phone in 2 of the last 3 checks for 2 s, so it takes about 2 s plus 2–3 checks. On this 2-core machine the faster face checks compete with it for the processor, so phone timing did not improve. On a typical student laptop with 4 or more cores, phone checks also run more often (they start as soon as the previous one finishes, instead of every 1.5 s).

**Eye gaze and head direction** were **not** measured end to end: a still photo cannot move its eyes or head. They run in the same face loop (now 5.3 checks per second instead of 0.9 here), with unchanged rules (4 s gaze, 5 s head), and their existing unit tests pass.

**Concurrent sessions.** Three exam sessions on this one 2-core machine at the same time (in practice every student has their own computer). The processor was saturated (≈ 197 %). Every event was still detected and recorded, and every automatic submission was correct (6 / 6). Latency rose: no face 5.3–6.0 s, multiple faces 3.7–4.1 s, phone 8.1–13.1 s. Server side, the 100-student load test is below.

**Model score vs accuracy.** Alerts show the detector's own score (for example *model score 92 %*). It is not an accuracy figure. Recognition accuracy needs labelled test data; the existing labelled-data results are in section 10, and this round did not change any model or threshold.

| Check | Result |
|---|---|
| Server tests (`npm test`) | **109 passed, 0 failed**, 5 skipped (MySQL-only) — includes the new `subjects.test.js` (7 tests: 15-department catalogue and counts, no duplicate names/codes, additive migration, management-only catalogue changes, assignments with filters and no duplicates, faculty cannot assign, exams only for assigned subjects with subject + department attached, legacy exams, exam linking). Three older tests were adapted to the new rules: the department list now has 15 entries, *AIML* already exists, and creating an exam needs a subject. |
| Client tests | **46 / 46** (new: adaptive cadence never exceeds the exam interval and never changes when a rule fires) |
| Browser — Management *Subjects & faculty* and exam creation | **25 / 25**: 15 departments with their subject counts; add / duplicate refused (spelling variant) / edit / deactivate a subject; add a specialization and a department; search by employee ID; assign department, specialization and several subjects; filter by department, specialization and subject; remove an assignment; exam editor lists only assigned subjects; exam saved with subject and department; server refuses an unassigned subject (403); faculty cannot assign themselves or add subjects (403) |
| Proctoring benchmark | the tables above (before: 16 attempts; after: 16 attempts; WebGL-forced: 6; concurrent: 3 × 2) |
| Regression (browser) | calibration + face registration + identity (now through the face worker) **32 / 32**; face-data deletion request 5 / 5; faculty registration + webcam 34 / 34; student sequential registration 36 / 36; sign-in page 35 / 35; `scripts/e2e-ui.mjs` 15 / 15 |
| Load test, 100 students at once (`npm run loadtest`, fresh demo store) | 100 / 100 completed, 0 server errors, all correctness checks passed; p50 50–67 ms, p95 216–299 ms for start / answer / violation / submit. `scripts/loadtest.mjs` now creates its exam for one of the faculty account's assigned subjects. On a demo store that had grown to 4.4 MB from earlier test runs, the same test also passed, but every write was slower (p50 ≈ 0.5 s): the demo file store rewrites the whole file on each change. MySQL does not do this. |
| Not tested this round | MySQL (not available here: run `npm run test:mysql` once on your MySQL), a physical webcam, a computer with a GPU, Gemini and real email delivery (no keys or SMTP here; that code was not changed) |

### Calibration, face registration, faculty webcam and sequential validation round (27 November 2026)

**MySQL was not available in this round's test environment** (the MySQL download was blocked), so the server suites ran on the local demo store only. The new tables are created by the same additive start-up schema sync as before, and `database/schema.sql` was regenerated, but the MySQL-only tests were **not** re-run in this round. Run `npm run test:mysql` (or `MYSQL_TEST_URL=… npm test`) once on your MySQL before relying on it.

**No physical webcam was used.** Browser tests used Chromium's synthetic camera: either its built-in test pattern (no face) or a video file built from two sample photos that ship with the face-model library (`@vladmandic/human/assets`). The real face models ran on those frames. This is not the same as a person in front of a webcam, so please do the manual webcam tests in section 10.

| Check | Result |
|---|---|
| Server tests (`npm test`, local demo store) | **102 passed, 0 failed**, 5 skipped (the MySQL-only tests) |
| New `studentFaces.test.js` (9 tests, synthetic descriptors) | consent, live-webcam source, anti-spoofing, frame consistency; descriptors encrypted and never returned; one registration per account and registration number; re-registration only after an approved deletion; same face on two accounts refused; student face refused as faculty; verified / uncertain / mismatch / spoof decisions; start refused without a pre-exam check; mismatch flagged and never counted; in-exam events; other students refused; demo staff cannot act on real students — **9 / 9 passed** |
| **Capacity: 75 synthetic student profiles** (in `studentFaces.test.js`) | 75 registered concurrently in about 3 s; 75 concurrent pre-exam verifications in about 1.5 s; own face verified 75/75; another student's face accepted 0/75; 75 concurrent attempt starts and in-exam checks, each stored against the right student, attempt and registration number. **Synthetic data shows capacity and correct mapping, not recognition accuracy.** |
| Client tests | 44 / 44 passed |
| Browser — calibration, registration, identity (Playwright, synthetic camera, real models; 32 checks) | registration with live checks → capture 3 frames → review → registered; second registration refused; **same face on another student account refused**; readiness checks (stream, models, one face, position, distance, alignment, lighting); calibration success only after measuring; identity verified for the registered face; **no calibration or identity result carried over to another exam** (new page load and in-app navigation); camera stopped → calibration cleared and start blocked; full start with in-exam identity check *Verified*; the second sample face on the same account → **not verified (uncertain)**; no face → calibration and start blocked; camera permission denied → message and start blocked; model loading failure → failure message, *Retry*, start blocked, then recovers — **32 / 32 passed** |
| Browser — deletion request (5 checks) | student requests and cancels deletion; staff list shows it; demo management is refused for a real student — **5 / 5 passed** |
| Browser — faculty registration and webcam (34 checks) | field-by-field locking in the existing order including the photo; re-locking; live preview has frames and plays; Capture → captured preview → Use / Retake; stream stopped after capture, on Cancel and when the form is left; denied / in use / no camera messages; server creates a **pending** account, ignores role/status fields, rejects invalid data sent without the UI — **34 / 34 passed** |
| Regression (browser) | Sign-in page 35 / 35; student sequential registration 36 / 36 (one earlier check that said "faculty form not locked" was updated, because that form is now sequential); `scripts/e2e-ui.mjs` 15 / 15 |
| Load test (100 students at once) | 100 / 100 completed, 0 server errors, all correctness checks passed |
| Production build | `npm run build` succeeds |

**Root causes found and fixed**
- **Calibration failed for the second and later exams in the same browser tab.** When an exam page closed, its face models and the shared TensorFlow.js state were disposed. The next exam then could not load the models (`Cannot read properties of undefined (reading 'backend')`), so its calibration stayed on *Loading face models…*. The loaded models are now kept for the page session and reused.
- **Calibration result reused across exams.** Moving from one exam to another reused the same page instance, so a calibration (and the camera checks) could carry over. Each exam now gets a fresh page instance, and a new or lost camera stream clears the calibration.
- **Calibration could be skipped silently** when the models failed to load. A model failure is now a visible error with *Retry*, and *Start exam* stays blocked. A missing model file is reported at once instead of waiting forever.
- **Faculty webcam never showed a picture.** The camera stream was attached in a `setTimeout` before React had rendered the `<video>` element, so `srcObject` was never set. The preview stayed black and *Capture* silently did nothing. The stream is now attached after rendering. The same fix was applied to the faculty *Face recognition* enrolment page.

### Redesign, management and reports round (November 2026)

| Check | Result |
|---|---|
| Server tests, local demo store (`npm test`) | **93 passed, 0 failed**, 5 skipped (the MySQL-only tests) |
| Server tests, **MySQL 8.0** (`MYSQL_TEST_URL=… npm test`) | **105 / 105 passed** (each test in its own temporary database, dropped afterwards) |
| Client tests (`npm test` in `client`) | 44 / 44 passed (phone model on real photos, gaze, signals, autosave queue) |
| New server tests `platform.test.js` (8) | demo accounts per portal and refused in production; registration cannot create management; management-only APIs (student and faculty get 403 on all of them); faculty photo checked by file signature; approval email delivered over **real SMTP** (an SMTP server started inside the test); employee-ID sign-in; revoke access; reject → resubmit → pending; profile edits limited to permitted fields; email change needs the password; theme and notification preferences saved to the account; security alerts cannot be turned off; change password (wrong current, reuse, weak, other devices signed out); forgot password (same answer for unknown emails, single-use, expiry, all sessions ended); PDF report emailed once after submission with a retry after an SMTP outage, real `%PDF` attachment, download permissions, resend rules; analytics totals equal the database and are empty (not zero-filled) for an empty date range; per-event review and audit log |
| Changed existing tests | faculty approval now by **management** (faculty, even all-department administrators, get 403); faculty registrations now include employee ID, designation and photo; names with an initial's dot are now valid; the production MySQL test sets `ALLOW_DEMO_ACCOUNTS=true` and also checks that without it the demo accounts (and their existing sessions) are refused |
| `txContext.test.js` (2) | regression test for the transaction-context bug found by the load test (fails on the old code, passes now) |
| `demoData.test.js` | demo class loaded through the real API, idempotent, exact removal |
| **Browser end-to-end** (`scripts/e2e-ui.mjs`, Playwright + Chromium, 15 checks) | theme switch, kept after refresh and on a new browser session via the account, Settings theme cards; student redirected from management pages; live name validation (`Ravi2` refused, `K. Ramesh Iyer` accepted); faculty registration with an uploaded photo; management approves it in the UI; approved faculty signs in with the employee ID; change password in Settings (reuse refused live) and the new password works — **15 / 15 passed** |
| Visual check | every new and redesigned page opened in Chromium at 1440 px and 390 px (phone), light and dark: no script errors, no horizontal scrolling |
| Load test | 100 students twice (all at once / spread over 60 s): 0 errors, all correctness checks passed, 100 PDF emails delivered — see section 8 |
| Upgrade of an existing MySQL database | the load-test database from earlier versions was upgraded in place on start-up: 9 tables and 21 columns added, the `role` list widened to include `management`, one data migration; nothing dropped or rewritten |
| Production build | `npm run build` succeeds |

**What was not tested here** (no hardware or accounts available in this environment): a physical webcam (Chromium's synthetic camera was used for the system check and photo capture), real phones in front of a real camera beyond the photo set and measured robustness table in section 10, and an external email provider (Gmail / Office 365 / Mailtrap). Email was tested end-to-end over SMTP against a local SMTP server, which exercises the same nodemailer path; check your provider once with *Forgot password* after configuring it.

### Guide's requests round (validation, faculty recognition, phone detection, 100 students)

**Automated** (`npm test`): server **83 passed, 4 skipped (MySQL-only), 0 failed** in demo mode and **94 of 94** against real MySQL; client **44 of 44**. New tests:
- `server/test/validation.test.js` — name/email/registration-number/password rules, sign-in rules, the server rejecting each invalid field and accepting *Anne-Marie O'Brien*.
- `server/test/faces.test.js` — only active faculty can enrol, consent required, inconsistent photos refused, encrypted storage, no descriptors in responses, self-verification refused, pending enrolments unused, 3-of-5 voting, `FACULTY_PRESENT` logged once and not counted, *Multiple faces* not counted when verified (and re-classified when logged during verification), strangers / uncertain / spoof-suspected / no-student frames never authorized, withdrawal deletes data and stops recognition (synthetic descriptors — no real person's data is shipped).
- `client/src/proctoring/yoloxModel.test.js` — real YOLOX-S and YOLOX-Tiny on real phone photos (see section 10).
- Production build (`npm run build`) succeeds.

**Browser (headless Chromium, fake camera, real models, MySQL)**:

| Check | Result |
|---|---|
| Sign-in page: error on leaving an empty field, on spaces, on an incomplete email; button disabled until valid | Pass |
| Registration: live errors for name (digits, dots, symbols), email, registration number, mobile, password, confirmation; green valid fields; button disabled with a "still to complete" list; *Anne-Marie O'Brien* registered | Pass |
| Faculty enrolment by photo upload (2 accepted, a group photo refused), consent, pending → verified by a second administrator | Pass |
| Exam: verified faculty member appears beside the student → recognised (similarity 0.77), *Authorized faculty present* logged, *Multiple faces* not counted, banner shown | Pass (anti-spoofing gate lowered to 0.3 for this run because the fake camera shows photos — see section 10) |
| Exam: unknown person appears beside the student → *Multiple faces* counted | Pass |
| Camera check: faculty recognition readout; photo of the faculty member flagged as *photo/screen suspected* at the default gate | Pass |
| Phone on the exam camera: box drawn on the phone in the mirrored preview, *Phone detected · 71 %*, event counted (YOLOX-S) | Pass |
| Regression: profile completion, registration, faculty scope, 3-violation auto-submit, Back/Exit, offline + reload, results/CSV/timeline, no-face, chat, sign-in page | Pass — the 3-violation flow failed once in three full runs (the final-warning dialog appeared later than the test's 10 s wait while the 2-core test machine was saturated); it passed alone and in the following full run, and the server recorded both violations correctly in the failed run |

**Load test**: see section 8 — 100 and 200 concurrent students, all correctness checks passed, 0 server errors.

**Not tested here (needs your hardware):** a physical webcam with a live faculty member (recognition, anti-spoofing on live faces), a physical phone at different distances, and the load test on your own server (cores, network).

### Final round (camera check page, live Gemini test)

| Check | Result |
|---|---|
| Camera check page in the browser (video file as camera): live face/head/eye readings with calibration; no false events over 40 s of a steady face | Pass |
| Camera check: phone video → red box drawn exactly on the phone (coordinate mapping verified visually), *Mobile phone detected — counts* (YOLOX-S 71 %) | Pass |
| Slow-computer fallback recorded once per session (a re-calibration previously caused a second switch — fixed) | Pass |
| Client and server camera defaults identical (new automated test) | Pass |
| Chat widget in the browser: reply rendered, history kept; **assistant refused by the server while the student had an exam in progress**, available again after submitting | Pass (Google stand-in) |
| `npm run test:ai-live` here: no access to Google → fails clearly with `AI_NETWORK … cannot resolve generativelanguage.googleapis.com`; key never printed | Behaves as designed — **real Gemini not reachable from this environment** |
| Full browser regression after moving the calibration component (profile, registration, faculty scope, 3-strike auto-submit, Back/Exit, offline + reload, results, phone in exam, sign-in page) | All pass |

### Latest round (startup, sign-in, phone detection)

| Check | How | Result |
|---|---|---|
| `npm run dev` from the project folder | Real run here: API + website started, health checked, address printed; Ctrl+C stopped both | Pass |
| MySQL not running | Real run: API stops with *"nothing is listening … start MySQL80"*; the website's `/api` calls get a clear 503 message; launcher stops both | Pass |
| `http://localhost:5000/` in development | Shows "API server is running — open http://localhost:5173/" instead of `Cannot GET /` | Pass |
| ONNX copy step | Packages present → copied/up to date; package missing → clear fix message (exit 1); a deleted file is restored | Pass |
| Sign-in page (browser) | `/` → `/login`; Student and Faculty sides; student on Faculty side refused; wrong password generic; refresh keeps session; `/admin` as student redirected; sign-out and protected pages → `/login`; sign-up links open the right form; no demo credentials | Pass |
| Chat widget (browser) | Message typed in the widget → `POST /api/chat` → reply rendered; history kept after reload | Pass with a **local stand-in** for Google's API. A real Gemini reply in the browser **was not possible here** (no internet access to Google) |
| Phone detection, `npm run dev` (browser) | Fake camera with a phone: before the fix the model failed to load; after: *YOLOX-S · 2 threads* active, **"Mobile phone detected"** raised | Pass |
| Phone detection, production build | Same test on `npm run demo`-style serving | Pass |
| Browser vs. Python YOLOX-S | 40 images | Same decision 40/40 |
| COCO evaluation | 214 phone images, 1,000 without, 3 configurations | Table in section 10 |
| Slow computer fallback | On this 2-core test machine YOLOX-S took 2.9 s per check during a full exam, so it switched to YOLOX-Tiny and logged the informational event | Pass |
| Full browser regression on `npm run dev` | Flows A–H of the previous round (profile, registration, faculty scope, 3-strike auto-submit, Back/Exit, offline+reload, results dashboard, camera checks) | All pass |
| Physical webcam + real phone | — | **Not tested** (no camera here) — manual test in section 10 |

### This upgrade (October 2026)

**Automated** (`npm test`):
- Backend against **real MySQL** (`MYSQL_TEST_URL` set, every test on its own fresh database): **81 of 81 pass**.
- Backend in demo mode: **70 pass, 4 skipped, 0 fail** (the skipped tests need MySQL).
- Client (gaze/calibration logic, answer queue, signals, phone decoder): **38 of 38 pass**.
- `npm run build` succeeds.

New tests cover:
- **Gemini:** every error class above (bad/blocked key, API disabled, rate limit with Retry-After vs. quota, timeout, network failure, 5xx retry, model discovery, malformed input, live-exam restriction); `npm run ai` exit codes 0/1/2 and that the key is never printed — against a **mock** Google endpoint.
- **Migrations:** a database preloaded with accounts written by the previous version is upgraded on start; old accounts still sign in, existing faculty keep their access, legacy students are sent to profile completion, and attempts in progress keep the old (no auto-submit) rule. (`--dry-run` and re-running were checked by hand on the real-database copy below.)
- **Academic details:** options from the database, validation, duplicate roll numbers, one-time profile completion, history kept on class change, registration cannot set roles.
- **Access scope and results:** assigned faculty see only their classes in results, filter options and single attempts (404 for others) even when they ask for another department; filters, pagination, summaries and CSV export computed by the database; invalid filters rejected.
- **Violation policy:** qualifying vs. informational events, warning → final warning → auto-submit at 3, de-duplication, simultaneous violation + manual submit + timer → exactly one submission, no resume after submission.
- **Query layer:** the same filter/sort/page/summary results from MySQL and the demo store.

**Upgrade of a real database:** a copy of an existing ProctorExam MySQL database was upgraded by simply starting the new server: 37 schema steps (only `CREATE TABLE` / `ADD COLUMN` / `ADD INDEX` / `ADD FOREIGN KEY`) and 4 data steps. All users, password hashes, faculty approvals, exams, questions, attempts, scores and violations were identical before and after.

**Browser end to end on the upgraded MySQL database** (headless Chromium, fake camera fed from video files, real face/iris/phone models):

| # | Flow | Result |
|---|---|---|
| A | Existing student without academic details signs in → forced to the profile page → completes it once → not asked again | Pass |
| B | New student registers with department / section / batch loaded from the database | Pass |
| C | Teacher registers (pending) → admin approves with *IT only* → teacher sees only IT, no admin pages | Pass |
| D | Calibration → tab switch (warning 1 of 3) → focus loss (final-warning dialog) → 3rd violation → auto-submitted (`violation_threshold`, 1/3 marks from saved answers, flagged) → reopening offers only the result | Pass |
| E | Browser Back → confirmation → *Stay* keeps the exam (logged as info) → *Exit exam* → submitted with reason `exit`, 0 qualifying violations | Pass |
| F | Answer saves fail (network drop) → offline banner → reload → resume with recalibration → unsaved answer recovered from the device and saved → result 2/3, resume logged, no tab-switch counted for the reload | Pass |
| G | Results dashboard: department + status filters, class summary, CSV export, attempt timeline, roll-number search | Pass |
| H | Still face for ~70 s after calibration → no gaze/head events; face leaves → `NO_FACE` after 5.1 s | Pass |
| R | Chat through a mock Gemini endpoint (status turns *Working* only after the reply); over-long message rejected; phone video: calibration fails 3× → *Continue without calibration* → `PHONE_DETECTED` raised and the failed calibration recorded for faculty | Pass |

Bugs found and fixed by these runs: answer autosave crashed in real browsers (timer functions called with the wrong `this` — Node-based unit tests could not catch it); calibration failed on slow devices that process only a few frames per second (now waits for enough frames per dot); the proctoring timeline layout clashed with an older style; iris landmarks were paired with the wrong eyes (see section 10).

**Not tested in this upgrade:**
- A **real Gemini response**: this environment cannot reach Google and has no key. Run `npm run ai` — it is the real test.
- **Eye gaze with a live webcam** and real eye movements, glasses or varied lighting (use the manual test in section 10).
- Windows itself (same MySQL 8.0 on Linux was used).

### Earlier versions

**Automated** (`npm test`):
- **All 55 backend tests against real MySQL** (`MYSQL_TEST_URL` set): every test file runs on its own fresh MySQL database.
- The same suite in demo mode: 45 pass, and the 3 MySQL-only tests are skipped.
- **10 client tests** pass.

What the tests cover:
- **MySQL schema and store:**
  - `database/schema.sql` matches the schema definition;
  - equality, NULL, `$in` and `$ne` filters; booleans, dates, JSON and numbers round-trip;
  - binary-collation exact matching; a SQL-injection attempt in a value matches nothing;
  - UNIQUE violations reported as duplicates; foreign keys enforced, with cascades and restrictions;
  - transactions roll back on error; row locks work; invalid dates are rejected.
- **Storage rules:**
  - production refuses to start without MySQL, `JWT_SECRET` or `DATA_ENCRYPTION_KEY`;
  - an unreachable MySQL never falls back silently;
  - placeholder passwords and unsafe database names are rejected;
  - a wrong password gives an "access denied" message, and the password is never printed;
  - a missing database gives a "run npm run db:init" message;
  - `ALLOW_DEMO_FALLBACK` is labelled everywhere.
- **MySQL persistence across restarts** (real server process): the data is checked with plain SQL.
  - Login works for an account created by an earlier version.
  - Registration stores a bcrypt cost-12 hash and an encrypted mobile number (no plaintext in any column).
  - A pending teacher stays pending.
  - An attempt submitted twice at the same moment is evaluated exactly once (one `performance` row).
  - Violations, results and analytics persist, with no re-seeding.
- **Registration and approval:**
  - student and teacher sign-up;
  - validation of email, mobile and country code, password strength and confirmation;
  - duplicate email and student ID, ignoring case;
  - pending teacher accounts get no token; approve, reject, disable and enable;
  - stale sessions rejected after a status change; the last-admin guard; `FACULTY_EMAIL_DOMAINS`; throttling.
- **Auth and roles:** login by username, email or student ID; logout invalidation; unauthenticated and cross-student access blocked.
- **Exams and questions:** create, edit and delete; MCQ and coding validation; questions locked while an attempt is live; deletion protection.
- **Scoring and analytics:** MCQ scoring and evaluation edge cases; analytics and recommendations.
- **Coding:** Judge0 adapter against a **mock** Judge0:
  - run and custom input; hidden-test protection; partial scoring;
  - compile, runtime and timeout errors; service failures; the submission limit; reference-solution verification.
- **Escalation:** levels 1→4, de-duplication, flagging, faculty review audit.
- **Gemini**, against a **mock** endpoint:
  - missing key, errors, rate limits; model fallback; truncation; bad key;
  - per-user history isolation, no secrets in prompts;
  - server-side exam restriction.

**Browser end-to-end on MySQL** (headless Chromium; the app set up with `npm run setup` → `npm run db:check` → server; development mode with demo seeding):
1. Login validation, session persistence and the role guard.
2. A student takes the MCQ and coding exam:
   - the chat is hidden during the exam; the face model detects 1 face;
   - MCQs answered; coding run and submit (5/5 tests) and a compile error shown;
   - tab switch, blur, camera and microphone events take escalation through levels 1→4;
   - on submit all media is released; the result is **7/17**, flagged.
3. Student analytics; chat after the exam; faculty review saved with audit history; coding submissions and reports.
4. Faculty creates, verifies, previews and publishes an exam with an MCQ and a coding question.
5. **Create account:**
   - validation errors shown; a student signs up and is signed in; a duplicate email is rejected;
   - a teacher signs up and stays pending; an admin approves them (mobile shown masked); the teacher signs in.
6. **Phone detection:**
   - a camera feed with a phone raises `PHONE_DETECTED` at 82 %, stored in MySQL and shown on the faculty Event log;
   - a face-only feed for 45 s raises no phone event;
   - the chat is refused by the server during a restricted exam.
7. The faculty dashboard shows **"MySQL connected"** and no demo banner.
8. **Restart:** row counts identical, nothing re-seeded.
9. **MySQL outages:**
   - MySQL stopped while running → `/api/health` 503 `connected:false`;
   - server started while MySQL was down → refused with the "start MySQL80" hint;
   - MySQL restarted → health 200.
10. `npm run migrate:mongo` (from the previous version's data) imported all records with 0 failures, and the migrated accounts signed in. `npm run migrate:json` imported a demo file, and re-running it skipped existing records.

**Not tested here (needs your own setup):**
- MySQL on **Windows** itself. The same MySQL 8.0 server was used on Linux; the Windows-specific steps are the installer and service described in section 1.
- MySQL 8.4 / 9.x (expected to work, since only standard MySQL 8 features are used) and MariaDB (not supported).
- Real Judge0 compilation and execution (a mock was used).
- Real Gemini responses (no API key or network access to Google here).
- A physical webcam and phone (photos were fed as a fake camera; use the manual test in section 10).
- Any specific hosting provider.

---

## 12. Project structure

```
scripts/dev.mjs               npm run dev: checks the setup, starts API + website together, stops both
client/src/pages/CameraCheck.jsx  live camera-check page (same hooks/models as an exam; nothing saved)
client/src/pages/admin/FaceEnrollment.jsx, components/FaceReview.jsx, proctoring/faceEnroll.js  faculty face enrolment and verification
server/src/services/faceRecognition.js, routes/faces.js  server-side faculty matching (encrypted templates, voting)
server/src/services/passwordPool.js  password hashing in worker threads
shared/validation.mjs         form-validation rules used by both the website and the server
scripts/loadtest.mjs          npm run loadtest (100+ concurrent students)
client/test-assets/phone/     real phone photos for the automated model test (CC BY 2.0, see ATTRIBUTION.md)
start-proctorexam.cmd         Windows: double-click to start (same as npm run dev)
server/test/live/geminiLive.test.js  npm run test:ai-live: real Gemini through POST /api/chat
server/src/
  index.js, app.js            startup (fail-fast rules), security headers, health, SPA hosting
  db/                         index.js (mode selection), mysqlStore.js (MySQL), mysqlSchema.js (tables),
                              jsonStore.js (demo mode) — one interface
  routes/                     auth, profile, academic, results, exams, attempts (answers, heartbeat,
                              code run/submit, violations, submit/exit), users, violations, analytics, ai, chat
  services/                   evaluation, analytics, recommendations, escalation, gemini,
                              execution/{index.js, judge0.js, grader.js}
  scripts/                    setup.js, dbInit.js, dbCheck.js, dbSchema.js, createAdmin.js,
                              migrateJsonToMysql.js, migrateMongoToMysql.js, aiCheck.js (npm run ai),
                              dbMigrate.js (npm run db:migrate)
  db/migrations.js            recorded, transactional data upgrade steps (schema_migrations)
  config/academicDefaults.js  default departments / sections / batches (inserted only into an empty table)
  services/access.js          faculty data-access scope (all departments / assigned classes)
  services/academic.js        department / section / batch validation and history
  seed.js, seedData.js        generic demo data (empty database only)
server/test/                  api, auth, coding, escalation, ai, gemini, storage, mysqlSchema, evaluation tests + mocks
database/schema.sql           complete MySQL schema (generated; safe to run in MySQL Workbench)
client/src/
  proctoring/                 useProctoring.js (browser/device), useVision.js (models, calibration),
                              signals.js (gaze tracker, calibration baseline) (+ tests)
  exam/answerQueue.js         offline-safe answer autosave (+ tests)
  pages/student/              dashboard, exams, TakeExam, CodingWorkspace, results, analytics
  pages/admin/                dashboard, exams, ExamEditor, ExamPreview, candidates, results, proctoring, analytics
  components/                 Layout, ChatWidget, ResultView, AnalyticsView, UI kit
client/public/models/         BlazeFace, FaceMesh, Iris, YOLOX-S (yolox_s.onnx), YOLOX-Tiny (yolox_tiny.onnx) weights (+ licence notes)
client/scripts/copy-ort.mjs   copies the ONNX Runtime WebAssembly files to public/ort (checked, version-stamped)
client/vite.config.js         dev server: /api forwarding (port from server/.env), /ort serving, isolation headers
```
