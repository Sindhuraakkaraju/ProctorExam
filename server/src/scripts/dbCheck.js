// Checks the database configuration exactly as the server would use it, without starting
// the server: which .env file was read, the MySQL settings (password hidden), whether MySQL
// is reachable, and how many rows each table has.
// Usage: npm run db:check
import { loadedEnvFiles, SERVER_ENV_FILE } from '../config.js';
import { checkMysqlConfig, closeDb, db, describeMysql, initDb } from '../db/index.js';
import { mysqlConfigFromEnv } from '../db/mysqlStore.js';
import { TABLES, TABLE_ORDER } from '../db/mysqlSchema.js';

console.log(`Environment file: ${loadedEnvFiles.length ? loadedEnvFiles.join(', ') : `none found (expected ${SERVER_ENV_FILE})`}`);
const cfg = mysqlConfigFromEnv();
if (!cfg.database) {
  console.log('MYSQL_DATABASE: not set → the server would run in LOCAL DEMO MODE (development) or refuse to start (production).');
  console.log(`Fix: run "npm run setup" or add the MYSQL_* settings to ${SERVER_ENV_FILE}`);
  process.exit(2);
}
console.log(`MySQL: ${describeMysql(cfg)} (password ${cfg.password ? 'set' : 'EMPTY'})`);
const problem = checkMysqlConfig();
if (problem) {
  console.error(`\nFAILED: ${problem}`);
  process.exit(1);
}
try {
  process.env.REQUIRE_MYSQL = 'true';
  await initDb({ attempts: 1 });
} catch (err) {
  console.error(`\nFAILED: ${err.message}`);
  process.exit(1);
}
console.log(`Connected: ${db().description} — MySQL server ${db().serverVersion}`);
console.log('Rows per table:');
for (const name of TABLE_ORDER) console.log(`  ${TABLES[name].table.padEnd(18)} ${await db().count(name)}`);
console.log('\nOK — the server will store all data in this MySQL database.');
await closeDb();
