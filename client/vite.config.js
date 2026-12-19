import fs from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The API runs on the port in server/.env (PORT, default 5000). The dev server forwards
// /api to it, so the browser only ever talks to http://localhost:5173.
function apiPort() {
  if (/^\d+$/.test(process.env.API_PORT || '')) return Number(process.env.API_PORT);
  try {
    const env = fs.readFileSync(new URL('../server/.env', import.meta.url), 'utf8');
    const m = env.match(/^\s*PORT\s*=\s*["']?(\d+)/m);
    if (m && Number(m[1]) > 0) return Number(m[1]);
  } catch { /* no server/.env yet */ }
  return 5000;
}
const API = `http://localhost:${apiPort()}`;
// Cross-origin isolation lets the phone detector use several CPU threads (WebAssembly
// threads need SharedArrayBuffer). Safe here: the site loads nothing from other origins.
const ISOLATION = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

// ONNX Runtime Web (phone detection) loads /ort/ort-wasm-simd-threaded.mjs with a dynamic
// import(). Vite's dev server refuses to let code import files from public/ (it answers
// "?import" requests for them with HTTP 500), which made the phone model fail to load in
// development with "Failed to fetch dynamically imported module". This serves the copied
// runtime files directly, before Vite's own handling. Production builds are unaffected
// (Express serves them as plain static files).
function serveOrtRuntime() {
  const dir = new URL('./public/ort/', import.meta.url);
  const types = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm' };
  return {
    name: 'proctorexam-serve-ort',
    configureServer(server) {
      server.middlewares.use('/ort', (req, res, next) => {
        const name = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, '');
        if (!/^[\w.-]+$/.test(name)) return next();
        const ext = name.slice(name.lastIndexOf('.'));
        if (!types[ext]) return next();
        let body;
        try { body = fs.readFileSync(new URL(name, dir)); } catch { res.statusCode = 404; return res.end('Not found'); }
        res.setHeader('Content-Type', types[ext]);
        res.setHeader('Cache-Control', 'no-cache');
        for (const [k, v] of Object.entries(ISOLATION)) res.setHeader(k, v);
        if (req.method === 'HEAD') return res.end();
        res.end(body);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), serveOrtRuntime()],
  server: {
    port: 5173,
    strictPort: true,
    headers: ISOLATION,
    // ../shared holds the validation rules used by both the website and the server.
    fs: { allow: ['.', '../shared'] },
    proxy: {
      '/api': {
        target: API,
        // When the API server is not running, answer with a clear JSON error instead of a
        // bare proxy failure (the sign-in page shows "server not reachable").
        configure: (proxy) => {
          proxy.on('error', (err, _req, res) => {
            if (!res || res.headersSent || typeof res.writeHead !== 'function') return;
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: `The ProctorExam API server is not running at ${API} (${err.code || err.message}). Start it with "npm run dev" from the project folder.`, details: { code: 'API_UNREACHABLE' } }));
          });
        },
      },
    },
  },
  preview: { headers: ISOLATION },
  build: {
    // The vision runtime (TensorFlow.js via @vladmandic/human, ~1.5 MB) and the code editor are
    // lazy-loaded chunks fetched only on the exam page, so the main bundle stays small.
    chunkSizeWarningLimit: 1700,
  },
});
