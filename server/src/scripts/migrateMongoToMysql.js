// One-time import of an existing ProctorExam MongoDB / MongoDB Atlas database into MySQL.
// Reads every collection from MongoDB and inserts the records into the MySQL database
// configured in server/.env. Nothing is deleted from MongoDB; records whose id already
// exists in MySQL are skipped. Login sessions are not copied (users simply sign in again).
// Usage: npm run migrate:mongo -- "mongodb+srv://user:password@cluster.mongodb.net/proctorexam"
import '../config.js';
import { closeDb, db, initDb } from '../db/index.js';
import { TABLE_ORDER } from '../db/mysqlSchema.js';
import { importRecords } from './importRecords.js';

const uri = process.argv[2] || process.env.MONGODB_URI;
if (!uri || !/^mongodb(\+srv)?:\/\//.test(uri)) {
  console.error('Usage: npm run migrate:mongo -- "<your MongoDB connection string, including the database name>"');
  process.exit(1);
}
if (!process.env.MYSQL_DATABASE) {
  console.error('Set the MYSQL_* settings in server/.env first (npm run setup).');
  process.exit(1);
}
let MongoClient;
try {
  ({ MongoClient } = await import('mongodb'));
} catch {
  console.error('The "mongodb" package is not installed. Run "npm install mongodb" in the server folder, then try again.');
  process.exit(1);
}
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
await client.connect();
const source = client.db();
console.log(`Reading MongoDB database "${source.databaseName}" …`);
const data = {};
for (const name of TABLE_ORDER) data[name] = await source.collection(name).find().toArray();
await client.close();

process.env.REQUIRE_MYSQL = 'true';
await initDb();
await importRecords(data);
console.log(`Done. Target: ${db().description}`);
await closeDb();
