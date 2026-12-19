// Shared form-validation rules (shared/validation.mjs): used live in the browser and
// enforced again by the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateName, validateEmail, validateStudentId, validatePassword, validateConfirmPassword, validateLoginIdentifier, validateLoginPassword, passwordChecklist } from '../../shared/validation.mjs';
import { startApp } from './helpers.js';

test('names: letters, spaces, hyphens, apostrophes and dots after initials', () => {
  for (const ok of ['Kavya Reddy', 'Anne-Marie', "O'Brien", 'D’Souza', 'José Álvarez', 'ಸುಮಾ ರಾವ್', 'Lakshmi Narayanan', 'Al']) assert.equal(validateName(ok), null, ok);
  assert.match(validateName(''), /required/);
  assert.match(validateName('   '), /required/);
  assert.match(validateName('R2D2'), /numbers/);
  assert.equal(validateName('Dr. Ravi'), null, 'titles with a dot are legitimate');
  assert.equal(validateName('K. Ramesh'), null, 'initial with a dot');
  assert.equal(validateName('R.K. Narayan'), null);
  assert.match(validateName('Ravi..Kumar'), /dot only after an initial|single space/);
  assert.equal(validateName('Dr Ravi'), null);
  assert.equal(validateName('R K Narayan'), null, 'initials without dots');
  assert.match(validateName('Ravi@Kumar'), /"@"/);
  assert.match(validateName('A'), /at least 2/);
  assert.match(validateName('-Ravi'), /start with a letter/);
  assert.match(validateName("Ravi'"), /end with a letter/);
  assert.match(validateName('Ravi  Kumar'), /single space/);
  assert.match(validateName('Ravi--Kumar'), /single space/);
  assert.match(validateName('x'.repeat(121)), /at most 120/);
});

test('email, registration number and password rules', () => {
  assert.equal(validateEmail('name@college.edu'), null);
  assert.match(validateEmail(''), /required/);
  assert.match(validateEmail('name college.edu'), /spaces/);
  assert.match(validateEmail('namecollege.edu'), /"@"/);
  assert.match(validateEmail('name@college'), /valid email/);
  assert.equal(validateStudentId('22cs0501'), null, 'lower case is accepted and stored upper case');
  assert.match(validateStudentId(''), /required/);
  assert.match(validateStudentId('22-CS-05'), /only letters and digits/);
  assert.match(validateStudentId('A1'), /at least 4/);
  assert.match(validateStudentId('A'.repeat(21)), /at most 20/);
  assert.equal(validatePassword('Strong#2026'), null);
  assert.match(validatePassword(''), /required/);
  assert.match(validatePassword('Ab1!'), /at least 8/);
  assert.match(validatePassword('alllowercase1'), /three of/);
  assert.match(validatePassword('Password123'), /too common/);
  assert.match(validatePassword('22CS0501xY', { studentId: '22cs0501xy' }), /same as/);
  assert.match(validateConfirmPassword('Strong#2026', ''), /Confirm/);
  assert.match(validateConfirmPassword('Strong#2026', 'Strong#2027'), /do not match/);
  assert.deepEqual(passwordChecklist('Strong#2026').map(([ok]) => ok), [true, true, true]);
});

test('sign-in checks presence and shape only (old passwords still work)', () => {
  assert.equal(validateLoginIdentifier('student'), null);
  assert.equal(validateLoginIdentifier('22CS0501'), null);
  assert.match(validateLoginIdentifier(''), /registration number/);
  assert.match(validateLoginIdentifier('', 'faculty'), /email, username or employee ID/);
  assert.match(validateLoginIdentifier('', 'management'), /employee ID/);
  assert.match(validateLoginIdentifier('stu dent'), /spaces/);
  assert.match(validateLoginIdentifier('name@college'), /incomplete/);
  assert.equal(validateLoginPassword('student123'), null, 'a weak legacy password is not rejected at sign-in');
  assert.match(validateLoginPassword(''), /required/);
});

test('the server enforces the same rules on registration, field by field', async () => {
  const t = await startApp();
  try {
    const S = (await t.api('GET', '/api/academic/structure')).body;
    const dep = S.departments[0];
    const r = await t.api('POST', '/api/auth/register', { body: { accountType: 'student', name: 'Dr. R2', email: 'bad-email', studentId: '22-CS', mobileCountry: 'IN', mobileNumber: '12', password: 'weak', confirmPassword: 'x', departmentId: dep._id, sectionId: dep.sections[0]._id, batchId: S.batches[0]._id } });
    assert.equal(r.status, 400);
    const f = r.body.details.fields;
    assert.match(f.name, /numbers/);
    assert.match(f.email, /"@"/);
    assert.match(f.studentId, /only letters and digits/);
    assert.ok(f.mobileNumber);
    assert.match(f.password, /at least 8/);
    assert.match(f.confirmPassword, /do not match/);
    const ok = await t.api('POST', '/api/auth/register', { body: { accountType: 'student', name: "Anne-Marie O'Brien", email: 'anne@example.org', studentId: '22cs0777', mobileCountry: 'IN', mobileNumber: '9876500077', password: 'Strong#2026', confirmPassword: 'Strong#2026', departmentId: dep._id, sectionId: dep.sections[0]._id, batchId: S.batches[0]._id } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(ok.body.user.name, "Anne-Marie O'Brien");
    // existing accounts with any password still sign in (sign-in never applies strength rules)
    assert.equal((await t.api('POST', '/api/auth/login', { body: { identifier: 'student', password: 'student123' } })).status, 200);
  } finally {
    await t.stop();
  }
});
