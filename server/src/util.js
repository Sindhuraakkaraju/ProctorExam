import crypto from 'node:crypto';

export const newId = () => crypto.randomUUID();
export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const pct = (num, den) => (den > 0 ? round2((num / den) * 100) : 0);

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
export const bad = (msg, details) => new HttpError(400, msg, details);
export const notFound = (what = 'Resource') => new HttpError(404, `${what} not found`);
export const forbidden = (msg = 'You do not have access to this resource') => new HttpError(403, msg);

export const str = (v, max = 5000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function publicUser(u) {
  if (!u) return null;
  // Never expose password hashes, lookup keys or (even encrypted) mobile numbers.
  const { passwordHash, usernameKey, studentIdKey, employeeIdKey, mobileEnc, mobileLast4, mobileCallingCode, mobileCountry, statusHistory, notificationPrefs, ...rest } = u;
  return rest;
}
