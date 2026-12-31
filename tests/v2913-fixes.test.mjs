// v2.9.13 regression tests: one for each problem found in the v2.9.12 review.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { client, startServer, tempDir, ADMIN, COURSE } from './helpers.mjs';

async function withServer(env, fn) {
  const dir = tempDir(), srv = await startServer(dir, env);
  try { await fn({ dir, srv }); } finally { await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
}
async function setup(srv) {
  const admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
  await admin.post('/api/users', { name: 'Ida Instructor', email: 'ida@test.local', role: 'instructor', password: 'TeachPass123', confirm: 'TeachPass123' });
  const ida = await client(srv.base).login('ida@test.local', 'TeachPass123');
  const cid = (await ida.post('/api/courses', COURSE('Ida course'))).data.id;
  const sam = client(srv.base);
  await sam.post('/api/register', { name: 'Sam Student', email: 'sam@test.local', password: 'StudPass123', confirm: 'StudPass123' });
  await sam.post('/api/enrol', { courseId: cid });
  return { admin, ida, sam, cid };
}

test('an ADMIN_EMAIL with capital letters can still sign in', async () => withServer({ ADMIN_EMAIL: '  Admin@Test.Local ' }, async ({ srv }) => {
  assert.equal((await client(srv.base).post('/api/login', { email: 'Admin@Test.Local', password: ADMIN.password })).status, 200);
  assert.equal((await client(srv.base).post('/api/login', { email: 'admin@test.local', password: ADMIN.password })).status, 200);
}));

test('a short ADMIN_PASSWORD or invalid ADMIN_EMAIL is refused on first start', async () => {
  for (const env of [{ ADMIN_PASSWORD: 'short' }, { ADMIN_EMAIL: 'not-an-email' }]) {
    const dir = tempDir();
    await assert.rejects(startServer(dir, env), /stopped/);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('many people signing in at the same moment are queued, not refused', async () => withServer({}, async ({ srv }) => {
  const results = await Promise.all(Array.from({ length: 16 }, () => client(srv.base).post('/api/login', { email: ADMIN.email, password: ADMIN.password })));
  assert.deepEqual(results.map(r => r.status), Array(16).fill(200));
}));

test('discussions from other courses never crowd out the ones a student can see', async () => withServer({}, async ({ srv }) => {
  const { admin, sam, cid } = await setup(srv);
  await sam.post('/api/discussions', { courseId: cid, title: 'Mine', body: 'My question' });
  const other = (await admin.post('/api/courses', COURSE('Busy course'))).data.id;
  for (let i = 0; i < 105; i++) await admin.post('/api/discussions', { courseId: other, title: 'Busy ' + i, body: 'x' });
  const d = (await sam.get('/api/feature-data')).data.discussions;
  assert.deepEqual(d.map(x => x.title), ['Mine']);
}));

test('classes that ended over a week ago are no longer listed', async ({ }) => withServer({}, async ({ srv, dir }) => {
  const { ida, sam, cid } = await setup(srv);
  await ida.post('/api/classes', { courseId: cid, title: 'Soon', startsAt: Date.now() + 3600e3, duration: 30 });
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dir + '/lms.db');
  db.prepare('INSERT INTO live_classes(course_id, owner_id, title, starts_at, duration, created_at) VALUES(?,?,?,?,?,?)').run(cid, 2, 'Old', Date.now() - 30 * 864e5, 60, Date.now());
  db.close();
  assert.deepEqual((await sam.get('/api/feature-data')).data.classes.map(c => c.title), ['Soon']);
}));

test('SECURE=0 turns the Secure cookie flag off even in production; empty keeps it on', async () => {
  for (const [secure, expectSecure] of [['0', false], ['', true]]) {
    await withServer({ NODE_ENV: 'production', SECURE: secure }, async ({ srv }) => {
      const r = await fetch(srv.base + '/api/login', { method: 'POST', body: JSON.stringify(ADMIN) });
      assert.equal(/;\s*Secure/i.test(r.headers.get('set-cookie')), expectSecure);
      assert.equal(!!r.headers.get('strict-transport-security'), expectSecure);
    });
  }
});

test('removing an instructor keeps the live classes of the courses that move to the admin', async () => withServer({}, async ({ srv }) => {
  const { admin, ida, sam, cid } = await setup(srv);
  await ida.post('/api/classes', { courseId: cid, title: 'Kept class', startsAt: Date.now() + 3600e3, duration: 30 });
  const idaId = (await admin.get('/api/state')).data.students.find(u => u.email === 'ida@test.local').id;
  assert.equal((await admin.del('/api/users/' + idaId)).status, 200);
  assert.deepEqual((await sam.get('/api/feature-data')).data.classes.map(c => c.title), ['Kept class']);
}));

test('admins can edit (without taking over), reset attempts on and delete any course', async () => withServer({}, async ({ srv }) => {
  const { admin, ida, sam, cid } = await setup(srv);
  const course = (await admin.get('/api/state')).data.courses.find(c => c.id === cid);
  assert.equal(course.questions.length, 1, 'admins get the quiz to edit it');
  const body = { ...COURSE('Renamed by admin'), lessons: course.lessons };
  assert.equal((await admin.put('/api/courses/' + cid, body)).status, 200);
  const after = (await ida.get('/api/state')).data.courses.find(c => c.id === cid);
  assert.equal(after.title, 'Renamed by admin'); assert.notEqual(after.ownerId, 1, 'the instructor still manages it');
  await sam.post('/api/progress', { courseId: cid, index: 0 }); await sam.post('/api/quiz/start', { courseId: cid });
  const samId = (await sam.get('/api/state')).data.user.id;
  assert.equal((await admin.post('/api/attempts/reset', { courseId: cid, studentId: samId })).status, 200);
  assert.equal((await sam.get('/api/state')).data.enrolments[0].attempts, 0);
  assert.equal((await sam.put('/api/courses/' + cid, body)).status, 403, 'students still cannot');
  assert.equal((await admin.del('/api/courses/' + cid)).status, 200);
}));

test('a busy chat leaves one unread notice per course, not one per message', async () => withServer({}, async ({ srv }) => {
  const { ida, sam, cid } = await setup(srv);
  for (let i = 0; i < 5; i++) await sam.post('/api/chat/' + cid, { body: 'msg ' + i });
  const chat = (await ida.get('/api/notifications')).data.items.filter(n => n.text.includes('sent a message'));
  assert.equal(chat.length, 1);
  await ida.post('/api/notifications/read', {});
  await sam.post('/api/chat/' + cid, { body: 'after reading' });
  assert.equal((await ida.get('/api/notifications')).data.unread, 1, 'a new notice once the old one was read');
}));

test('each person can only keep a limited number of unsaved uploads', async () => withServer({}, async ({ srv }) => {
  const { sam, cid } = await setup(srv);
  const codes = [];
  for (let i = 0; i < 61; i++) codes.push((await sam.upload(cid, 'submission', `f${i}.txt`, 'hello')).status);
  assert.deepEqual(codes.slice(0, 60), Array(60).fill(200));
  assert.equal(codes[60], 429);
}));

test('changes sent from another website are refused; same-site requests work', async () => withServer({}, async ({ srv }) => {
  const evil = await fetch(srv.base + '/api/login', { method: 'POST', headers: { origin: 'https://evil.example' }, body: JSON.stringify(ADMIN) });
  assert.equal(evil.status, 403);
  const fetchSite = await fetch(srv.base + '/api/login', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' }, body: JSON.stringify(ADMIN) });
  assert.equal(fetchSite.status, 403);
  const same = await fetch(srv.base + '/api/login', { method: 'POST', headers: { origin: srv.base }, body: JSON.stringify(ADMIN) });
  assert.equal(same.status, 200);
}));

test('uploaded files are served with a sandbox policy so they cannot run scripts', async () => withServer({}, async ({ srv }) => {
  const { ida, sam, cid } = await setup(srv);
  const up = await ida.upload(cid, 'material', 'notes.txt', '<script>alert(1)</script>');
  await ida.post(`/api/courses/${cid}/materials`, { title: 'Notes', fileId: up.data.id });
  const r = await sam.get('/api/files/' + up.data.id);
  assert.match(r.headers.get('content-security-policy'), /sandbox/);
}));

test('profile photos come from their own address, only for people allowed to see them', async () => withServer({}, async ({ srv }) => {
  const { admin, ida, sam } = await setup(srv);
  const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64');
  assert.equal((await sam.put('/api/photo', { photo: jpeg })).status, 200);
  const st = (await admin.get('/api/state')).data, me = st.students.find(u => u.email === 'sam@test.local');
  assert.match(me.photo, /^\/api\/photo\/\d+\?v=[0-9a-f]+$/);
  assert.ok(!JSON.stringify(st).includes('data:image'), 'no image data inside /api/state');
  const id = me.photo.match(/photo\/(\d+)/)[1];
  for (const who of [admin, ida, sam]) {
    const r = await who.get('/api/photo/' + id);
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg');
  }
  const stranger = client(srv.base);
  await stranger.post('/api/register', { name: 'Other', email: 'o@test.local', password: 'OtherPass123', confirm: 'OtherPass123' });
  assert.equal((await stranger.get('/api/photo/' + id)).status, 404);
}));
