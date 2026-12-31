// v2.4: an admin gives a user who forgot their password a new one (PUT /api/users/:id/password).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempDir, startServer, client, ADMIN } from './helpers.mjs';

async function setup() {
  const srv = await startServer(tempDir());
  const admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
  const add = (name, email, role, password) => admin.post('/api/users', { name, email, role, password, confirm: password });
  await add('Ida Instructor', 'ida@test.local', 'instructor', 'TeachPass123');
  await add('Second Admin', 'admin2@test.local', 'admin', 'AdminPass456!');
  await add('Third Admin', 'admin3@test.local', 'admin', 'AdminPass789!');
  await client(srv.base).post('/api/register', { name: 'Sam Student', email: 'sam@test.local', password: 'StudPass123', confirm: 'StudPass123' });
  const users = (await admin.get('/api/state')).data.students, id = email => users.find(u => u.email === email).id;
  return { srv, admin, id };
}
const newPw = (who, id, password, confirm = password) => who.put(`/api/users/${id}/password`, { password, confirm });

test('admin gives an instructor a new password: the old password and old sessions stop working, the new one works', async () => {
  const { srv, admin, id } = await setup();
  try {
    const ida = await client(srv.base).login('ida@test.local', 'TeachPass123');
    assert.equal((await ida.get('/api/state')).data.user.email, 'ida@test.local');
    const r = await newPw(admin, id('ida@test.local'), 'BrandNew2026');
    assert.equal(r.status, 200);
    assert.equal((await ida.get('/api/state')).data.user, null, 'the old session is signed out');
    assert.equal((await client(srv.base).post('/api/login', { email: 'ida@test.local', password: 'TeachPass123' })).status, 401);
    assert.equal((await client(srv.base).post('/api/login', { email: 'ida@test.local', password: 'BrandNew2026' })).status, 200);
    assert.equal((await admin.get('/api/state')).data.user.email, ADMIN.email, 'the admin stays signed in');
  } finally { await srv.stop(); }
});

test('a student who was locked out by wrong tries can sign in right after getting a new password', async () => {
  const { srv, admin, id } = await setup();
  try {
    const anon = client(srv.base);
    for (let i = 0; i < 8; i++) await anon.post('/api/login', { email: 'sam@test.local', password: 'wrong-guess' });
    assert.equal((await anon.post('/api/login', { email: 'sam@test.local', password: 'StudPass123' })).status, 429);
    assert.equal((await newPw(admin, id('sam@test.local'), 'FreshStart99')).status, 200);
    assert.equal((await anon.post('/api/login', { email: 'sam@test.local', password: 'FreshStart99' })).status, 200);
  } finally { await srv.stop(); }
});

test('rules: not yourself, never the main admin, and other admins only by the main admin', async () => {
  const { srv, admin, id } = await setup();
  try {
    const owner = id(ADMIN.email), second = await client(srv.base).login('admin2@test.local', 'AdminPass456!');
    assert.equal((await newPw(admin, owner, 'Whatever2026')).status, 400, 'yourself: use Edit profile');
    assert.equal((await newPw(second, owner, 'Whatever2026')).status, 403, 'nobody changes the main admin');
    assert.equal((await newPw(second, id('admin3@test.local'), 'Whatever2026')).status, 403, 'a second admin cannot change another admin');
    assert.equal((await newPw(second, id('ida@test.local'), 'ByAdminTwo1')).status, 200, 'but can help an instructor');
    assert.equal((await newPw(admin, id('admin3@test.local'), 'ByTheOwner1')).status, 200, 'the main admin can help an admin');
    assert.equal((await client(srv.base).post('/api/login', { email: 'admin3@test.local', password: 'ByTheOwner1' })).status, 200);
    assert.equal((await client(srv.base).post('/api/login', { email: ADMIN.email, password: ADMIN.password })).status, 200, 'main admin unchanged');
  } finally { await srv.stop(); }
});

test('students, instructors and visitors cannot change passwords of others', async () => {
  const { srv, id } = await setup();
  try {
    const sam = await client(srv.base).login('sam@test.local', 'StudPass123'), ida = await client(srv.base).login('ida@test.local', 'TeachPass123');
    assert.equal((await newPw(sam, id('ida@test.local'), 'Hijacked2026')).status, 403);
    assert.equal((await newPw(ida, id('sam@test.local'), 'Hijacked2026')).status, 403);
    assert.equal((await newPw(client(srv.base), id('sam@test.local'), 'Hijacked2026')).status, 401);
    assert.equal((await client(srv.base).post('/api/login', { email: 'sam@test.local', password: 'StudPass123' })).status, 200, 'nothing changed');
  } finally { await srv.stop(); }
});

test('too short, different or missing passwords are refused, and an unknown user is not found', async () => {
  const { srv, admin, id } = await setup();
  try {
    const sam = id('sam@test.local');
    const short = await newPw(admin, sam, 'short');
    assert.equal(short.status, 400); assert.match(short.data.error, /at least 8 characters/);
    const diff = await newPw(admin, sam, 'LongEnough123', 'Different123');
    assert.equal(diff.status, 400); assert.match(diff.data.error, /do not match/);
    assert.equal((await admin.put(`/api/users/${sam}/password`, {})).status, 400);
    assert.equal((await newPw(admin, 99999, 'LongEnough123')).status, 404);
    assert.equal((await client(srv.base).post('/api/login', { email: 'sam@test.local', password: 'StudPass123' })).status, 200, 'nothing changed');
  } finally { await srv.stop(); }
});
