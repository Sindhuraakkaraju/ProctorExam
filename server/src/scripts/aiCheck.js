// Real Gemini connectivity test using exactly the server's configuration (server/.env).
//   npm run ai                      → sends a short test prompt
//   npm run ai -- "Explain a stack"  → sends your own question and prints the real answer
// It never prints the API key. Exit codes: 0 = Gemini answered, 1 = request failed,
// 2 = GEMINI_API_KEY not configured.
import { loadedEnvFiles, SERVER_ENV_FILE } from '../config.js';
import { BASE, DEFAULT_MODEL, checkConnection, geminiStatus, listModels } from '../services/gemini.js';

const STUDIO = 'https://aistudio.google.com/app/apikey';
const prompt = process.argv.slice(2).join(' ').trim();

console.log('ProctorExam — Gemini AI diagnostic\n');
console.log(`Settings file : ${loadedEnvFiles.length ? loadedEnvFiles.join(', ') : `none found (expected ${SERVER_ENV_FILE})`}`);
const s = geminiStatus();
if (!s.enabled) {
  console.log('API key       : NOT configured\n');
  console.log('The AI chatbot is disabled until you add a key (the rest of ProctorExam works without it).');
  console.log('How to get one (free):');
  console.log(`  1. Open ${STUDIO} and sign in with a Google account.`);
  console.log('  2. Click "Create API key" and copy it. Treat it like a password — never share it or commit it.');
  console.log(`  3. Open ${SERVER_ENV_FILE} and add a line:  GEMINI_API_KEY=your-key-here`);
  console.log('     (or run "npm run setup" and paste it when asked — the input is hidden).');
  console.log('  4. Run "npm run ai" again, then restart the server.');
  process.exit(2);
}
console.log('API key       : configured (hidden)');
console.log(`Model         : ${s.model}${process.env.GEMINI_MODEL ? ' (GEMINI_MODEL)' : ' (default)'}`);
if (process.env.GEMINI_API_BASE) console.log(`API endpoint  : ${BASE()} (GEMINI_API_BASE override)`);
console.log(`\nSending a real request to Gemini${prompt ? ' with your question' : ''}…`);

try {
  const r = await checkConnection(prompt || undefined);
  console.log(`\nSUCCESS — Gemini answered in ${(r.latencyMs / 1000).toFixed(1)} s using model "${r.model}":\n`);
  console.log(r.reply.split('\n').map((l) => `  ${l}`).join('\n'));
  if (r.usage?.totalTokenCount) console.log(`\n(tokens used: ${r.usage.totalTokenCount})`);
  console.log('\nThe in-app chatbot will use this same key and model. Restart the server if it was already running.');
  process.exit(0);
} catch (err) {
  const code = err.details?.code || 'AI_ERROR';
  console.error(`\nFAILED [${code}]: ${err.message}`);
  const hints = {
    AI_BAD_KEY: `Check GEMINI_API_KEY in server/.env (no quotes or spaces needed). Create a new key at ${STUDIO} if unsure.`,
    AI_KEY_BLOCKED: `Create a new key at ${STUDIO}; never paste keys into chats, screenshots or Git.`,
    AI_NETWORK: 'Check your internet connection, VPN/proxy and firewall. Corporate or college networks sometimes block Google APIs.',
    AI_TIMEOUT: 'Try again; if it keeps happening, check your connection or set GEMINI_TIMEOUT_MS=60000 in server/.env.',
    AI_RATE_LIMITED: 'Wait a minute and run "npm run ai" again.',
    AI_QUOTA_EXCEEDED: 'The free daily quota is used up; try tomorrow, or enable billing in Google AI Studio.',
  };
  if (hints[code]) console.error(`Hint: ${hints[code]}`);
  if (code === 'AI_MODEL_UNAVAILABLE' || code === 'AI_PERMISSION_DENIED') {
    try {
      const models = (await listModels()).filter((m) => /^gemini-/.test(m));
      console.error(`Models available to this key: ${models.slice(0, 12).join(', ') || '(none)'}`);
      console.error(`Set one with GEMINI_MODEL=<name> in server/.env (default is ${DEFAULT_MODEL}).`);
    } catch { /* listing also failed; the message above explains why */ }
  }
  process.exit(1);
}
