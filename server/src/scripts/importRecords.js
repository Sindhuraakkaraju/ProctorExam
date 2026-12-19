// Shared by the migration scripts: inserts records into MySQL in dependency order
// (users before exams before attempts, …). Records whose id already exists are skipped
// (never overwritten). Records that break a relationship (e.g. a violation whose attempt
// no longer exists) are skipped and reported.
import { db } from '../db/index.js';
import { TABLE_ORDER, TABLES } from '../db/mysqlSchema.js';

const plain = (v) => {
  if (v === null || v === undefined) return v;
  if (typeof v === 'object' && v._bsontype === 'ObjectId') return v.toString();
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
};

export async function importRecords(data, { skip = ['sessions'] } = {}) {
  const unknown = Object.keys(data).filter((c) => !TABLES[c]);
  if (unknown.length) console.warn(`Ignoring unknown collections: ${unknown.join(', ')}`);
  const summary = {};
  for (const collection of TABLE_ORDER) {
    const docs = data[collection];
    if (!Array.isArray(docs) || skip.includes(collection)) continue;
    const s = { inserted: 0, existing: 0, failed: 0 };
    for (const raw of docs) {
      const doc = plain(raw);
      if (!doc?._id) { s.failed += 1; continue; }
      if (await db().findOne(collection, { _id: doc._id })) { s.existing += 1; continue; }
      try {
        await db().insert(collection, doc);
        s.inserted += 1;
      } catch (err) {
        s.failed += 1;
        console.warn(`  ${collection} ${doc._id}: not imported (${err.code || ''} ${err.message.split('\n')[0]})`);
      }
    }
    summary[collection] = s;
    console.log(`${TABLES[collection].table.padEnd(18)} inserted ${s.inserted}, skipped ${s.existing} existing, ${s.failed} failed`);
  }
  return summary;
}
