// Imports records from the local demo file (server/data/demo-db.json) into MySQL, so exams,
// attempts and proctoring records created in local demo mode are not lost.
// Records whose id already exists in MySQL are skipped (never overwritten).
// Usage: npm run migrate:json -- [path/to/demo-db.json]
import '../config.js';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, closeDb, db, initDb } from '../db/index.js';
import { importRecords } from './importRecords.js';

const file = process.argv[2] || path.join(DATA_DIR, 'demo-db.json');
if (!process.env.MYSQL_DATABASE) {
  console.error('Set the MYSQL_* settings in server/.env first (npm run setup).');
  process.exit(1);
}
if (!fs.existsSync(file)) {
  console.error(`File not found: ${file}`);
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
process.env.REQUIRE_MYSQL = 'true';
await initDb();
await importRecords(data);
console.log(`Done. Target: ${db().description}`);
await closeDb();
