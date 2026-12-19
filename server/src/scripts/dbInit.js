// Creates the MySQL database (if it does not exist) and all tables, using the MYSQL_*
// settings in server/.env. Safe to run again: existing tables and data are never changed.
// Usage: npm run db:init
import { loadedEnvFiles, SERVER_ENV_FILE } from '../config.js';
import { checkMysqlConfig, describeMysql } from '../db/index.js';
import { createDatabaseIfMissing, createMysqlStore, diagnoseMysqlError, mysqlConfigFromEnv } from '../db/mysqlStore.js';
import { TABLES, TABLE_ORDER } from '../db/mysqlSchema.js';

console.log(`Environment file: ${loadedEnvFiles.length ? loadedEnvFiles.join(', ') : `none found (expected ${SERVER_ENV_FILE})`}`);
const cfg = mysqlConfigFromEnv();
if (!cfg.database) {
  console.error('MYSQL_DATABASE is not set. Run "npm run setup" first (or add the MYSQL_* settings to server/.env).');
  process.exit(2);
}
const problem = checkMysqlConfig();
if (problem) { console.error(problem); process.exit(1); }
console.log(`MySQL: ${describeMysql(cfg)}`);
try {
  const created = await createDatabaseIfMissing(cfg);
  console.log(created ? `Created database "${cfg.database}".` : `Database "${cfg.database}" already exists (kept).`);
  const store = await createMysqlStore(cfg);
  console.log(`Tables ready (MySQL ${store.serverVersion}):`);
  for (const name of TABLE_ORDER) console.log(`  ${TABLES[name].table.padEnd(18)} ${await store.count(name)} rows`);
  await store.close();
  console.log('\nDone. Start the server with "npm run demo" (demo accounts and sample exams are added on first start in development).');
} catch (err) {
  console.error(`FAILED: ${err.message}`);
  const hint = diagnoseMysqlError(err);
  if (hint) console.error(`Hint: ${hint}`);
  process.exit(1);
}
