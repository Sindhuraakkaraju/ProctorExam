// Form-validation rules shared by the browser (instant feedback while typing) and the
// server (authoritative check on every request). One file, so both always agree.
// Pure functions without dependencies: each returns an error message, or null when valid.

export const NAME_MIN = 2;
export const NAME_MAX = 120;
// A name is made of letter groups separated by single spaces, hyphens, apostrophes or an
// initial's dot: "Kavya Reddy", "Anne-Marie", "O'Brien", "D’Souza", "K. Ramesh",
// "Dr. Meera Rao", "R.K. Narayan", "José", "ಸುಮಾ". Letters from every script are allowed
// (\p{L}, with combining marks \p{M} for Indic scripts). Digits and other symbols are not.
const NAME_RE = /^\p{L}[\p{L}\p{M}]*(?:(?:\. ?|[ '’-])\p{L}[\p{L}\p{M}]*)*\.?$/u;

export function validateName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) return 'Full name is required';
  if (/\p{N}/u.test(name)) return 'Name cannot contain numbers';
  const bad = [...new Set(name.replace(/[\p{L}\p{M} '’.-]/gu, ''))];
  if (bad.length) return `Name cannot contain ${bad.map((c) => (c === ' ' ? 'this space character' : `"${c}"`)).join(', ')} — use letters, spaces, hyphens, apostrophes and dots after initials`;
  if (name.replace(/[^\p{L}]/gu, '').length < NAME_MIN) return `Name must be at least ${NAME_MIN} letters`;
  if (name.length > NAME_MAX) return `Name must be at most ${NAME_MAX} characters`;
  if (!/^\p{L}/u.test(name)) return 'Name must start with a letter';
  if (!/[\p{L}\p{M}.]$/u.test(name)) return 'Name must end with a letter';
  if (/\.\p{L}{2,}\./u.test(name) || /\.\./.test(name)) return 'Use a dot only after an initial (e.g. "K. Ramesh")';
  if (!NAME_RE.test(name)) return 'Use a single space, hyphen or apostrophe between parts of the name';
  return null;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
export function validateEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!email) return 'Email address is required';
  if (/\s/.test(email)) return 'Email address cannot contain spaces';
  if (!email.includes('@')) return 'Email address must contain "@" (e.g. name@college.edu)';
  if (email.length > 254 || !EMAIL_RE.test(email)) return 'Enter a valid email address (e.g. name@college.edu)';
  return null;
}

// Registration (roll) number: 4–20 letters or digits; stored in upper case.
export const STUDENT_ID_RE = /^[A-Z0-9]{4,20}$/;
export const normStudentId = (v) => (typeof v === 'string' ? v.trim().toUpperCase() : '');
export function validateStudentId(value) {
  const id = normStudentId(value);
  if (!id) return 'Registration number is required';
  if (/[^A-Z0-9]/.test(id)) return 'Registration number may contain only letters and digits (no spaces or symbols)';
  if (id.length < 4) return 'Registration number must be at least 4 characters';
  if (id.length > 20) return 'Registration number must be at most 20 characters';
  return null;
}

// Employee ID (faculty / management): 3–20 letters, digits, "-" or "/"; stored upper case.
export const EMPLOYEE_ID_RE = /^[A-Z0-9][A-Z0-9/-]{1,18}[A-Z0-9]$/;
export const normEmployeeId = (v) => (typeof v === 'string' ? v.trim().toUpperCase() : '');
export function validateEmployeeId(value) {
  const id = normEmployeeId(value);
  if (!id) return 'Employee ID is required';
  if (/\s/.test(id)) return 'Employee ID cannot contain spaces';
  if (/[^A-Z0-9/-]/.test(id)) return 'Employee ID may contain only letters, digits, "-" and "/"';
  if (id.length < 3) return 'Employee ID must be at least 3 characters';
  if (id.length > 20) return 'Employee ID must be at most 20 characters';
  if (!EMPLOYEE_ID_RE.test(id)) return 'Employee ID must start and end with a letter or digit';
  return null;
}

export function validateDesignation(value, { required = true } = {}) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return required ? 'Designation is required (e.g. Assistant Professor)' : null;
  if (v.length < 2) return 'Designation is too short';
  if (v.length > 80) return 'Designation must be at most 80 characters';
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .,&()'’/-]*$/u.test(v)) return 'Designation may contain letters, spaces and . , & ( ) / - only';
  return null;
}

export const COMMON_PASSWORDS = new Set(['password1', 'password12', 'password123', 'passw0rd', 'qwerty123', 'welcome1', 'welcome123', 'admin123', 'student123', 'abc12345', 'iloveyou1', '12345678a', 'letmein1', 'p@ssw0rd', 'password@123', 'india@123']);
const utf8Length = (s) => new TextEncoder().encode(s).length;
const classes = (pw) => [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(pw)).length;

// Checklist shown under the password field (each item ticks as soon as it is met).
export function passwordChecklist(pw = '') {
  return [
    [pw.length >= 8, 'At least 8 characters'],
    [classes(pw) >= 3, 'Three of: lower-case, upper-case, number, symbol'],
    [Boolean(pw) && !COMMON_PASSWORDS.has(pw.toLowerCase()), 'Not a commonly used password'],
  ];
}

// Strength rule for NEW passwords: 8–72 bytes, at least 3 of {lower-case, upper-case,
// digit, symbol}, not a well-known password, and not equal to the email / username /
// student ID. (Sign-in never applies it, so older accounts keep working.)
export function validatePassword(password, { email, studentId, username } = {}) {
  if (typeof password !== 'string' || !password) return 'Password is required';
  if (password.length < 8) return 'Password must be at least 8 characters';
  if (utf8Length(password) > 72) return 'Password must be at most 72 bytes';
  if (classes(password) < 3) return 'Password must include at least three of: lower-case letter, upper-case letter, number, symbol';
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'This password is too common. Choose a less predictable one';
  const lower = password.toLowerCase();
  for (const v of [email, studentId, username]) if (v && lower === String(v).toLowerCase()) return 'Password must not be the same as your email, username or student ID';
  return null;
}

// 0–4 strength score for the meter (guidance only; validatePassword is the rule).
export function passwordStrength(pw = '') {
  if (!pw) return { score: 0, label: '' };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  score += Math.max(0, classes(pw) - 2);
  if (COMMON_PASSWORDS.has(pw.toLowerCase()) || /^(.)\1+$/.test(pw)) score = 0;
  score = Math.min(4, score);
  return { score, label: ['Very weak', 'Weak', 'Fair', 'Good', 'Strong'][score] };
}

export function validateConfirmPassword(password, confirm) {
  if (!confirm) return 'Confirm your password';
  return confirm === password ? null : 'Passwords do not match';
}

// Sign-in: only presence and basic shape (any existing account must still be able to sign
// in, so strength rules are not applied here).
export function validateLoginIdentifier(value, portal = 'student') {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return portal === 'faculty' || portal === 'management' ? 'Enter your email, username or employee ID' : 'Enter your registration number, email or username';
  if (v.length > 254) return 'This is too long to be an email, username or registration number';
  if (/\s/.test(v)) return 'Remove the spaces — emails, usernames and registration numbers have none';
  if (v.includes('@') && !EMAIL_RE.test(v.toLowerCase())) return 'This email address is incomplete (e.g. name@college.edu)';
  return null;
}
export function validateLoginPassword(value) {
  if (typeof value !== 'string' || !value) return 'Password is required';
  if (value.length > 200) return 'Password is too long';
  return null;
}
