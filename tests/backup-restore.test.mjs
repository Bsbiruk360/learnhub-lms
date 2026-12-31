// Backup and recovery test: back up, change the data, restore, and check that everything came back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tempDir, startServer, client, sleep, ADMIN, COURSE, ROOT, freePort } from './helpers.mjs';

const restore = (dir, port, ...args) => spawnSync(process.execPath, ['--no-warnings', 'restore.js', ...args],
  { cwd: ROOT, encoding: 'utf8', env: { ...process.env, DB_FILE: path.join(dir, 'lms.db'), PORT: String(port) } });

test('backup -> change -> restore brings back the data and the uploaded files', async () => {
  const dir = tempDir(), port = freePort();
  let srv = await startServer(dir, { PORT: String(port) });
  try {
    let admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
    await admin.post('/api/courses', COURSE('Kept course'));
    const cid = (await admin.get('/api/state')).data.courses[0].id;
    const up = await admin.upload(cid, 'material', 'handout.pdf', '%PDF handout');
    await admin.post(`/api/courses/${cid}/materials`, { title: 'Handout', fileId: up.data.id });
    const b = await admin.post('/api/backups');
    assert.equal(b.status, 200);

    // changes after the backup: the material and its file are deleted, a new user is added
    await admin.del(`/api/materials/${(await admin.get(`/api/courses/${cid}/hub`)).data.materials[0].id}`);
    await admin.post('/api/users', { name: 'Late Instructor', email: 'late@test.local', role: 'instructor', password: 'TeachPass123', confirm: 'TeachPass123' });
    await sleep(100);
    assert.equal(fs.readdirSync(path.join(dir, 'uploads')).length, 0);

    const busy = restore(dir, port, b.data.name);   // refused while the server is running
    assert.notEqual(busy.status, 0);
    assert.match(busy.stderr, /Stop the LearnHub server first/);
    await srv.stop();

    const listed = restore(dir, port);
    assert.equal(listed.status, 0);
    assert.ok(listed.stdout.includes(b.data.name));
    const r = restore(dir, port, b.data.name);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /1 uploaded file\(s\) copied back/);
    assert.ok(fs.readdirSync(dir).some(f => f.startsWith('lms.db.before-restore-')), 'the previous database is kept');

    srv = await startServer(dir, { PORT: String(port) });
    admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
    const h = (await admin.get(`/api/courses/${cid}/hub`)).data;
    assert.equal(h.materials.length, 1);
    const f = await admin.get(`/api/files/${h.materials[0].file.id}`);
    assert.equal(f.status, 200);
    assert.equal(f.data.toString(), '%PDF handout');
    assert.ok(!(await admin.get('/api/state')).data.students.some(u => u.email === 'late@test.local'), 'changes after the backup are gone');
    await srv.stop();

    // a damaged backup is refused and nothing is changed
    fs.writeFileSync(path.join(dir, 'backups', 'lms-20000101-000000.db'), 'not a database');
    const dbBefore = fs.readFileSync(path.join(dir, 'lms.db'));
    const bad = restore(dir, port, 'lms-20000101-000000.db');
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /cannot be used/);
    assert.ok(fs.readFileSync(path.join(dir, 'lms.db')).equals(dbBefore));
  } finally { await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('only the newest BACKUP_KEEP backups are kept', async () => {
  const dir = tempDir(), srv = await startServer(dir, { BACKUP_KEEP: '2' });
  try {
    const admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
    for (let i = 0; i < 4; i++) { assert.equal((await admin.post('/api/backups')).status, 200); await sleep(20); }
    assert.equal(fs.readdirSync(path.join(dir, 'backups')).filter(n => n.endsWith('.db')).length, 2);
    assert.equal((await admin.get('/api/backups')).data.items.length, 2);
  } finally { await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
