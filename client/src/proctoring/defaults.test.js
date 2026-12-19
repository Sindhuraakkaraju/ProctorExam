import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_VISION } from './defaults.js';
import { DEFAULT_VISION as SERVER } from '../../../server/src/constants.js';

test('client camera defaults are identical to the server defaults (one policy everywhere)', () => {
  assert.deepEqual(DEFAULT_VISION, SERVER);
});
