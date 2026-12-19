// Loads environment configuration from server/.env regardless of the directory the
// server is started from (root `npm start`, `node server/src/index.js`, a PaaS, …).
// Values already present in the real environment (e.g. set by the hosting platform)
// always win over the file. A project-root .env is read as a fallback.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ENV_FILE = path.resolve(here, '../.env');
export const ROOT_ENV_FILE = path.resolve(here, '../../.env');

export const loadedEnvFiles = [];
// Automated tests never read server/.env, so `npm test` can never touch your real database
// (Node's test runner sets NODE_TEST_CONTEXT; test/helpers.js sets PROCTOR_SKIP_ENV_FILE).
export const envFilesSkipped = process.env.PROCTOR_SKIP_ENV_FILE === '1' || Boolean(process.env.NODE_TEST_CONTEXT);
for (const file of envFilesSkipped ? [] : [SERVER_ENV_FILE, ROOT_ENV_FILE]) {
  if (fs.existsSync(file)) {
    dotenv.config({ path: file, override: false, quiet: true });
    loadedEnvFiles.push(file);
  }
}
