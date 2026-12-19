import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dbStatus, isProduction } from './db/index.js';
import { requireAuth } from './middleware/auth.js';
import authRoutes, { registrationEnabled } from './routes/auth.js';
import examRoutes from './routes/exams.js';
import attemptRoutes from './routes/attempts.js';
import userRoutes from './routes/users.js';
import violationRoutes from './routes/violations.js';
import analyticsRoutes from './routes/analytics.js';
import aiRoutes from './routes/ai.js';
import chatRoutes from './routes/chat.js';
import academicRoutes from './routes/academic.js';
import resultRoutes from './routes/results.js';
import profileRoutes from './routes/profile.js';
import faceRoutes from './routes/faces.js';
import studentFaceRoutes from './routes/studentFaces.js';
import hallTicketRoutes from './routes/hallTickets.js';
import subjectRoutes from './routes/subjects.js';
import managementRoutes from './routes/management.js';
import insightRoutes from './routes/insights.js';
import reportRoutes from './routes/reports.js';
import { db } from './db/index.js';
import { emailStatus } from './services/mailer.js';
import { demoAccountsBlocked } from './middleware/auth.js';
import { executionStatus } from './services/execution/index.js';
import { geminiStatus } from './services/gemini.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Behind a reverse proxy / PaaS load balancer (Render, Railway, Nginx…) set TRUST_PROXY=1
  // so client IPs (used for login throttling) are read correctly.
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
  app.use(express.json({ limit: '1mb' }));
  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'same-origin');
    // Camera/microphone are only used by this origin.
    res.set('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    // Cross-origin isolation: lets on-device phone detection use several CPU threads.
    res.set('Cross-Origin-Opener-Policy', 'same-origin');
    res.set('Cross-Origin-Embedder-Policy', 'require-corp');
    if (isProduction()) res.set('Strict-Transport-Security', 'max-age=15552000');
    next();
  });

  // Health check for load balancers and the UI. Pings the database on every call and
  // returns 503 when MySQL is unreachable, so it never reports a stale "connected" state.
  app.get('/api/health', async (_req, res) => {
    const database = await dbStatus();
    const ok = database.connected;
    res.status(ok ? 200 : 503).json({
      ok,
      environment: isProduction() ? 'production' : 'development',
      db: database,
      ai: geminiStatus(),
      execution: executionStatus(),
      // Demo credentials are listed on the sign-in page only when explicitly enabled, and
      // never while demo accounts are refused (production without ALLOW_DEMO_ACCOUNTS).
      demoAccounts: process.env.SHOW_DEMO_CREDENTIALS === 'true' && !demoAccountsBlocked(),
      email: { configured: emailStatus().configured },
      registration: registrationEnabled(),
      time: new Date().toISOString(),
    });
  });
  app.use('/api/auth', authRoutes);
  app.use('/api/exams', requireAuth, examRoutes);
  app.use('/api/attempts', requireAuth, attemptRoutes);
  app.use('/api/users', requireAuth, userRoutes);
  app.use('/api/violations', requireAuth, violationRoutes);
  app.use('/api/analytics', requireAuth, analyticsRoutes);
  app.use('/api/ai', requireAuth, aiRoutes);
  app.use('/api/chat', requireAuth, chatRoutes);
  app.use('/api/academic', academicRoutes);
  app.use('/api/results', requireAuth, resultRoutes);
  app.use('/api/profile', requireAuth, profileRoutes);
  app.use('/api/faces', requireAuth, faceRoutes);
  app.use('/api/student-faces', requireAuth, studentFaceRoutes);
  app.use('/api/hall-tickets', requireAuth, hallTicketRoutes);
  app.use('/api/subjects', requireAuth, subjectRoutes);
  app.use('/api/management', requireAuth, managementRoutes);
  app.use('/api/insights', requireAuth, insightRoutes);
  app.use('/api/reports', requireAuth, reportRoutes);
  // Announcements visible to the signed-in user (newest first).
  app.get('/api/announcements', requireAuth, async (req, res) => {
    const aud = req.user.role === 'student' ? ['all', 'students'] : req.user.role === 'admin' ? ['all', 'faculty'] : ['all', 'students', 'faculty'];
    res.json(await db().find('announcements', { audience: { $in: aud } }, { sort: { createdAt: -1 }, limit: 20 }));
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API endpoint not found' }));

  // Serve the built React app (production / single-command demo).
  const dist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(dist)) {
    // Hashed assets can be cached for a long time; index.html must always be revalidated.
    app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '30d' }));
    app.use('/models', express.static(path.join(dist, 'models'), { maxAge: '7d' }));
    app.use(express.static(dist, { index: false, maxAge: 0 }));
    app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(path.join(dist, 'index.html')) : next()));
  } else {
    // No production build: this port serves only the API. Say where the website is
    // instead of Express's bare "Cannot GET /".
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.status(404).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ProctorExam API</title>
<style>body{font-family:system-ui,Segoe UI,sans-serif;max-width:640px;margin:48px auto;padding:0 16px;color:#13213c;line-height:1.5}code{background:#eef2f8;padding:2px 6px;border-radius:4px}a{color:#1f5fbf}</style></head><body>
<h1>ProctorExam API server is running</h1>
<p>This port serves only the API (<a href="/api/health">/api/health</a>). The website is not built here.</p>
<ul><li><strong>Development:</strong> run <code>npm run dev</code> in the project folder and open <a href="http://localhost:5173/">http://localhost:5173/</a>.</li>
<li><strong>Single server:</strong> run <code>npm run build</code> once, restart, and the website is served on this port.</li></ul></body></html>`);
    });
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    const status = err.status || 500;
    if (!err.status) console.error(err);
    res.status(status).json({ error: status >= 500 && !err.status ? 'Internal server error' : err.message, details: err.details });
  });
  return app;
}
