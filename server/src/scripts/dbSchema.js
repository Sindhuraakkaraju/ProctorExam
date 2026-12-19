// Regenerates database/schema.sql from server/src/db/mysqlSchema.js.
// Usage: npm run db:schema
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { schemaSql } from '../db/mysqlSchema.js';

export const SCHEMA_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../database/schema.sql');
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(path.dirname(SCHEMA_FILE), { recursive: true });
  fs.writeFileSync(SCHEMA_FILE, schemaSql());
  console.log(`Wrote ${SCHEMA_FILE}`);
}
