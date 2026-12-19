// Pluggable code-execution adapter. Select a provider with CODE_EXECUTION_PROVIDER.
// To add another provider, implement { provider, endpoint, languages, execute() } and
// register it below. execute() must return { status, stdout, stderr, compileOutput, ... }
// where status is one of: ok | compile_error | runtime_error | timeout | internal_error | service_error.
import { HttpError } from '../../util.js';
import { createJudge0Executor } from './judge0.js';

const PROVIDERS = { judge0: createJudge0Executor };

let cached;
let cachedKey;

export function getExecutor() {
  const provider = (process.env.CODE_EXECUTION_PROVIDER || '').toLowerCase();
  const key = `${provider}|${process.env.JUDGE0_URL}|${process.env.JUDGE0_LANGUAGE_IDS}`;
  if (key !== cachedKey) {
    cachedKey = key;
    cached = PROVIDERS[provider] ? PROVIDERS[provider](process.env) : null;
  }
  return cached;
}

export function executionStatus() {
  const ex = getExecutor();
  return ex
    ? { enabled: true, provider: ex.provider, endpoint: ex.endpoint.replace(/\/\/[^@/]+@/, '//***@'), languages: ex.languages }
    : { enabled: false, provider: null, setup: 'Set CODE_EXECUTION_PROVIDER=judge0 and JUDGE0_URL in server/.env (see README, "Code execution").' };
}

export function requireExecutor() {
  const ex = getExecutor();
  if (!ex) throw new HttpError(503, 'Code execution is not configured on the server, so code cannot be run or graded. Ask the administrator to configure Judge0 (CODE_EXECUTION_PROVIDER=judge0, JUDGE0_URL).', { code: 'EXECUTION_NOT_CONFIGURED' });
  return ex;
}
