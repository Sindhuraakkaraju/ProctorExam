// One-time creation of the first MANAGEMENT account from environment variables, for hosts
// without a terminal (e.g. Render's free plan). Set INITIAL_MANAGEMENT_USERNAME, _EMAIL,
// _PASSWORD (and optionally _NAME); on start-up the account is created ONLY if no real
// (non-demo) management account exists yet. An existing account is never modified, so the
// variables cannot be used to take over or reset an account. Remove them after first use.
import { db } from '../db/index.js';
import { EMAIL_RE, USERNAME_RE, createUser, normEmail, normUsername, validatePassword } from './users.js';

export async function bootstrapManagement(env = process.env) {
  const rawUser = env.INITIAL_MANAGEMENT_USERNAME;
  const password = env.INITIAL_MANAGEMENT_PASSWORD || '';
  if (!rawUser && !password) return { status: 'not-configured' };
  const username = normUsername(rawUser || '');
  const email = normEmail(env.INITIAL_MANAGEMENT_EMAIL || '');
  const name = (env.INITIAL_MANAGEMENT_NAME || 'Controller of Examinations').trim();

  const managers = await db().find('users', { role: 'management' });
  if (managers.some((u) => !u.demo)) {
    console.log('[bootstrap] A management account already exists; INITIAL_MANAGEMENT_* is ignored. You can remove these variables.');
    return { status: 'exists' };
  }
  const problem = !USERNAME_RE.test(username) ? 'INITIAL_MANAGEMENT_USERNAME must be 3-40 letters, digits, . _ -'
    : (email && !EMAIL_RE.test(email)) ? 'INITIAL_MANAGEMENT_EMAIL is not a valid email address'
    : password.length < 10 ? 'INITIAL_MANAGEMENT_PASSWORD must be at least 10 characters'
    : validatePassword(password, { email, username });
  if (problem) {
    console.error(`[bootstrap] Management account NOT created: ${problem}.`);
    return { status: 'invalid', problem };
  }
  try {
    await createUser({ name, username, email: email || undefined, role: 'management', password, extra: { registeredVia: 'initial setup (environment)' } });
  } catch (err) {
    console.error(`[bootstrap] Management account NOT created: ${err.message}`);
    return { status: 'error', problem: err.message };
  }
  console.log(`[bootstrap] Created management account "${username}". Remove the INITIAL_MANAGEMENT_* variables now.`);
  return { status: 'created', username };
}
