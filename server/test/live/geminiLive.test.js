// REAL Gemini test of the website's chat path — run with:  npm run test:ai-live
// Not part of `npm test` (it needs internet access and your key). It reads GEMINI_API_KEY
// (and GEMINI_MODEL, if set) from server/.env, starts the app in-process on a temporary
// demo database (your MySQL data is not touched), signs in as the demo student and sends a
// message through POST /api/chat — the same request the chat widget makes. The key is
// never printed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { startApp } from '../helpers.js';

const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.env');
const conf = fs.existsSync(envFile) ? dotenv.parse(fs.readFileSync(envFile)) : {};

test('website chat → server → real Gemini → reply (real network request)', { timeout: 120000 }, async () => {
  assert.ok(conf.GEMINI_API_KEY, `GEMINI_API_KEY is not set in ${envFile}. Add it (see README section 6) and run again.`);
  const env = { GEMINI_API_KEY: conf.GEMINI_API_KEY, ...(conf.GEMINI_MODEL ? { GEMINI_MODEL: conf.GEMINI_MODEL } : {}) };
  if (conf.GEMINI_API_BASE) env.GEMINI_API_BASE = conf.GEMINI_API_BASE;
  const t = await startApp({ env });
  try {
    const token = await t.login('student', 'student123');
    const r = await t.api('POST', '/api/chat', { token, body: { message: 'This is an automated connection test. Reply with exactly: PROCTOREXAM-OK' } });
    const body = JSON.stringify(r.body);
    assert.ok(!body.includes(conf.GEMINI_API_KEY), 'the key must never appear in a response');
    assert.equal(r.status, 200, `chat failed: ${r.body.error} (${r.body.details?.code || 'no code'})`);
    const text = r.body.reply?.text || '';
    assert.ok(text.trim().length > 0, 'empty reply');
    console.log(`\nGemini (${r.body.model}) replied through /api/chat: ${text.slice(0, 120)}\n`);
    assert.match(text, /PROCTOREXAM-OK/, 'the reply did not follow the test instruction — the connection works, but check the model output');
    const h = await t.api('GET', '/api/health');
    assert.equal(h.body.ai.verified, true, 'health shows Gemini as verified after a real reply');
    // Conversation context: the second message is answered with the first in the history.
    const r2 = await t.api('POST', '/api/chat', { token, body: { message: 'What exact text did I ask you to reply with in my previous message? Answer with that text only.' } });
    assert.equal(r2.status, 200, `second message failed: ${r2.body.error}`);
    assert.match(r2.body.reply?.text || '', /PROCTOREXAM-OK/, 'earlier turns are sent as context');
  } finally {
    await t.stop();
  }
});
