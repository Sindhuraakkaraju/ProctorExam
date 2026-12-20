// MySQL store — the persistent storage layer (MySQL Community Server 8.0+).
//
// Implements the same small data-access interface as the local demo store (jsonStore.js),
// so routes and services are storage-agnostic:
//   find(collection, filter, { sort, limit }) · findOne · count · insert · insertMany
//   update(collection, id, patch) · remove · removeMany · transaction(fn) · ping · close
// Filters support equality, null, { $in: [...] } and { $ne: value }.
//
// Safety
//   - Every value is sent as a bound parameter (`?`); table and column names come only from
//     the fixed schema in mysqlSchema.js, never from user input.
//   - Multi-row writes and read-modify-write updates run inside transactions.
//   - db().transaction(fn) runs fn on one connection inside a transaction; any store call
//     made while fn runs (even in other modules) joins that transaction automatically.
import { AsyncLocalStorage } from 'node:async_hooks';
import mysql from 'mysql2/promise';
import { TABLES, TABLE_ORDER, columnDdl, fkDdl, fkName, indexCols, indexName, tableDdl, uniqueName } from './mysqlSchema.js';

const txContext = new AsyncLocalStorage();

export class DuplicateKeyError extends Error {
  constructor(message, cause) {
    super(message);
    this.code = 'DUPLICATE_KEY';
    this.duplicateKey = true;
    this.cause = cause;
  }
}

// Connection options from the environment (server/.env).
export function mysqlConfigFromEnv(env = process.env) {
  return {
    // Values pasted into hosting dashboards often carry a stray space or line break; drop them.
    host: (env.MYSQL_HOST || '').trim() || '127.0.0.1',
    port: Number(env.MYSQL_PORT) || 3306,
    user: (env.MYSQL_USER || '').trim() || 'root',
    password: (env.MYSQL_PASSWORD ?? '').replace(/^[\s\u200b\ufeff]+|[\s\u200b\ufeff]+$/g, ''),
    database: env.MYSQL_DATABASE || '',
    ssl: env.MYSQL_SSL === 'true' ? { rejectUnauthorized: env.MYSQL_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined,
    connectionLimit: Number(env.MYSQL_CONNECTION_LIMIT) || 10,
  };
}

export const isSafeDatabaseName = (name) => /^[A-Za-z0-9_]{1,64}$/.test(name);

const baseOptions = (cfg) => ({
  host: cfg.host,
  port: cfg.port,
  user: cfg.user,
  password: cfg.password,
  ssl: cfg.ssl,
  charset: 'utf8mb4',
  timezone: 'Z', // all DATETIME values are UTC
  dateStrings: false,
  decimalNumbers: true,
  connectTimeout: 10000,
});

// Creates the database (if it does not exist) — used by `npm run db:init` and setup.
export async function createDatabaseIfMissing(cfg) {
  if (!isSafeDatabaseName(cfg.database)) throw new Error(`Invalid MYSQL_DATABASE name "${cfg.database}": use only letters, digits and underscores.`);
  const conn = await mysql.createConnection(baseOptions(cfg));
  try {
    const [rows] = await conn.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [cfg.database]);
    if (rows.length) return false;
    await conn.query(`CREATE DATABASE \`${cfg.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`);
    return true;
  } finally {
    await conn.end();
  }
}

// ---------- value conversion between application values and SQL ----------
function toSql(c, value, table) {
  if (value === undefined || value === null) return null;
  switch (c.kind) {
    case 'bool':
      return value ? 1 : 0;
    case 'date': {
      const d = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(d.getTime())) throw new Error(`Invalid date for ${table}.${c.column}: ${JSON.stringify(value)}`);
      return d;
    }
    case 'json':
      return JSON.stringify(value);
    case 'number':
      return typeof value === 'number' ? value : Number(value);
    default:
      return typeof value === 'string' ? value : String(value);
  }
}

function fromSql(c, value) {
  if (value === null || value === undefined) return undefined;
  switch (c.kind) {
    case 'bool':
      return Boolean(Number(value));
    case 'date':
      return (value instanceof Date ? value : new Date(`${value}Z`)).toISOString();
    case 'json':
      return typeof value === 'string' ? JSON.parse(value) : value;
    case 'number':
      return Number(value);
    default:
      return Buffer.isBuffer(value) ? value.toString('utf8') : value;
  }
}

const parseJson = (v) => (v === null || v === undefined ? {} : typeof v === 'string' ? JSON.parse(v) : v);

function def(collection) {
  const d = TABLES[collection];
  if (!d) throw new Error(`Unknown collection "${collection}"`);
  return d;
}

// Row -> application document (NULL columns are omitted, like absent fields).
function rowToDoc(d, row) {
  const doc = { _id: row.id };
  for (const c of d.columns) {
    const v = fromSql(c, row[c.column]);
    if (v !== undefined) doc[c.field] = v;
  }
  return { ...doc, ...parseJson(row.extra), _id: row.id };
}

// Document -> { columns: {column: sqlValue}, extra: {...} }
function splitDoc(d, doc) {
  const columns = {};
  const extra = {};
  for (const [k, v] of Object.entries(doc)) {
    if (k === '_id') continue;
    const c = d.byField[k];
    if (c) columns[c.column] = toSql(c, v, d.table);
    else if (v !== undefined) extra[k] = v;
  }
  return { columns, extra };
}

// filter object -> SQL WHERE clause with bound parameters.
// Supported: { field: value | null }, { field: { $in, $ne, $gt, $gte, $lt, $lte, $like } },
// { $or: [filter, …] }, { $and: [filter, …] }. $like is a case-insensitive "contains" search
// (the % and _ wildcards in the user's text are escaped).
const escapeLike = (v) => String(v).replace(/[\\%_]/g, (c) => `\\${c}`);
const RANGE = { $gt: '>', $gte: '>=', $lt: '<', $lte: '<=' };

function fieldRef(d, field) {
  if (field === '_id') return { sql: '`id`', params: [], conv: (v) => (v === null || v === undefined ? null : String(v)) };
  const c = d.byField[field];
  if (c) {
    if (c.kind === 'json') throw new Error(`Filtering on JSON column ${d.table}.${c.column} is not supported`);
    return { sql: `\`${c.column}\``, params: [], conv: (v) => toSql(c, v, d.table) };
  }
  // A field stored in `extra` (not a declared column).
  return { sql: 'JSON_UNQUOTE(JSON_EXTRACT(`extra`, ?))', params: [`$."${String(field).replace(/"/g, '')}"`], conv: (v) => (v === null || v === undefined ? null : String(v)) };
}

function condition(d, filter = {}) {
  const parts = [];
  const params = [];
  const add = (sql, p = []) => { parts.push(sql); params.push(...p); };
  for (const [field, cond] of Object.entries(filter)) {
    if (field === '$or' || field === '$and') {
      const subs = (cond || []).map((f) => condition(d, f)).filter((x) => x.sql);
      if (!subs.length) { if (field === '$or') add('FALSE'); continue; }
      add(`(${subs.map((x) => x.sql).join(field === '$or' ? ' OR ' : ' AND ')})`, subs.flatMap((x) => x.params));
      continue;
    }
    const ref = fieldRef(d, field);
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
      const ops = Object.keys(cond);
      if (!ops.length || ops.some((o) => !['$in', '$ne', '$like', ...Object.keys(RANGE)].includes(o))) throw new Error(`Unsupported filter operator in ${JSON.stringify(cond)}`);
      for (const op of ops) {
        if (op === '$in') {
          const list = cond.$in.map(ref.conv);
          if (!list.length) { add('FALSE'); continue; }
          add(`${ref.sql} IN (${list.map(() => '?').join(', ')})`, [...ref.params, ...list]);
        } else if (op === '$ne') {
          const v = ref.conv(cond.$ne);
          if (v === null) add(`${ref.sql} IS NOT NULL`, ref.params);
          else add(`(${ref.sql} IS NULL OR ${ref.sql} <> ?)`, [...ref.params, ...ref.params, v]);
        } else if (op === '$like') {
          add(`LOWER(${ref.sql}) LIKE ?`, [...ref.params, `%${escapeLike(String(cond.$like).toLowerCase())}%`]);
        } else {
          const v = ref.conv(cond[op]);
          add(`${ref.sql} ${RANGE[op]} ?`, [...ref.params, v]);
        }
      }
    } else {
      const v = ref.conv(cond);
      if (v === null) add(`${ref.sql} IS NULL`, ref.params);
      else add(`${ref.sql} = ?`, [...ref.params, v]);
    }
  }
  return { sql: parts.join(' AND '), params };
}

function where(d, filter = {}) {
  const c = condition(d, filter);
  return { sql: c.sql ? ` WHERE ${c.sql}` : '', params: c.params };
}

function orderBy(d, sort) {
  if (!sort) return ' ORDER BY `seq`';
  const parts = Object.entries(sort).map(([field, dir]) => {
    const column = field === '_id' ? 'id' : d.byField[field]?.column;
    if (!column) throw new Error(`Cannot sort ${d.table} by "${field}"`);
    return `\`${column}\` ${dir < 0 ? 'DESC' : 'ASC'}`;
  });
  return ` ORDER BY ${parts.join(', ')}, \`seq\``;
}

function mapError(err) {
  if (err?.code === 'ER_DUP_ENTRY') return new DuplicateKeyError(`Duplicate value: ${err.sqlMessage || err.message}`, err);
  return err;
}

export async function createMysqlStore(cfg = mysqlConfigFromEnv()) {
  if (!cfg.database) throw new Error('MYSQL_DATABASE is not set');
  if (!isSafeDatabaseName(cfg.database)) throw new Error(`Invalid MYSQL_DATABASE name "${cfg.database}": use only letters, digits and underscores.`);
  const pool = mysql.createPool({
    ...baseOptions(cfg),
    database: cfg.database,
    waitForConnections: true,
    connectionLimit: cfg.connectionLimit,
    enableKeepAlive: true,
  });
  try {
    const [[v]] = await pool.query('SELECT VERSION() AS version');
    const major = Number(String(v.version).split('.')[0]);
    if (/mariadb/i.test(v.version) || major < 8) {
      console.warn(`[db] MySQL server version ${v.version}: MySQL 8.0 or newer is recommended (JSON columns and utf8mb4 are required).`);
    }
    // Create any missing tables (CREATE TABLE IF NOT EXISTS — existing tables and data are untouched).
    pool.schemaChanges = await syncSchema(pool, cfg.database, { dryRun: Boolean(cfg.dryRun) });
    pool.serverVersion = v.version;
  } catch (err) {
    await pool.end().catch(() => {});
    throw err;
  }

  // The transaction's connection is used only while that transaction is OPEN. Timers or
  // promises started inside a transaction inherit its async context; once the transaction has
  // ended (and its connection may serve another request) they must use the pool instead —
  // otherwise background work could run inside someone else's transaction.
  const activeTx = () => { const t = txContext.getStore(); return t && t.open ? t : null; };
  const runner = () => activeTx()?.conn || pool;
  const exec = async (sql, params = []) => {
    try {
      const [rows] = await runner().query(sql, params);
      return rows;
    } catch (err) {
      throw mapError(err);
    }
  };

  async function transaction(fn) {
    if (activeTx()) return fn(); // already inside an open transaction: join it
    const conn = await pool.getConnection();
    const tx = { conn, open: true };
    try {
      await conn.beginTransaction();
      const result = await txContext.run(tx, fn);
      tx.open = false;
      await conn.commit();
      return result;
    } catch (err) {
      tx.open = false;
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      tx.open = false;
      conn.release();
    }
  }

  async function insertOne(collection, doc) {
    const d = def(collection);
    if (doc._id === undefined || doc._id === null) throw new Error(`insert into ${d.table}: _id is required`);
    const { columns, extra } = splitDoc(d, doc);
    const names = ['id', ...Object.keys(columns), 'extra'];
    const values = [String(doc._id), ...Object.values(columns), Object.keys(extra).length ? JSON.stringify(extra) : null];
    await exec(`INSERT INTO \`${d.table}\` (${names.map((n) => `\`${n}\``).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, values);
    return doc;
  }

  const store = {
    mode: 'mysql',
    description: `MySQL ${cfg.host}:${cfg.port} (database "${cfg.database}")`,
    serverVersion: pool.serverVersion,
    schemaChanges: pool.schemaChanges, // { applied: [...], warnings: [...] } from the startup schema sync
    database: cfg.database,

    async find(collection, filter = {}, opts = {}) {
      const d = def(collection);
      const w = where(d, filter);
      const n = (x) => Math.max(0, Math.floor(Number(x) || 0));
      const limit = opts.limit ? ` LIMIT ${n(opts.limit)}${opts.offset ? ` OFFSET ${n(opts.offset)}` : ''}` : opts.offset ? ` LIMIT 18446744073709551615 OFFSET ${n(opts.offset)}` : '';
      const rows = await exec(`SELECT * FROM \`${d.table}\`${w.sql}${orderBy(d, opts.sort)}${limit}`, w.params);
      return rows.map((r) => rowToDoc(d, r));
    },
    async findOne(collection, filter = {}) {
      return (await store.find(collection, filter, { limit: 1 }))[0] || null;
    },
    async count(collection, filter = {}) {
      const d = def(collection);
      const w = where(d, filter);
      const [row] = await exec(`SELECT COUNT(*) AS n FROM \`${d.table}\`${w.sql}`, w.params);
      return Number(row.n);
    },
    // Grouped statistics computed by MySQL. spec: { groupBy: [field…], metrics: { name:
    // { op: 'count' } | { op: 'avg'|'sum'|'min'|'max', field } | { op: 'countIf', field, eq } } }
    async summarize(collection, filter = {}, { groupBy = [], metrics = {} } = {}) {
      const d = def(collection);
      const w = where(d, filter);
      const groupCols = groupBy.map((f) => { const r = fieldRef(d, f); if (r.params.length) throw new Error(`Cannot group by ${f}`); return [f, r.sql]; });
      const sel = [];
      const selParams = [];
      for (const [name, m] of Object.entries(metrics)) {
        if (!/^[A-Za-z_]\w*$/.test(name)) throw new Error('Invalid metric name');
        if (m.op === 'count') { sel.push(`COUNT(*) AS \`${name}\``); continue; }
        const r = fieldRef(d, m.field);
        if (m.op === 'countIf') { sel.push(`SUM(CASE WHEN ${r.sql} = ? THEN 1 ELSE 0 END) AS \`${name}\``); selParams.push(...r.params, r.conv(m.eq)); continue; }
        if (!['avg', 'sum', 'min', 'max'].includes(m.op)) throw new Error(`Unsupported metric ${m.op}`);
        sel.push(`${m.op.toUpperCase()}(${r.sql}) AS \`${name}\``);
        selParams.push(...r.params);
      }
      const cols = [...groupCols.map(([f, sql]) => `${sql} AS \`g_${f}\``), ...sel];
      const rows = await exec(`SELECT ${cols.join(', ')} FROM \`${d.table}\`${w.sql}${groupCols.length ? ` GROUP BY ${groupCols.map(([, sql]) => sql).join(', ')}` : ''}`, [...selParams, ...w.params]);
      return rows.map((r) => {
        const out = {};
        for (const [f] of groupCols) out[f] = r[`g_${f}`] === null ? null : fromSql(d.byField[f] || { kind: 'string' }, r[`g_${f}`]) ?? null;
        for (const name of Object.keys(metrics)) out[name] = r[name] === null ? null : Number(r[name]);
        return out;
      });
    },
    insert: (collection, doc) => insertOne(collection, doc),
    async insertMany(collection, docs) {
      if (!docs.length) return docs;
      await transaction(async () => {
        for (const doc of docs) await insertOne(collection, doc);
      });
      return docs;
    },
    // Sets the given fields (like MongoDB $set) and returns the updated document, or null.
    async update(collection, id, patch) {
      const d = def(collection);
      return transaction(async () => {
        const { columns, extra } = splitDoc(d, patch);
        const sets = Object.keys(columns).map((c) => `\`${c}\` = ?`);
        const params = Object.values(columns);
        const extraKeys = Object.keys(patch).filter((k) => k !== '_id' && !d.byField[k]);
        if (extraKeys.length) {
          const [cur] = await exec(`SELECT \`extra\` FROM \`${d.table}\` WHERE \`id\` = ? FOR UPDATE`, [String(id)]);
          if (!cur) return null;
          const merged = { ...parseJson(cur.extra) };
          for (const k of extraKeys) {
            if (extra[k] === undefined) delete merged[k];
            else merged[k] = extra[k];
          }
          sets.push('`extra` = ?');
          params.push(Object.keys(merged).length ? JSON.stringify(merged) : null);
        }
        if (sets.length) {
          const r = await exec(`UPDATE \`${d.table}\` SET ${sets.join(', ')} WHERE \`id\` = ?`, [...params, String(id)]);
          if (!r.affectedRows) return null;
        }
        return store.findOne(collection, { _id: id });
      });
    },
    async remove(collection, id) {
      const d = def(collection);
      const r = await exec(`DELETE FROM \`${d.table}\` WHERE \`id\` = ?`, [String(id)]);
      return r.affectedRows > 0;
    },
    async removeMany(collection, filter) {
      const d = def(collection);
      const w = where(d, filter);
      const r = await exec(`DELETE FROM \`${d.table}\`${w.sql}`, w.params);
      return r.affectedRows;
    },
    transaction,
    // Locks a row until the surrounding transaction ends (SELECT … FOR UPDATE).
    async lock(collection, id) {
      if (!activeTx()) throw new Error('lock() must be called inside db().transaction()');
      await exec(`SELECT \`id\` FROM \`${def(collection).table}\` WHERE \`id\` = ? FOR UPDATE`, [String(id)]);
    },
    // Deletes ALL rows from every table (used by `npm run seed -- --reset` and tests). The
    // tables themselves are kept.
    async dropAll() {
      const conn = await pool.getConnection();
      try {
        await conn.query('SET FOREIGN_KEY_CHECKS = 0');
        for (const name of [...TABLE_ORDER].reverse()) await conn.query(`DELETE FROM \`${TABLES[name].table}\``);
      } finally {
        await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
        conn.release();
      }
    },
    async ping() {
      await pool.query('SELECT 1');
    },
    close: () => pool.end(),
  };
  return store;
}

// Additive schema synchronisation (safe on a database that already holds data):
//   - creates tables that do not exist yet,
//   - adds missing columns (always NULL-able, so existing rows stay valid),
//   - adds missing indexes, unique keys and foreign keys.
// It NEVER drops, renames or changes the type of anything. A unique key or foreign key that
// cannot be added because existing rows violate it is reported as a warning instead of
// failing the startup, so no data has to be changed automatically.
// dryRun: only reports what would be done.
export async function syncSchema(pool, database, { dryRun = false } = {}) {
  const applied = [];
  const warnings = [];
  const [cols] = await pool.query('SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?', [database]);
  const [idx] = await pool.query('SELECT DISTINCT TABLE_NAME AS t, INDEX_NAME AS i FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ?', [database]);
  const [fks] = await pool.query("SELECT TABLE_NAME AS t, CONSTRAINT_NAME AS n FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = ? AND CONSTRAINT_TYPE = 'FOREIGN KEY'", [database]);
  const [types] = await pool.query("SELECT TABLE_NAME AS t, COLUMN_NAME AS c, COLUMN_TYPE AS type, IS_NULLABLE AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND DATA_TYPE = 'enum'", [database]);
  const tables = new Set(cols.map((r) => r.t));
  const haveCol = new Set(cols.map((r) => `${r.t}.${r.c}`));
  const haveIdx = new Set(idx.map((r) => `${r.t}.${r.i}`));
  const haveFk = new Set(fks.map((r) => `${r.t}.${r.n}`));
  const run = async (sql, what, { optional = false } = {}) => {
    if (dryRun) return applied.push(what);
    try {
      await pool.query(sql);
      applied.push(what);
    } catch (err) {
      if (!optional) throw new Error(`Database upgrade step failed (${what}): ${err.message}`);
      warnings.push(`${what} — not applied: ${err.message}`);
    }
  };

  // 1. Missing tables (dependency order).
  for (const name of TABLE_ORDER) {
    const d = TABLES[name];
    if (!tables.has(d.table)) await run(tableDdl(name), `create table ${d.table}`);
  }
  // 2–4. Existing tables: missing columns, then indexes, then foreign keys.
  for (const name of TABLE_ORDER) {
    const d = TABLES[name];
    if (!tables.has(d.table)) continue; // just created with everything
    for (const c of d.columns) {
      if (!haveCol.has(`${d.table}.${c.column}`)) await run(`ALTER TABLE \`${d.table}\` ADD COLUMN ${columnDdl(c, { forceNull: true })}`, `add column ${d.table}.${c.column}`);
    }
    // ENUM columns: ADD missing values (e.g. a new role). Existing values are kept, so every
    // stored row stays valid; a value is never removed or renamed.
    for (const c of d.columns) {
      const m = /^ENUM\((.*)\)$/i.exec(c.sqlType);
      const have = types.find((r) => r.t === d.table && r.c === c.column);
      if (!m || !have) continue;
      const vals = (x) => [...String(x).matchAll(/'((?:[^']|'')*)'/g)].map((v) => v[1]);
      const want = vals(m[1]);
      const cur = vals(have.type);
      if (want.every((v) => cur.includes(v))) continue;
      const merged = [...cur, ...want.filter((v) => !cur.includes(v))].map((v) => `'${v}'`).join(',');
      await run(`ALTER TABLE \`${d.table}\` MODIFY COLUMN \`${c.column}\` ENUM(${merged})${have.n === 'NO' ? ' NOT NULL' : ''}`, `add values to ${d.table}.${c.column}`);
    }
    for (const f of d.unique || []) {
      const n = uniqueName(d, f);
      if (!haveIdx.has(`${d.table}.${n}`)) await run(`ALTER TABLE \`${d.table}\` ADD UNIQUE KEY \`${n}\` (${indexCols(d, f)})`, `add unique key ${d.table}.${n}`, { optional: true });
    }
    for (const f of d.indexes || []) {
      const n = indexName(d, f);
      if (!haveIdx.has(`${d.table}.${n}`)) await run(`ALTER TABLE \`${d.table}\` ADD KEY \`${n}\` (${indexCols(d, f)})`, `add index ${d.table}.${n}`);
    }
  }
  for (const name of TABLE_ORDER) {
    const d = TABLES[name];
    if (!tables.has(d.table)) continue;
    for (const fk of d.foreignKeys || []) {
      if (!haveFk.has(`${d.table}.${fkName(d, fk)}`)) await run(`ALTER TABLE \`${d.table}\` ADD ${fkDdl(d, fk)}`, `add foreign key ${d.table}.${fkName(d, fk)}`, { optional: true });
    }
  }
  if (applied.length) console.log(`[db] Schema ${dryRun ? 'changes needed' : 'upgraded'} (${applied.length} step${applied.length === 1 ? '' : 's'}): ${applied.join('; ')}`);
  for (const w of warnings) console.warn(`[db] WARNING: ${w}`);
  return { applied, warnings };
}

// Human-readable hints for common MySQL connection failures.
export function diagnoseMysqlError(err) {
  const code = err?.code || '';
  const m = `${err?.message || ''}`;
  if (code === 'ER_ACCESS_DENIED_ERROR' || /Access denied for user/i.test(m)) return 'access denied: check MYSQL_USER and MYSQL_PASSWORD in server/.env (the password you chose when installing MySQL)';
  if (code === 'ER_BAD_DB_ERROR' || /Unknown database/i.test(m)) return 'the database does not exist yet: run "npm run db:init" (or create it in MySQL Workbench: CREATE DATABASE proctorexam;)';
  if (code === 'ER_DBACCESS_DENIED_ERROR') return 'this MySQL user has no permission on the database: GRANT ALL PRIVILEGES ON <database>.* TO the user, or use the root account';
  if (code === 'ECONNREFUSED') return 'nothing is listening at that address: is the MySQL server running? (Windows: open "Services" and start "MySQL80"); also check MYSQL_HOST and MYSQL_PORT (default 3306)';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'the host name could not be resolved: check MYSQL_HOST (use 127.0.0.1 or localhost for a local server)';
  if (code === 'ETIMEDOUT' || /timeout/i.test(m)) return 'connection timed out: check MYSQL_HOST/MYSQL_PORT and any firewall';
  if (code === 'ER_NOT_SUPPORTED_AUTH_MODE' || code === 'HANDSHAKE_NO_SSL_SUPPORT') return 'authentication method not supported: use MySQL 8.0+ with the default authentication, or set MYSQL_SSL appropriately';
  if (code === 'ER_HOST_NOT_PRIVILEGED') return 'this computer is not allowed to connect as that MySQL user: create the user for host "localhost" or "%"';
  return null;
}
