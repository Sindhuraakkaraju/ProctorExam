// Creates (or resets the password of) a faculty/admin account in the ACTIVE database.
// Usage:
//   ADMIN_USERNAME=faculty ADMIN_EMAIL=faculty@college.edu ADMIN_PASSWORD='a-strong-passw0rd' ADMIN_NAME='Exam Coordinator' npm run create-admin
// or: npm run create-admin -- --username faculty --email faculty@college.edu --password '...' --name 'Exam Coordinator'
// Creates administrators with ALL-department access (teachers who register in the app start
// with no data access until an administrator approves them and assigns departments).
import '../config.js';
import { closeDb, db, initDb } from '../db/index.js';
import { EMAIL_RE, USERNAME_RE, assertUnique, createUser, hashPassword, migrateUserKeys, normEmail, normUsername, userKeys, validatePassword } from '../services/users.js';

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};
const username = normUsername(arg('username') || process.env.ADMIN_USERNAME || '');
const email = normEmail(arg('email') || process.env.ADMIN_EMAIL || '');
const password = arg('password') || process.env.ADMIN_PASSWORD || '';
const role = arg('role') === 'management' || process.env.CREATE_ROLE === 'management' ? 'management' : 'admin';
const label = role === 'management' ? 'management' : 'faculty';
const name = (arg('name') || process.env.ADMIN_NAME || (role === 'management' ? 'Examination Management' : 'Faculty Administrator')).trim();
const employeeId = arg('employee-id') || process.env.ADMIN_EMPLOYEE_ID || undefined;
const designation = arg('designation') || process.env.ADMIN_DESIGNATION || undefined;

if (!USERNAME_RE.test(username)) {
  console.error('Provide a username (3-40 letters, digits, . _ -) via --username or ADMIN_USERNAME.');
  process.exit(1);
}
if (email && !EMAIL_RE.test(email)) {
  console.error('The --email / ADMIN_EMAIL value is not a valid email address.');
  process.exit(1);
}
const pwError = password.length < 10 ? 'Faculty and management passwords must be at least 10 characters' : validatePassword(password, { email, username });
if (pwError) {
  console.error(`${pwError} (--password or ADMIN_PASSWORD).`);
  process.exit(1);
}

await initDb();
await migrateUserKeys();
const existing = await db().findOne('users', { usernameKey: username });
if (existing) {
  if (existing.role !== role) {
    console.error(`User "${username}" exists but is not a ${label} account (it is "${existing.role}"). Roles are never changed by this command; choose another username.`);
    process.exit(1);
  }
  const patch = { passwordHash: await hashPassword(password), name, passwordChangedAt: new Date().toISOString() };
  if (email) {
    try {
      await assertUnique({ email }, existing._id);
    } catch (err) {
      console.error(err.message);
      process.exit(1);
    }
    patch.email = userKeys({ username, email }).email;
  }
  await db().update('users', existing._id, patch);
  await db().removeMany('sessions', { userId: existing._id });
  console.log(`Updated ${label} account "${username}" in ${db().description}. Existing sessions were signed out.`);
} else {
  try {
    // Accounts created from the server command line are administrators with all-department access.
    await createUser({ name, username, email, employeeId, role, password, extra: { ...(role === 'admin' ? { accessScope: 'all' } : {}), ...(designation ? { designation } : {}), registeredVia: 'command line' } });
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  console.log(`Created ${label} account "${username}"${email ? ` <${email}>` : ''} in ${db().description}.`);
}
await closeDb();
