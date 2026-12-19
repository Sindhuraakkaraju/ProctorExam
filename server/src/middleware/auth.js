import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { db, DATA_DIR } from '../db/index.js';
import { HttpError, forbidden } from '../util.js';

let secret = null;
export function jwtSecret() {
  if (secret) return secret;
  if (process.env.JWT_SECRET) return (secret = process.env.JWT_SECRET);
  // No secret configured: generate one and keep it locally so sessions survive restarts.
  const file = path.join(DATA_DIR, '.jwt-secret');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  return (secret = fs.readFileSync(file, 'utf8').trim());
}

// Verifies the JWT AND that its server-side session still exists (so logout is real).
export async function requireAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new HttpError(401, 'Please sign in');
  let payload;
  try {
    payload = jwt.verify(token, jwtSecret());
  } catch {
    throw new HttpError(401, 'Session expired. Please sign in again.');
  }
  const session = await db().findOne('sessions', { _id: payload.sid });
  if (!session || new Date(session.expiresAt) < new Date()) throw new HttpError(401, 'Session ended. Please sign in again.');
  const user = await db().findOne('users', { _id: payload.sub });
  if (!user) throw new HttpError(401, 'Account no longer exists');
  // Pending, rejected or disabled accounts cannot use any API, even with an old token.
  if (user.status && user.status !== 'active') throw new HttpError(403, 'This account is not active.', { code: `ACCOUNT_${user.status.toUpperCase()}` });
  // Demo accounts (public passwords) never work in production.
  if (user.demo && demoAccountsBlocked()) throw new HttpError(403, 'Demo accounts are disabled on this server.', { code: 'DEMO_DISABLED' });
  req.user = user;
  req.sessionId = session._id;
  // "Last active" for the sessions list (at most once a minute per session).
  if (!session.lastSeenAt || Date.now() - new Date(session.lastSeenAt).getTime() > 60000) {
    db().update('sessions', session._id, { lastSeenAt: new Date().toISOString() }).catch(() => {});
  }
  next();
}

// Demo accounts are usable in development, or in production only when the operator
// explicitly runs a demonstration server (ALLOW_DEMO_ACCOUNTS=true).
export const demoAccountsBlocked = () => process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_ACCOUNTS !== 'true';

// Roles: student | admin (faculty) | management (institution authority).
// Management can do everything faculty can (institution-wide), so requireRole('admin')
// also admits management; management-only actions use requireManagement.
export const isStaff = (user) => user?.role === 'admin' || user?.role === 'management';
export const isManagement = (user) => user?.role === 'management';
export const requireRole = (role) => (req, _res, next) => {
  const ok = role === 'admin' ? isStaff(req.user) : req.user?.role === role;
  if (!ok) throw forbidden();
  next();
};
export const requireManagement = (req, _res, next) => {
  if (!isManagement(req.user)) throw forbidden('Only management can do this.');
  next();
};
