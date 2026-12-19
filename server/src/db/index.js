// Storage selection. There is ONE data-access interface (find/findOne/insert/update/...)
// implemented by two stores:
//   - MySQL (mysqlStore.js)     — the real persistence layer, used whenever MYSQL_DATABASE is set.
//   - Local JSON (jsonStore.js) — development-only demo mode, never used in production.
//
// Rules (no silent fallback):
//   MYSQL_DATABASE set     -> MySQL. If it cannot connect, initDb() throws and the server does
//                             not start (in every environment), with a diagnosis of the cause.
//                             Development only: ALLOW_DEMO_FALLBACK=true opts into falling back.
//   MYSQL_DATABASE not set -> production: refuse to start.
//                             development: local demo mode (JSON file) with an explicit warning,
//                             unless REQUIRE_MYSQL=true.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJsonStore } from './jsonStore.js';
import { createMysqlStore, diagnoseMysqlError, mysqlConfigFromEnv } from './mysqlStore.js';
import { runMigrations } from './migrations.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, '../../data');

let store = null;
let warning = null;

export const isProduction = () => process.env.NODE_ENV === 'production';

export class DatabaseConfigError extends Error {}

export { diagnoseMysqlError };

// A printable description of the MySQL target (never includes the password).
export const describeMysql = (cfg) => `${cfg.user}@${cfg.host}:${cfg.port}/${cfg.database || '(no database)'}`;

// Checks the MySQL settings for obvious mistakes. Returns an error message or null.
export function checkMysqlConfig(env = process.env) {
  if (!env.MYSQL_DATABASE) return null;
  if (!/^[A-Za-z0-9_]{1,64}$/.test(env.MYSQL_DATABASE)) return 'MYSQL_DATABASE may contain only letters, digits and underscores (e.g. proctorexam).';
  if (env.MYSQL_PORT && !/^\d{1,5}$/.test(env.MYSQL_PORT)) return 'MYSQL_PORT must be a number (MySQL default: 3306).';
  if (/^<.*>$|^your[-_ ]?password$/i.test(env.MYSQL_PASSWORD || '')) return 'MYSQL_PASSWORD still contains a placeholder. Put your real MySQL password in server/.env.';
  return null;
}

async function connectWithRetry(cfg, attempts) {
  let lastError;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      return await createMysqlStore(cfg);
    } catch (err) {
      lastError = err;
      console.error(`[db] MySQL connection attempt ${i}/${attempts} failed: ${err.message}`);
      // Wrong password / missing database will not fix themselves: stop retrying.
      if (['ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR', 'ER_DBACCESS_DENIED_ERROR'].includes(err.code)) break;
      if (/^Database upgrade step failed/.test(err.message)) throw new DatabaseConfigError(`Connected to MySQL, but the automatic schema upgrade failed: ${err.message}. Nothing was dropped or changed in your existing data. Check that the MySQL user has ALTER and REFERENCES privileges, or run "npm run db:migrate -- --dry-run" to see the planned steps.`);
      if (i < attempts) await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
  throw lastError;
}

export async function initDb({ mysql, jsonFile, attempts } = {}) {
  const file = jsonFile || path.join(DATA_DIR, 'demo-db.json');
  const prod = isProduction();
  const required = prod || process.env.REQUIRE_MYSQL === 'true';
  const cfg = { ...mysqlConfigFromEnv(), ...(mysql || {}) };

  if (!cfg.database) {
    if (required) {
      throw new DatabaseConfigError('MYSQL_DATABASE is not set. MySQL is required in production (NODE_ENV=production) — refusing to start without persistent storage. Configure MYSQL_HOST, MYSQL_USER, MYSQL_PASSWORD and MYSQL_DATABASE in server/.env.');
    }
    warning = 'MYSQL_DATABASE is not set. Running in LOCAL DEMO MODE — data is saved to a local JSON file, not MySQL. Do not use this mode for deployment.';
    console.warn(`[db] WARNING: ${warning}`);
    store = createJsonStore(file);
    await runMigrations(store);
    return store;
  }

  const problem = mysql ? null : checkMysqlConfig();
  if (problem) throw new DatabaseConfigError(problem);
  console.log(`[db] Connecting to MySQL at ${describeMysql(cfg)} …`);
  let connected;
  try {
    connected = await connectWithRetry(cfg, attempts ?? 3);
  } catch (err) {
    const hint = diagnoseMysqlError(err);
    const reason = `${err.message}${hint ? ` — ${hint}` : ''}`;
    if (required || process.env.ALLOW_DEMO_FALLBACK !== 'true') {
      throw new DatabaseConfigError(`Could not connect to MySQL (${reason}). The server will not start without the configured database; fix the MYSQL_* settings in server/.env (check with "npm run db:check"), or remove MYSQL_DATABASE to use local demo mode in development.`);
    }
    warning = `MySQL connection failed (${reason}). ALLOW_DEMO_FALLBACK=true, so running in LOCAL DEMO MODE — data is saved to a local JSON file, NOT MySQL.`;
    console.error(`[db] WARNING: ${warning}`);
    store = createJsonStore(file);
    await runMigrations(store);
    return store;
  }
  store = connected;
  warning = null;
  console.log(`[db] Connected: ${store.description} — server ${store.serverVersion}`);
  // Data migrations run after a successful connection; a failure here is reported as such
  // (each migration is a transaction, so a failed one leaves no partial changes).
  try {
    await runMigrations(store);
  } catch (err) {
    throw new DatabaseConfigError(`Connected to MySQL, but a database upgrade (migration) failed: ${err.message}. No partial changes were kept. Your data is unchanged; please report this error.`);
  }
  return store;
}

export function db() {
  if (!store) throw new Error('Database not initialised');
  return store;
}

// Live status: queries MySQL on every call so /api/health never reports a stale state.
export async function dbStatus() {
  if (!store) return { mode: null, connected: false, description: 'not initialised', warning };
  if (store.mode === 'json') return { mode: 'json', connected: true, persistent: 'local-file', description: store.description, warning };
  try {
    const started = Date.now();
    await store.ping();
    return { mode: 'mysql', connected: true, persistent: 'mysql', description: store.description, serverVersion: store.serverVersion, latencyMs: Date.now() - started, warning: null };
  } catch (err) {
    return { mode: 'mysql', connected: false, persistent: 'mysql', description: store.description, warning: `MySQL is not reachable: ${err.message}` };
  }
}

export function dbInfo() {
  return { mode: store?.mode, description: store?.description, warning };
}

export async function closeDb() {
  await store?.close();
  store = null;
}
