import './config.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { closeDb, dbInfo, initDb, isProduction } from './db/index.js';
import { seed } from './seed.js';
import { bootstrapManagement } from './services/bootstrapManagement.js';
import { sweepExpiredAttempts } from './routes/attempts.js';
import { geminiStatus } from './services/gemini.js';
import { executionStatus } from './services/execution/index.js';
import { encryptionKey } from './services/fieldCrypto.js';
import { processEmailQueue, registerJob, startMailWorker, stopMailWorker } from './services/mailer.js';
import './services/reports.js'; // registers the report-email job
import './services/reminders.js'; // registers the exam-reminder job

const PORT = /^\d+$/.test(process.env.PORT || '') ? Number(process.env.PORT) : 5000; // PORT=0 → any free port

function fatal(message) {
  console.error(`\n[startup] FATAL: ${message}\n`);
  process.exit(1);
}

if (isProduction() && !process.env.JWT_SECRET) {
  fatal('JWT_SECRET must be set in production (use a long random string). Sessions cannot be secured without it.');
}

try {
  await initDb();
  encryptionKey(); // validates DATA_ENCRYPTION_KEY (required in production)
} catch (err) {
  fatal(err.message);
}
await seed();
await bootstrapManagement().catch((e) => console.error('[bootstrap]', e.message));

// Auto-submit attempts whose timer expired while the student's browser was closed.
const sweeper = setInterval(() => sweepExpiredAttempts().catch((e) => console.error('[sweep]', e.message)), 30000);
sweeper.unref();
// Email: transactional queue + PDF result reports (see services/mailer.js, services/reports.js).
registerJob(() => processEmailQueue());
startMailWorker();

function failListen(err) {
  if (err.code === 'EADDRINUSE') console.error(`\nPort ${PORT} is already in use — another copy of the server may be running. Stop it or set PORT to a different value in server/.env.`);
  else console.error('\nServer failed to start:', err.message);
  process.exit(1);
}
// Express 5 passes listen errors (e.g. EADDRINUSE) to this callback.
const server = createApp().listen(PORT, (err) => {
  if (err) return failListen(err);
  const info = dbInfo();
  const ai = geminiStatus();
  const exec = executionStatus();
  console.log(`\nProctorExam server running on http://localhost:${server.address().port}  (${isProduction() ? 'production' : 'development'})`);
  console.log(`Storage:        ${info.description}${info.mode === 'json' ? '  <-- LOCAL DEMO MODE (not MySQL, not for deployment)' : ''}`);
  console.log(`Gemini AI:      ${ai.enabled ? `enabled (${ai.model})` : 'disabled (set GEMINI_API_KEY to enable)'}`);
  console.log(`Email (SMTP):   ${process.env.SMTP_HOST ? `${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 587}` : 'not configured (set SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM)'}`);
  console.log(`Code execution: ${exec.enabled ? `${exec.provider} (${exec.endpoint})` : 'not configured (set CODE_EXECUTION_PROVIDER=judge0 and JUDGE0_URL)'}`);
  const built = fs.existsSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist/index.html'));
  console.log(built
    ? `Website:        http://localhost:${server.address().port}/  (built frontend)\n`
    : `Website:        not built on this port — use the Vite dev server (npm run dev → http://localhost:5173/) or run npm run build\n`);
});


async function shutdown(signal) {
  console.log(`[shutdown] ${signal} received, closing…`);
  server.close();
  clearInterval(sweeper);
  stopMailWorker();
  await closeDb().catch(() => {});
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
