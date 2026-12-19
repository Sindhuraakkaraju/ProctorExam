// Account service: one place for identifier normalisation, lookup, uniqueness,
// password policy/hashing, legacy migration and demo-account provisioning.
//
// Normalised lookup keys stored on every user document:
//   usernameKey   = username, trimmed, lower-case           (always present, unique)
//   email         = email, trimmed, lower-case              (optional, unique when present)
//   studentIdKey  = student ID, trimmed, upper-case         (students only, unique when present)
// Login accepts any of: email, username or student ID — normalised the same way.
import bcrypt from 'bcryptjs';
import { getCountries, getCountryCallingCode, parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { encryptField } from './fieldCrypto.js';
import { db } from '../db/index.js';
import { HttpError, bad, newId, str } from '../util.js';
import { demoRoleUsers, seedUsers } from '../seedData.js';

export const BCRYPT_ROUNDS = 12;
// Shared with the browser (instant feedback) — see shared/validation.mjs.
export { EMAIL_RE, STUDENT_ID_RE, validatePassword } from '../../../shared/validation.mjs';
import { poolCompare, poolHash } from './passwordPool.js';
import { EMAIL_RE, STUDENT_ID_RE, normEmployeeId, validateDesignation, validateEmail, validateEmployeeId, validateName, validatePassword, validateStudentId } from '../../../shared/validation.mjs';
export { normEmployeeId };
export const USERNAME_RE = /^[a-z0-9._-]{3,40}$/;

export const normEmail = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
export const normUsername = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
export const normStudentId = (v) => (typeof v === 'string' ? v.trim().toUpperCase() : '');

// Keys derived from a user's fields. Absent values are omitted (never null) so that
// unique indexes treat them as NULL (MySQL allows any number of NULLs in a UNIQUE index).
export function userKeys({ username, email, studentId, employeeId }) {
  const keys = { usernameKey: normUsername(username) };
  const e = normEmail(email);
  if (e) keys.email = e;
  const s = normStudentId(studentId);
  if (s) keys.studentIdKey = s;
  const emp = normEmployeeId(employeeId);
  if (emp) keys.employeeIdKey = emp;
  return keys;
}

// Pre-computed hash used when no user matches, so response time does not reveal
// whether an account exists.
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', 10);

export async function findByIdentifier(raw) {
  const id = typeof raw === 'string' ? raw.trim() : '';
  if (!id) return null;
  if (id.includes('@')) return db().findOne('users', { email: normEmail(id) });
  return (
    (await db().findOne('users', { usernameKey: normUsername(id) })) ||
    (await db().findOne('users', { studentIdKey: normStudentId(id) })) ||
    (await db().findOne('users', { employeeIdKey: normEmployeeId(id) })) ||
    // Legacy documents that have not been migrated yet (exact match only).
    (await db().findOne('users', { username: id }))
  );
}

export async function verifyLogin(identifier, password) {
  const user = await findByIdentifier(identifier);
  const ok = await poolCompare(password, user?.passwordHash || DUMMY_HASH); // worker threads (services/passwordPool.js)
  return ok && user ? user : null;
}

export const hashPassword = (password) => poolHash(password, BCRYPT_ROUNDS);

const COUNTRIES = new Set(getCountries());

// Validates a mobile number for the selected country (ISO 3166 code, e.g. "IN") and
// returns it in E.164 form. Uses libphonenumber metadata; numbers must be mobile-capable.
export function parseMobile(country, number) {
  const c = typeof country === 'string' ? country.trim().toUpperCase() : '';
  const n = typeof number === 'string' ? number.trim() : '';
  if (!c || !COUNTRIES.has(c)) return { field: 'mobileCountry', error: 'Select a valid country code' };
  if (!n) return { field: 'mobileNumber', error: 'Mobile number is required' };
  if (!/^[+0-9\s().-]{4,25}$/.test(n)) return { field: 'mobileNumber', error: 'Mobile number may contain only digits, spaces and + ( ) - .' };
  const p = parsePhoneNumberFromString(n, c);
  if (!p || !p.isValid()) return { field: 'mobileNumber', error: 'Enter a valid mobile number for the selected country code' };
  // Compare calling codes, not ISO countries: several countries share one code (+44 GB/GG/JE/IM, +1 US/CA…).
  if (p.countryCallingCode !== getCountryCallingCode(c)) return { field: 'mobileNumber', error: 'The number does not match the selected country code' };
  const type = p.getType();
  if (type && !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(type)) return { field: 'mobileNumber', error: 'Enter a mobile number (landlines and service numbers are not accepted)' };
  return { e164: p.number, country: c, callingCode: `+${p.countryCallingCode}` };
}

// Masked form shown only to the account owner and to approving faculty, e.g. "+91 ••••••3210".
export const maskMobile = (u) => (u?.mobileLast4 ? `${u.mobileCallingCode || ''} ••••••${u.mobileLast4}`.trim() : null);

export function encryptedMobileFields(m) {
  return { mobileEnc: encryptField(m.e164), mobileLast4: m.e164.slice(-4), mobileCountry: m.country, mobileCallingCode: m.callingCode };
}

export const ACCOUNT_STATUS = { ACTIVE: 'active', PENDING: 'pending', REJECTED: 'rejected', DISABLED: 'disabled' };
// Accounts created before statuses existed have no status and are active.
export const accountStatus = (u) => u?.status || ACCOUNT_STATUS.ACTIVE;

// Throws 409 naming the conflicting field (registration needs to tell the user which one).
export async function assertUnique({ username, email, studentId, employeeId }, exceptId = null) {
  const k = userKeys({ username, email, studentId, employeeId });
  const checks = [
    ['usernameKey', k.usernameKey, 'username', 'This username is already taken'],
    ['email', k.email, 'email', 'An account with this email address already exists'],
    ['studentIdKey', k.studentIdKey, 'studentId', 'An account with this student ID already exists'],
    // a student ID must not collide with another user's username (both are login identifiers)
    ['usernameKey', k.studentIdKey && k.studentIdKey.toLowerCase(), 'studentId', 'An account with this student ID already exists'],
    ['studentIdKey', k.usernameKey && k.usernameKey.toUpperCase(), 'username', 'This username is already taken'],
    ['employeeIdKey', k.employeeIdKey, 'employeeId', 'An account with this employee ID already exists'],
  ];
  for (const [field, value, name, message] of checks) {
    if (!value) continue;
    const hit = await db().findOne('users', { [field]: value });
    if (hit && hit._id !== exceptId) throw new HttpError(409, message, { field: name });
  }
}

export const ROLES = ['student', 'admin', 'management'];
export async function createUser({ name, username, email, studentId, employeeId, role, password, passwordHash, status = 'active', mobile, extra = {} }) {
  if (!ROLES.includes(role)) throw new Error(`Invalid role: ${role}`);
  if (role === 'student') employeeId = null; else studentId = null;
  await assertUnique({ username, email, studentId, employeeId });
  const keys = userKeys({ username, email, studentId, employeeId });
  const user = {
    _id: newId(),
    name,
    username: username.trim(),
    ...keys,
    studentId: role === 'student' ? normStudentId(studentId) || null : null,
    ...(role !== 'student' && employeeId ? { employeeId: normEmployeeId(employeeId) } : {}),
    role,
    status,
    ...(mobile ? encryptedMobileFields(mobile) : {}),
    ...extra,
    passwordHash: passwordHash || (await hashPassword(password)),
    passwordChangedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  try {
    await db().insert('users', user);
  } catch (err) {
    // Unique index hit by a concurrent registration (MySQL ER_DUP_ENTRY, mapped by the store).
    if (err?.duplicateKey || err?.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'An account with these details already exists');
    throw err;
  }
  return user;
}

// Validates a public registration. accountType "student" or "teacher". The role is
// derived here (teacher -> faculty role in PENDING status) and never taken from the body.
export function validateRegistration(body = {}) {
  const errors = {};
  const accountType = body.accountType === 'teacher' ? 'teacher' : body.accountType === 'student' || body.accountType === undefined ? 'student' : null;
  if (!accountType) errors.accountType = 'Choose Student or Teacher / Faculty';
  const name = str(body.name, 200);
  const nameError = validateName(name);
  if (nameError) errors.name = nameError;
  const email = normEmail(body.email);
  const emailError = validateEmail(email);
  if (emailError) errors.email = emailError;
  else if (accountType === 'teacher') {
    const domains = (process.env.FACULTY_EMAIL_DOMAINS || '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
    if (domains.length && !domains.some((d) => email.endsWith(`@${d}`))) errors.email = `Use your official institution email (${domains.map((d) => `@${d}`).join(', ')})`;
  }
  let studentId = null;
  let employeeId = null;
  let designation = null;
  if (accountType === 'student') {
    studentId = normStudentId(body.studentId);
    const idError = validateStudentId(studentId);
    if (idError) errors.studentId = idError;
  } else if (accountType === 'teacher') {
    employeeId = normEmployeeId(body.employeeId);
    const empError = validateEmployeeId(employeeId);
    if (empError) errors.employeeId = empError;
    designation = str(body.designation, 80);
    const desError = validateDesignation(designation);
    if (desError) errors.designation = desError;
  }
  const mobile = parseMobile(body.mobileCountry, body.mobileNumber);
  if (mobile.error) errors[mobile.field] = mobile.error;
  const pwError = validatePassword(body.password, { email, studentId: studentId || employeeId });
  if (pwError) errors.password = pwError;
  if (typeof body.confirmPassword !== 'string' || !body.confirmPassword) errors.confirmPassword = 'Confirm your password';
  else if (body.confirmPassword !== body.password) errors.confirmPassword = 'Passwords do not match';
  const fields = Object.keys(errors);
  if (fields.length) throw bad(errors[fields[0]], { fields: errors });
  return { accountType, name, email, studentId, employeeId, designation, mobile, password: body.password };
}

// Adds normalised keys to users created by older versions of the app. Idempotent; never
// changes names, passwords or roles. Collisions (two legacy users differing only in case)
// are logged and left for an administrator to resolve.
export async function migrateUserKeys() {
  const users = await db().find('users');
  let updated = 0;
  for (const u of users) {
    const keys = userKeys({ username: u.username, email: u.email, studentId: u.role === 'student' ? u.studentId : null, employeeId: u.role !== 'student' ? u.employeeId : null });
    const patch = {};
    for (const [k, v] of Object.entries(keys)) if (u[k] !== v) patch[k] = v;
    if (!Object.keys(patch).length) continue;
    const clash = users.find((o) => o._id !== u._id && ((patch.usernameKey && o.usernameKey === patch.usernameKey) || (patch.email && o.email === patch.email) || (patch.studentIdKey && o.studentIdKey === patch.studentIdKey) || (patch.employeeIdKey && o.employeeIdKey === patch.employeeIdKey)));
    if (clash) {
      console.warn(`[users] Could not normalise account "${u.username}": it conflicts with "${clash.username}". Rename one of them.`);
      continue;
    }
    await db().update('users', u._id, patch);
    Object.assign(u, patch);
    updated += 1;
  }
  if (updated) console.log(`[users] Normalised login keys for ${updated} existing account(s).`);
  return updated;
}

// Resolves a demo student's class from the default structure ({} if it was customised).
async function demoAcademic(a) {
  if (!a) return {};
  const dep = await db().findOne('departments', { code: a.department });
  const sec = dep && (await db().findOne('sections', { departmentId: dep._id, name: a.section }));
  const batches = (await db().find('batches', {}, { sort: { startYear: 1 } })).filter((b) => b.active !== false);
  const bat = batches[a.batch];
  return dep && sec && bat ? { departmentId: dep._id, sectionId: sec._id, batchId: bat._id, profileCompletedAt: new Date().toISOString() } : {};
}

// Creates any MISSING demo account. Existing accounts are never modified, so a real
// user who already owns one of these usernames keeps their password. Created accounts are
// marked demo: true (labelled in the app and refused at sign-in in production).
export async function ensureDemoUsers(list = seedUsers) {
  const created = [];
  for (const { password, academic, accessScope, assign, home, extra: more, status, ...u } of list) {
    const keys = userKeys(u);
    const exists =
      (await db().findOne('users', { usernameKey: keys.usernameKey })) ||
      (keys.email && (await db().findOne('users', { email: keys.email }))) ||
      (keys.studentIdKey && (await db().findOne('users', { studentIdKey: keys.studentIdKey }))) ||
      (keys.employeeIdKey && (await db().findOne('users', { employeeIdKey: keys.employeeIdKey })));
    if (exists) {
      if (exists.role !== u.role) console.warn(`[seed] Demo account "${u.username}" was not created: that identifier belongs to an existing ${exists.role} account.`);
      continue;
    }
    const homeDep = home ? await db().findOne('departments', { code: home }) : null;
    const now = new Date().toISOString();
    const user = await createUser({
      ...u,
      status: status || 'active',
      passwordHash: await bcrypt.hash(password, 10),
      extra: {
        demo: true,
        ...(accessScope ? { accessScope } : {}),
        ...(await demoAcademic(academic)),
        ...(homeDep ? { departmentId: homeDep._id } : {}),
        ...(status === 'pending' ? { statusHistory: [{ status: 'pending', at: now, by: 'demo data' }] } : {}),
        ...(more || {}),
      },
    });
    for (const a of assign || []) {
      const dep = await db().findOne('departments', { code: a.department });
      if (!dep) continue;
      await db().insert('facultyAssignments', { _id: newId(), facultyId: user._id, departmentId: dep._id, sectionId: null, assignedBy: 'demo data', assignedAt: now });
      if (!user.departmentId) await db().update('users', user._id, { departmentId: dep._id });
    }
    created.push(user);
  }
  if (created.length) console.log(`[seed] Created ${created.length} missing demo account(s): ${created.map((c) => c.username).join(', ')}`);
  return created;
}

export const ensureDemoRoleUsers = () => ensureDemoUsers(demoRoleUsers);

// Marks accounts created by older versions' demo seeding as demo accounts — only when the
// account still has the PUBLIC demo password (a real user who owns the username is not
// affected). Runs once per database.
export async function markLegacyDemoAccounts() {
  let n = 0;
  for (const d of seedUsers) {
    const u = await db().findOne('users', { usernameKey: normUsername(d.username) });
    if (!u || u.demo || u.role !== d.role) continue;
    if (await bcrypt.compare(d.password, u.passwordHash || '')) { await db().update('users', u._id, { demo: true }); n += 1; }
  }
  return n;
}
