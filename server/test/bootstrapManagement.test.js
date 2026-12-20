// First management account from INITIAL_MANAGEMENT_* (hosts without a terminal, e.g. Render free).
import assert from 'node:assert/strict';
import test from 'node:test';
import { startApp } from './helpers.js';
import { bootstrapManagement } from '../src/services/bootstrapManagement.js';

const ENV = { INITIAL_MANAGEMENT_USERNAME: 'coe', INITIAL_MANAGEMENT_EMAIL: 'coe@college.example', INITIAL_MANAGEMENT_PASSWORD: 'Strong#Mgmt2026', INITIAL_MANAGEMENT_NAME: 'Controller of Examinations' };

test('creates the first real management account once (demo accounts do not count) and never changes it', async () => {
  const app = await startApp();
  try {
    assert.equal((await bootstrapManagement({})).status, 'not-configured');
    const first = await bootstrapManagement(ENV);
    assert.equal(first.status, 'created');
    const token = await app.login('coe', 'Strong#Mgmt2026');
    const me = await app.api('GET', '/api/auth/me', { token });
    assert.equal((me.body.user || me.body).role, 'management');
    // A second start with different values must NOT reset or take over the account.
    const again = await bootstrapManagement({ ...ENV, INITIAL_MANAGEMENT_PASSWORD: 'Another#Pass2026' });
    assert.equal(again.status, 'exists');
    await app.login('coe', 'Strong#Mgmt2026');
    const r = await app.api('POST', '/api/auth/login', { body: { username: 'coe', password: 'Another#Pass2026' } });
    assert.equal(r.status, 401);
  } finally { await app.stop(); }
});

test('refuses weak or malformed values without creating anything', async () => {
  const app = await startApp();
  try {
    assert.equal((await bootstrapManagement({ ...ENV, INITIAL_MANAGEMENT_PASSWORD: 'short' })).status, 'invalid');
    assert.equal((await bootstrapManagement({ ...ENV, INITIAL_MANAGEMENT_USERNAME: 'x' })).status, 'invalid');
    assert.equal((await bootstrapManagement({ ...ENV, INITIAL_MANAGEMENT_EMAIL: 'not-an-email' })).status, 'invalid');
    const r = await app.api('POST', '/api/auth/login', { body: { username: 'coe', password: ENV.INITIAL_MANAGEMENT_PASSWORD } });
    assert.equal(r.status, 401);
  } finally { await app.stop(); }
});
