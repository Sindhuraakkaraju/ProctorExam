// Judge0 adapter (https://judge0.com). Works with a self-hosted Judge0 CE instance or the
// RapidAPI-hosted service. Judge0 runs each program inside its own isolated sandbox
// with CPU-time, wall-time and memory limits. Student code is NEVER executed by this
// Express server.
//
// Environment:
//   JUDGE0_URL            e.g. http://localhost:2358 (self-hosted) or https://judge0-ce.p.rapidapi.com
//   JUDGE0_AUTH_TOKEN     optional, sent as X-Auth-Token (self-hosted with AUTHN enabled)
//   JUDGE0_RAPIDAPI_KEY   optional, sent as X-RapidAPI-Key (RapidAPI)
//   JUDGE0_RAPIDAPI_HOST  optional, sent as X-RapidAPI-Host (default: host of JUDGE0_URL)
//   JUDGE0_LANGUAGE_IDS   optional JSON override, e.g. {"python":71,"java":62,"javascript":63}
//   JUDGE0_TIMEOUT_MS     HTTP timeout per execution request (default 20000)

// Default language IDs for Judge0 CE (Python 3.8.1, Java OpenJDK 13.0.1, JavaScript Node.js 12.14.0).
// Check GET {JUDGE0_URL}/languages on your instance and override if they differ.
const DEFAULT_LANGUAGE_IDS = { python: 71, java: 62, javascript: 63 };

const b64 = (s) => Buffer.from(String(s ?? ''), 'utf8').toString('base64');
const unb64 = (s) => (s ? Buffer.from(s, 'base64').toString('utf8') : '');

// Judge0 status ids -> normalised statuses used by the grader.
function mapStatus(id) {
  if (id === 3 || id === 4) return 'ok'; // 3 Accepted, 4 Wrong Answer (we compare output ourselves)
  if (id === 5) return 'timeout';
  if (id === 6) return 'compile_error';
  if (id >= 7 && id <= 12) return 'runtime_error';
  return 'internal_error'; // 1/2 still queued, 13 internal error, 14 exec format error
}

export function createJudge0Executor(env = process.env) {
  const base = String(env.JUDGE0_URL || '').replace(/\/+$/, '');
  if (!base) return null;
  let languageIds = DEFAULT_LANGUAGE_IDS;
  if (env.JUDGE0_LANGUAGE_IDS) {
    try {
      languageIds = { ...DEFAULT_LANGUAGE_IDS, ...JSON.parse(env.JUDGE0_LANGUAGE_IDS) };
    } catch {
      console.error('[exec] JUDGE0_LANGUAGE_IDS is not valid JSON; using defaults.');
    }
  }
  const headers = { 'Content-Type': 'application/json' };
  if (env.JUDGE0_AUTH_TOKEN) headers['X-Auth-Token'] = env.JUDGE0_AUTH_TOKEN;
  if (env.JUDGE0_RAPIDAPI_KEY) {
    headers['X-RapidAPI-Key'] = env.JUDGE0_RAPIDAPI_KEY;
    headers['X-RapidAPI-Host'] = env.JUDGE0_RAPIDAPI_HOST || new URL(base).host;
  }
  const timeoutMs = Number(env.JUDGE0_TIMEOUT_MS) || 20000;

  return {
    provider: 'judge0',
    endpoint: base,
    languages: Object.keys(languageIds),
    async execute({ language, source, stdin, timeLimitSec = 2, memoryLimitMb = 128 }) {
      const languageId = languageIds[language];
      if (!languageId) return { status: 'internal_error', message: `Language "${language}" is not configured for Judge0` };
      let res;
      try {
        res = await fetch(`${base}/submissions?base64_encoded=true&wait=true&fields=status,stdout,stderr,compile_output,message,time,memory`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            language_id: languageId,
            source_code: b64(source),
            stdin: b64(stdin),
            cpu_time_limit: timeLimitSec,
            wall_time_limit: Math.max(timeLimitSec * 3, timeLimitSec + 3),
            memory_limit: memoryLimitMb * 1024, // KB
            // Java needs more memory headroom for the JVM; Judge0 enforces this limit.
            redirect_stderr_to_stdout: false,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        return { status: 'service_error', message: `Could not reach the code-execution service: ${err.name === 'TimeoutError' ? 'request timed out' : err.message}` };
      }
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) {
        const detail = body?.error || body?.message || res.statusText;
        return { status: 'service_error', message: `Code-execution service returned HTTP ${res.status}${detail ? `: ${detail}` : ''}` };
      }
      return {
        status: mapStatus(body.status?.id),
        statusDescription: body.status?.description || '',
        stdout: unb64(body.stdout),
        stderr: unb64(body.stderr),
        compileOutput: unb64(body.compile_output),
        message: unb64(body.message),
        timeSec: body.time === null || body.time === undefined ? null : Number(body.time),
        memoryKb: body.memory ?? null,
      };
    },
  };
}
