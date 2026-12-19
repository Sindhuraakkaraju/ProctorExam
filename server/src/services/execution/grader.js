// Deterministic grading of coding answers from execution results.
//
// SCORING RULE (documented in README):
//   Every visible example and every hidden test is one test case, weighted equally.
//   score = marks × (passed test cases ÷ total test cases), rounded to 2 decimals.
//   A test passes only when the program finishes with status "ok" and its output equals
//   the expected output after normalising line endings and trimming trailing whitespace on
//   each line and trailing blank lines. Compilation errors, runtime errors and timeouts
//   fail the test. The exam score uses the student's BEST submission per question.
import { round2 } from '../../util.js';

export const normalizeOutput = (s) =>
  String(s ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');

const MAX_SHOWN = 4000;
const clip = (s) => (s && s.length > MAX_SHOWN ? `${s.slice(0, MAX_SHOWN)}\n… (output truncated)` : s || '');

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

// Runs code against test cases. Compilation is detected on the first test; if it fails,
// remaining tests are not sent (they would fail identically).
export async function runTests(executor, { language, code, question, tests }) {
  const limits = { timeLimitSec: question.timeLimitSec || 2, memoryLimitMb: question.memoryLimitMb || 128 };
  const runOne = async (t) => {
    const r = await executor.execute({ language, source: code, stdin: t.input, ...limits });
    const passed = r.status === 'ok' && (t.expected === undefined || normalizeOutput(r.stdout) === normalizeOutput(t.expected));
    return { ...t, ...r, passed, stdout: clip(r.stdout), stderr: clip(r.stderr), compileOutput: clip(r.compileOutput) };
  };
  if (!tests.length) return [];
  const first = await runOne(tests[0]);
  if (first.status === 'compile_error' || first.status === 'service_error') {
    return [first, ...tests.slice(1).map((t) => ({ ...t, status: first.status, passed: false, skipped: true, message: first.message, compileOutput: first.compileOutput }))];
  }
  const rest = await mapLimit(tests.slice(1), Number(process.env.CODE_EXECUTION_CONCURRENCY) || 3, runOne);
  return [first, ...rest];
}

export function overallStatus(results) {
  if (!results.length) return 'no_tests';
  if (results.some((r) => r.status === 'service_error')) return 'service_error';
  if (results[0].status === 'compile_error') return 'compile_error';
  if (results.every((r) => r.passed)) return 'accepted';
  if (results.some((r) => r.status === 'timeout')) return 'time_limit_exceeded';
  if (results.some((r) => r.status === 'runtime_error')) return 'runtime_error';
  if (results.some((r) => r.status === 'internal_error')) return 'internal_error';
  return results.some((r) => r.passed) ? 'partially_accepted' : 'wrong_answer';
}

export function scoreFor(results, marks) {
  const passed = results.filter((r) => r.passed).length;
  return { passed, total: results.length, score: results.length ? round2((marks * passed) / results.length) : 0 };
}

// What a STUDENT may see. Visible examples include input/expected/actual output; hidden
// tests only reveal pass/fail and the status category — never their input or expected output.
export function studentView(results) {
  return results.map((r) =>
    r.hidden
      ? { name: r.name, hidden: true, passed: r.passed, status: r.status, timeSec: r.timeSec ?? null }
      : {
          name: r.name, hidden: false, passed: r.passed, status: r.status, input: r.input, expected: r.expected,
          stdout: r.stdout, stderr: r.stderr, compileOutput: r.compileOutput, message: r.message, timeSec: r.timeSec ?? null, memoryKb: r.memoryKb ?? null,
        }
  );
}

export const visibleTests = (q) => (q.examples || []).map((e, i) => ({ name: `Example ${i + 1}`, hidden: false, input: e.input, expected: e.output }));
export const allTests = (q) => [
  ...visibleTests(q),
  ...(q.hiddenTests || []).map((t, i) => ({ name: `Hidden test ${i + 1}`, hidden: true, input: t.input, expected: t.output })),
];
