import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ADMIN, COURSE, client, startServer, tempDir } from './helpers.mjs';

const withServer = async (fn, env = {}) => {
  const dir = tempDir(); let srv;
  try { srv = await startServer(dir, env); await fn({ dir, srv }); }
  finally { if (srv) await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
};

test('sessions are hashed at rest and legacy raw-token sessions migrate on use', async () => withServer(async ({ dir, srv }) => {
  const admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
  const db = new DatabaseSync(dir + '/lms.db');
  try {
    const row = db.prepare('SELECT token FROM sessions WHERE user_id=(SELECT id FROM users WHERE email=?)').get(ADMIN.email);
    assert.match(row.token, /^[a-f0-9]{64}$/);
    const legacy = 'a'.repeat(64);
    const uid = db.prepare('SELECT id FROM users WHERE email=?').get(ADMIN.email).id;
    db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(legacy, uid, Date.now() + 60000);
    const compat = client(srv.base);
    const result = await compat.call('GET', '/api/state', undefined, { cookie: 'sid=' + legacy });
    assert.equal(result.status, 200);
    const migrated = db.prepare('SELECT token FROM sessions WHERE token=?').get((await import('node:crypto')).createHash('sha256').update(legacy).digest('hex'));
    assert.ok(migrated);
  } finally { db.close(); }
}));

test('changing an account email requires the current password', async () => withServer(async ({ srv }) => {
  const admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
  const denied = await admin.put('/api/profile', { name: 'Administrator', email: 'new-admin@test.local' });
  assert.equal(denied.status, 400);
  assert.match(denied.data.error, /current password/i);
  const allowed = await admin.put('/api/profile', { name: 'Administrator', email: 'new-admin@test.local', current: ADMIN.password });
  assert.equal(allowed.status, 200);
}));

test('production responses set Secure cookies, CSP and HSTS', async () => withServer(async ({ srv }) => {
  const res = await fetch(srv.base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(ADMIN) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie') || '', /; Secure/);
  assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/);
  assert.match(res.headers.get('strict-transport-security') || '', /max-age=31536000/);
}, { NODE_ENV: 'production' }));

test('course deletion also removes its live classes, chat, discussions and replies', async () => withServer(async ({ dir, srv }) => {
  const admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
  const course = await admin.post('/api/courses', COURSE('Community cleanup test'));
  const cid = course.data.id;
  const student = client(srv.base);
  await student.post('/api/register', { name: 'Audit Student', email: 'community-delete@test.local', password: 'AuditPass123!', confirm: 'AuditPass123!' });
  await student.post('/api/enrol', { courseId: cid });
  await student.post(`/api/chat/${cid}`, { body: 'cleanup chat' });
  await student.post('/api/discussions', { courseId: cid, title: 'Cleanup topic', body: 'discussion body' });
  await admin.post('/api/classes', { courseId: cid, title: 'Cleanup class', startsAt: Date.now() + 86400000, duration: 30, meetingUrl: 'https://meet.example.test/class' });
  const db = new DatabaseSync(dir + '/lms.db');
  try {
    const did = db.prepare('SELECT id FROM discussions WHERE course_id=?').get(cid).id;
    await student.post(`/api/discussions/${did}/replies`, { body: 'cleanup reply' });
    const deleted = await admin.del(`/api/courses/${cid}`);
    assert.equal(deleted.status, 200);
    for (const table of ['live_classes', 'course_messages', 'discussions']) {
      assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE course_id=?`).get(cid).n, 0, table + ' rows remain');
    }
    assert.equal(db.prepare('SELECT COUNT(*) n FROM discussion_replies WHERE discussion_id=?').get(did).n, 0);
  } finally { db.close(); }
}));

test('Docker build excludes local environment secrets but keeps the example template', () => {
  const dockerignore = fs.readFileSync(new URL('../.dockerignore', import.meta.url), 'utf8');
  assert.match(dockerignore, /^\.env\s*$/m);
  assert.match(dockerignore, /^\.env\.\*\s*$/m);
  assert.match(dockerignore, /^!\.env\.example\s*$/m);
});

test('frontend runtime assets are local rather than CDN-hosted', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /vendor\/angular-1\.8\.3\.min\.js/);
  assert.match(html, /vendor\/bootstrap-5\.3\.3\.min\.css/);
  assert.doesNotMatch(html, /https:\/\/(?:cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net|fonts\.googleapis\.com)/);
});
