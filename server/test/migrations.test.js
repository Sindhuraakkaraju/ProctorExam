// Data upgrade steps (server/src/db/migrations.js) run against a store holding records
// written by earlier versions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('phone-detection upgrade: exams on the old defaults move to YOLOX-S 0.35; customised exams are untouched; re-running changes nothing', async () => {
  const { createJsonStore } = await import('../src/db/jsonStore.js');
  const { MIGRATIONS } = await import('../src/db/migrations.js');
  const step = MIGRATIONS.find((m) => m.id === '2026-10-22-05-phone-detection-model');
  assert.ok(step, 'migration exists');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  const store = createJsonStore(path.join(dir, 'db.json'));
  await store.init?.();
  const base = { title: 'x', status: 'published', duration: 10 };
  await store.insert('exams', { _id: 'old-default', ...base, vision: { enabled: true, phoneDetection: true, minPhoneConfidence: 0.45, phoneHits: 2 } });
  await store.insert('exams', { _id: 'custom', ...base, vision: { enabled: true, phoneDetection: true, minPhoneConfidence: 0.6 } });
  await store.insert('exams', { _id: 'chosen', ...base, vision: { phoneModel: 'yolox-tiny', minPhoneConfidence: 0.45 } });
  await store.insert('exams', { _id: 'no-vision', ...base });
  assert.match(await step.up(store), /^1 exams updated$/);
  const get = async (id) => (await store.findOne('exams', { _id: id })).vision;
  assert.deepEqual(await get('old-default'), { enabled: true, phoneDetection: true, minPhoneConfidence: 0.35, phoneHits: 2, phoneModel: 'yolox-s' }, 'other settings kept');
  assert.deepEqual(await get('custom'), { enabled: true, phoneDetection: true, minPhoneConfidence: 0.6 }, 'faculty-customised threshold not changed');
  assert.equal((await get('chosen')).phoneModel, 'yolox-tiny');
  assert.equal(await get('no-vision'), undefined);
  assert.match(await step.up(store), /^0 exams updated$/, 'idempotent');
  await store.close?.();
});
