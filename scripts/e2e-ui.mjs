// Browser end-to-end checks of the redesigned UI (Playwright + Chromium) against a RUNNING
// development server with demo accounts (npm run demo / npm run dev):
//   node scripts/e2e-ui.mjs [http://localhost:5000]
// Checks: theme persistence (browser + account), live form validation, faculty registration
// (no photo or camera step), management approval in the UI, profile photo upload in Settings,
// change password, role guards.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Playwright is resolved with require(), so a globally installed copy (NODE_PATH) also works.
const { chromium } = createRequire(import.meta.url)('playwright');
const B = process.argv[2] || 'http://localhost:5000';
const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? ` — ${info}` : ''}`); };
const uniq = Date.now().toString(36).slice(-5).toUpperCase();

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
async function signIn(page, portal, id, pw) {
  await page.goto(`${B}/login?portal=${portal}`);
  await page.fill('#username', id);
  await page.fill('#password', pw);
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
}

try {
  // 1. Theme: chosen in the profile menu, kept after reload and on another browser profile.
  let ctx = await browser.newContext();
  let page = await ctx.newPage();
  await signIn(page, 'student', 'demo_student', 'Student@123');
  await page.click('.profile-btn');
  await page.getByRole('button', { name: 'Dark' }).click();
  check('theme switches to dark immediately', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark');
  await page.reload();
  check('dark theme kept after a page refresh', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark');
  await ctx.close();
  ctx = await browser.newContext({ colorScheme: 'light' });
  page = await ctx.newPage();
  await signIn(page, 'student', 'demo_student', 'Student@123');
  await page.waitForTimeout(500);
  check('theme follows the account to a new browser session', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark');
  await page.goto(`${B}/settings`);
  await page.getByRole('radio', { name: /Light/ }).click();
  check('Settings page switches back to light', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light');
  // role guard in the browser
  await page.goto(`${B}/management/approvals`);
  await page.waitForTimeout(500);
  check('a student is redirected away from management pages', !new URL(page.url()).pathname.startsWith('/management'), page.url());
  await ctx.close();

  // 2. Faculty registration: live validation; no photo upload or camera option.
  ctx = await browser.newContext();
  page = await ctx.newPage();
  await page.goto(`${B}/register?type=teacher`);
  await page.fill('#reg-name', 'Ravi2');
  await page.locator('#reg-name').blur();
  check('name with digits shows an inline error while typing', await page.getByText('Name cannot contain numbers').isVisible());
  await page.fill('#reg-name', 'K. Ramesh Iyer');
  check('name with an initial and dot is accepted', !(await page.getByText('Name cannot contain numbers').isVisible()));
  await page.fill('#reg-email', `k.ramesh.${uniq.toLowerCase()}@college.edu`);
  await page.fill('#reg-employeeId', `EMP-${uniq}`);
  await page.fill('#reg-designation', 'Assistant Professor');
  await page.selectOption('#reg-departmentId', { index: 1 });
  await page.fill('#reg-mobileNumber', `98${String(Date.now()).slice(-8)}`);
  check('faculty registration has no photo upload or webcam option', (await page.locator('input[type=file], video, .photo-preview').count()) === 0 && !(await page.getByRole('button', { name: /webcam|camera/i }).count()));
  await page.fill('#reg-password', 'Faculty#2026x');
  await page.fill('#reg-confirmPassword', 'Faculty#2026x');
  check('submit enabled once every field is valid', await page.getByRole('button', { name: /Submit registration/ }).isEnabled());
  await page.getByRole('button', { name: /Submit registration/ }).click();
  await page.waitForSelector('.success-box');
  check('faculty registration submitted as pending', (await page.textContent('.success-box')).includes('submitted'));
  await ctx.close();

  // 3. Management approves it in the UI.
  ctx = await browser.newContext();
  page = await ctx.newPage();
  await signIn(page, 'management', 'management', 'Management@123');
  await page.goto(`${B}/management/approvals`);
  await page.fill('#fq', uniq);
  const card = page.locator('.card', { hasText: `EMP-${uniq}` }).first();
  await card.waitFor();
  await card.getByRole('button', { name: /Approve/ }).click();
  await page.locator('.modal').getByRole('button', { name: 'Approve', exact: true }).click();
  await page.waitForTimeout(800);
  check('approved registration leaves the pending list', (await page.locator('.card', { hasText: `EMP-${uniq}` }).count()) === 0);
  await ctx.close();
  ctx = await browser.newContext();
  page = await ctx.newPage();
  await signIn(page, 'faculty', `EMP-${uniq}`, 'Faculty#2026x');
  check('approved faculty signs in with the employee ID', new URL(page.url()).pathname.startsWith('/admin'));

  // 3b. Profile photo through Settings: upload → preview → save; shown in the top bar.
  await page.goto(`${B}/settings?tab=photo`);
  const jpg = path.join(os.tmpdir(), `face-${uniq}.png`);
  fs.writeFileSync(jpg, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHUlEQVR4nGNkYPjPQApgIkn1qIZRDaMaRjUMKw0ACO4BH6MUPccAAAAASUVORK5CYII=', 'base64'));
  await page.setInputFiles('#settings-photo-file', jpg);
  await page.waitForSelector('[data-testid=photo-new-preview]');
  await page.getByRole('button', { name: 'Save photo' }).click();
  await page.waitForSelector('.topbar .avatar img, header .avatar img', { timeout: 8000 }).catch(() => {});
  check('faculty uploads a profile photo in Settings and it is shown', (await page.locator('[data-testid=photo-current] .avatar img').count()) === 1);
  fs.rmSync(jpg, { force: true });

  // 4. Change password in Settings.
  await page.goto(`${B}/settings?tab=security`);
  await page.fill('#cp-cur', 'Faculty#2026x');
  await page.fill('#cp-new', 'Faculty#2026x');
  check('reusing the current password is refused live', await page.getByText('must be different').isVisible());
  await page.fill('#cp-new', 'Brand#New2026');
  await page.fill('#cp-conf', 'Brand#New2026');
  await page.getByRole('button', { name: 'Change password' }).click();
  await page.waitForSelector('.toast.success');
  check('password changed from Settings', true);
  await ctx.close();
  ctx = await browser.newContext();
  page = await ctx.newPage();
  await signIn(page, 'faculty', `EMP-${uniq}`, 'Brand#New2026');
  check('new password works', new URL(page.url()).pathname.startsWith('/admin'));
  await ctx.close();
} catch (err) {
  check('e2e run completed', false, err.message.split('\n')[0]);
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
