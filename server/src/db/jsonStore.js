// Local JSON-file store used ONLY in "local demo mode" (when MySQL is not configured).
// Same async interface as the MySQL store so routes don't care. Demo mode transactions are
// serialised (one at a time, so locked read-modify-write sequences cannot interleave) but
// are NOT rolled back on error.
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';

// Same filter language as the MySQL store (see mysqlStore.js condition()).
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function matches(doc, filter) {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$or') return (cond || []).some((f) => matches(doc, f));
    if (key === '$and') return (cond || []).every((f) => matches(doc, f));
    const value = doc[key] === undefined ? null : doc[key];
    if (cond && typeof cond === 'object' && !Array.isArray(cond) && !(cond instanceof Date)) {
      return Object.entries(cond).every(([op, arg]) => {
        if (op === '$in') return arg.includes(value);
        if (op === '$ne') return value !== (arg === undefined ? null : arg);
        if (op === '$like') return value !== null && String(value).toLowerCase().includes(String(arg).toLowerCase());
        if (value === null) return false;
        if (op === '$gt') return cmp(value, arg) > 0;
        if (op === '$gte') return cmp(value, arg) >= 0;
        if (op === '$lt') return cmp(value, arg) < 0;
        if (op === '$lte') return cmp(value, arg) <= 0;
        throw new Error(`Unsupported filter operator ${op}`);
      });
    }
    return value === (cond === undefined ? null : cond);
  });
}

function sortDocs(docs, sort) {
  if (!sort) return docs;
  const [[field, dir]] = Object.entries(sort);
  return docs.sort((a, b) => {
    const av = a[field], bv = b[field];
    if (av === bv) return 0;
    if (av === undefined || av === null) return 1;
    if (bv === undefined || bv === null) return -1;
    return (av < bv ? -1 : 1) * dir;
  });
}

export function createJsonStore(file) {
  const txScope = new AsyncLocalStorage();
  let queue = Promise.resolve();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let data = {};
  if (fs.existsSync(file)) {
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      const backup = `${file}.corrupt-${Date.now()}`;
      fs.copyFileSync(file, backup);
      console.error(`[db] Could not parse ${file}; backed up to ${backup} and starting empty.`);
      data = {};
    }
  }

  // Atomic write: write temp file then rename.
  const persist = () => {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  };
  // Group commit: every change waits until a file write that includes it has finished (as
  // before), but changes made in the same moment share ONE write instead of rewriting the whole
  // file once each. With 100 students saving answers at once this keeps demo mode responsive
  // even when the file is large (e.g. with profile photos).
  let dirty = false;
  let flushing = null;
  const commit = () => {
    dirty = true;
    if (!flushing) {
      flushing = new Promise((resolve, reject) => setImmediate(() => {
        flushing = null;
        if (!dirty) return resolve();
        dirty = false;
        try { persist(); resolve(); } catch (err) { reject(err); }
      }));
    }
    return flushing;
  };
  // Inside a transaction a change is only marked; the transaction's caller waits for the shared
  // write AFTER the transaction has released its turn, so queued transactions are written
  // together (each still returns only once its changes are on disk).
  const save = () => {
    if (txScope.getStore()?.open) { dirty = true; return undefined; }
    return commit();
  };
  const col = (name) => (data[name] ||= []);
  const clone = (v) => (v === null || v === undefined ? v : structuredClone(v));

  return {
    mode: 'json',
    description: `Local demo file (${path.relative(process.cwd(), file) || file})`,
    async find(name, filter = {}, opts = {}) {
      let docs = col(name).filter((d) => matches(d, filter));
      docs = sortDocs([...docs], opts.sort);
      if (opts.offset) docs = docs.slice(opts.offset);
      if (opts.limit) docs = docs.slice(0, opts.limit);
      return clone(docs);
    },
    async findOne(name, filter = {}) {
      return clone(col(name).find((d) => matches(d, filter)) || null);
    },
    async count(name, filter = {}) {
      return col(name).filter((d) => matches(d, filter)).length;
    },
    async insert(name, doc) {
      col(name).push(clone(doc));
      await save();
      return clone(doc);
    },
    async insertMany(name, docs) {
      col(name).push(...clone(docs));
      await save();
      return clone(docs);
    },
    async update(name, id, patch) {
      const doc = col(name).find((d) => d._id === id);
      if (!doc) return null;
      Object.assign(doc, clone(patch));
      await save();
      return clone(doc);
    },
    async remove(name, id) {
      const list = col(name);
      const idx = list.findIndex((d) => d._id === id);
      if (idx === -1) return false;
      list.splice(idx, 1);
      await save();
      return true;
    },
    async removeMany(name, filter) {
      const before = col(name).length;
      data[name] = col(name).filter((d) => !matches(d, filter));
      await save();
      return before - data[name].length;
    },
    async dropAll() {
      data = {};
      await save();
    },
    async summarize(name, filter = {}, { groupBy = [], metrics = {} } = {}) {
      const groups = new Map();
      for (const d of col(name).filter((x) => matches(x, filter))) {
        const key = JSON.stringify(groupBy.map((f) => d[f] ?? null));
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(d);
      }
      if (!groupBy.length && !groups.size) groups.set('[]', []);
      return [...groups.entries()].map(([key, docs]) => {
        const out = Object.fromEntries(groupBy.map((f, i) => [f, JSON.parse(key)[i]]));
        for (const [m, spec] of Object.entries(metrics)) {
          const vals = docs.map((x) => x[spec.field]).filter((v) => v !== null && v !== undefined).map(Number);
          out[m] = spec.op === 'count' ? docs.length
            : spec.op === 'countIf' ? docs.filter((x) => x[spec.field] === spec.eq).length
              : !vals.length ? null
                : spec.op === 'sum' ? vals.reduce((a, b) => a + b, 0)
                  : spec.op === 'avg' ? vals.reduce((a, b) => a + b, 0) / vals.length
                    : spec.op === 'min' ? Math.min(...vals) : Math.max(...vals);
        }
        return out;
      });
    },
    // One transaction at a time; nested calls join the running one (like the MySQL store).
    // Only an OPEN transaction is joined: timers started inside a transaction keep its async
    // context after it ended, and must then queue like any other caller.
    transaction(fn) {
      if (txScope.getStore()?.open) return fn();
      const run = queue.then(async () => {
        const tx = { open: true };
        try { return await txScope.run(tx, fn); } finally { tx.open = false; }
      });
      queue = run.catch(() => {});
      return run.then(async (v) => { await commit(); return v; }, async (err) => { await commit(); throw err; });
    },
    async lock() {},
    async ping() {},
    async close() {},
  };
}
