// Test helpers: start a throw-away LearnHub server and talk to its API like a browser would.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ADMIN = { email: 'admin@test.local', password: 'AdminPass123!' };
export const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'learnhub-test-'));
export const sleep = ms => new Promise(r => setTimeout(r, ms));

let nextPort = 4600 + Math.floor(Math.random() * 300);
export const freePort = () => nextPort++;

// Starts server.js with its database (and uploads/backups folders) inside `dir`.
export async function startServer(dir, extraEnv = {}) {
  const port = extraEnv.PORT ? Number(extraEnv.PORT) : freePort();
  const env = { ...process.env, PORT: String(port), DB_FILE: path.join(dir, 'lms.db'), ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password, BACKUP_HOURS: '0', ...extraEnv };
  const child = spawn(process.execPath, ['--no-warnings', 'server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The server did not start:\n' + log)), 15000);
    child.stdout.on('data', () => { if (/running at/.test(log)) { clearTimeout(timer); resolve(); } });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`The server stopped (code ${code}):\n${log}`)); });
  });
  return {
    port, base: `http://127.0.0.1:${port}`, log: () => log,
    stop: () => new Promise(r => { if (child.exitCode !== null || child.signalCode !== null) return r(); child.once('exit', () => r()); child.kill(); })
  };
}

// A signed-in (or anonymous) API client that keeps its own session cookie.
export function client(base) {
  let cookie = '';
  async function call(method, url, body, headers = {}) {
    const opts = { method, headers: { ...headers } };
    if (cookie) opts.headers.cookie = cookie;
    if (body instanceof Uint8Array) opts.body = body;
    else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
    const r = await fetch(base + url, opts);
    const set = r.headers.get('set-cookie');
    if (set) { const m = /sid=([^;]*)/.exec(set); if (m) cookie = m[1] ? 'sid=' + m[1] : ''; }
    const data = (r.headers.get('content-type') || '').includes('application/json') ? await r.json() : Buffer.from(await r.arrayBuffer());
    return { status: r.status, data, headers: r.headers };
  }
  return {
    call,
    get: url => call('GET', url),
    post: (url, body) => call('POST', url, body === undefined ? {} : body),
    put: (url, body) => call('PUT', url, body),
    del: url => call('DELETE', url),
    async login(email, password) {
      const r = await call('POST', '/api/login', { email, password });
      if (r.status !== 200) throw new Error(`Sign-in failed for ${email}: ${JSON.stringify(r.data)}`);
      return this;
    },
    upload(courseId, purpose, name, content, type = 'application/octet-stream') {
      const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
      return call('POST', `/api/upload?course=${courseId}&for=${purpose}`, bytes, { 'content-type': type, 'x-file-name': encodeURIComponent(name) });
    }
  };
}

export const COURSE = title => ({
  title, category: 'Programming', level: 'Beginner', description: 'A short course used by the tests.',
  lessons: [{ title: 'Lesson one', text: 'Some lesson text.' }], quizMinutes: 10, maxAttempts: 3,
  questions: [{ q: 'Pick the first answer', options: ['A', 'B', 'C', 'D'], answer: 0 }]
});
