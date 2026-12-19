// Shows and applies database upgrades for the MySQL database configured in server/.env.
//   npm run db:migrate              → applies pending schema changes and data migrations
//   npm run db:migrate -- --dry-run → only lists what would be done (changes nothing)
// The server applies the same upgrades automatically on startup. Upgrades are additive:
// they never drop tables or columns and never delete records. Back up first anyway
// (MySQL Workbench → Server → Data Export, or mysqldump).
import { loadedEnvFiles, SERVER_ENV_FILE } from '../config.js';
import { checkMysqlConfig, describeMysql } from '../db/index.js';
import { createMysqlStore, diagnoseMysqlError, mysqlConfigFromEnv } from '../db/mysqlStore.js';
import { migrationStatus, runMigrations } from '../db/migrations.js';

const dryRun = process.argv.includes('--dry-run');
console.log(`Environment file: ${loadedEnvFiles.length ? loadedEnvFiles.join(', ') : `none found (expected ${SERVER_ENV_FILE})`}`);
const cfg = mysqlConfigFromEnv();
if (!cfg.database) { console.error('MYSQL_DATABASE is not set — nothing to migrate (demo mode upgrades itself).'); process.exit(2); }
const problem = checkMysqlConfig();
if (problem) { console.error(problem); process.exit(1); }
console.log(`MySQL: ${describeMysql(cfg)}${dryRun ? '  (DRY RUN — no changes will be made)' : ''}\n`);
let store;
try {
  store = await createMysqlStore({ ...cfg, dryRun });
} catch (err) {
  console.error(`FAILED: ${err.message}`);
  const hint = diagnoseMysqlError(err);
  if (hint) console.error(`Hint: ${hint}`);
  process.exit(1);
}
const { applied, warnings } = store.schemaChanges;
console.log(`Schema: ${applied.length ? `${applied.length} change(s) ${dryRun ? 'needed' : 'applied'}` : 'up to date'}`);
for (const a of applied) console.log(`  - ${a}`);
for (const w of warnings) console.log(`  ! ${w}`);
let status;
if (dryRun && applied.some((a) => a.includes('schema_migrations'))) {
  status = (await import('../db/migrations.js')).MIGRATIONS.map((m) => ({ id: m.id, description: m.description, appliedAt: null }));
} else {
  if (!dryRun) await runMigrations(store, { log: () => {} });
  status = await migrationStatus(store);
}
console.log('\nData migrations:');
for (const m of status) console.log(`  ${m.appliedAt ? `applied ${m.appliedAt.slice(0, 19).replace('T', ' ')}` : (dryRun ? 'PENDING' : 'PENDING')}  ${m.id} — ${m.description}`);
await store.close();
console.log(dryRun ? '\nDry run finished. Run "npm run db:migrate" (or just start the server) to apply.' : '\nDatabase is up to date.');
