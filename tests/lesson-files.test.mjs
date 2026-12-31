// API tests for v2.2: files and links inside a lesson.
// Run with:  npm test      (starts its own server on a temporary database; your lms.db is not touched)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tempDir, startServer, client, sleep, ADMIN, COURSE } from './helpers.mjs';

const STAFF_PW = 'TeachPass123', STUDENT_PW = 'StudPass123', KEY = /^[a-z0-9]{6,24}$/;
const LESSONS = [{ title: 'One', text: 'First lesson.' }, { title: 'Two', text: 'Second lesson.' }, { title: 'Three', text: 'Third lesson.' }];
let dir, srv, admin, grace, alan, kim, omar, anon, cid, keys;
const newCourse = (title, lessons = LESSONS) => ({ ...COURSE(title), lessons: lessons.map(l => ({ ...l })) });
const courseOf = async (who, id) => (await who.get('/api/state')).data.courses.find(c => c.id === id);
const hub = (who, id = cid) => who.get(`/api/courses/${id}/hub`);
const notes = async who => (await who.get('/api/notifications')).data.items;
const uploadsOnDisk = () => fs.readdirSync(path.join(dir, 'uploads')).filter(f => !f.endsWith('.part'));
async function addFile(who, id, name, body, extra) {
  const up = await who.upload(id, 'material', name, body, name.endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
  assert.equal(up.status, 200, JSON.stringify(up.data));
  return who.post(`/api/courses/${id}/materials`, { title: name, fileId: up.data.id, ...extra });
}

before(async () => {
  dir = tempDir();
  srv = await startServer(dir, { MAX_UPLOAD_MB: '1' });
  admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
  for (const [name, email] of [['Grace Hopper', 'grace@test.local'], ['Alan Turing', 'alan@test.local']])
    assert.equal((await admin.post('/api/users', { name, email, role: 'instructor', password: STAFF_PW, confirm: STAFF_PW })).status, 200);
  grace = await client(srv.base).login('grace@test.local', STAFF_PW);
  alan = await client(srv.base).login('alan@test.local', STAFF_PW);
  const register = async (name, email) => {
    const c = client(srv.base);
    assert.equal((await c.post('/api/register', { name, email, password: STUDENT_PW, confirm: STUDENT_PW })).status, 200);
    return c;
  };
  kim = await register('Brian Kim', 'kim@test.local');
  omar = await register('Omar Outside', 'omar@test.local');   // never enrols
  anon = client(srv.base);
});
after(async () => { if (srv) await srv.stop(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

// ---------------------------------------------------------------------------------------------------------------
test('creating a course returns its id, and every lesson gets a permanent key', async () => {
  const r = await grace.post('/api/courses', newCourse('Lesson files'));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ok, true);
  assert.ok(Number.isInteger(r.data.id));
  cid = r.data.id;
  const c = await courseOf(grace, cid);
  keys = c.lessons.map(l => l.key);
  assert.equal(keys.length, 3);
  assert.ok(keys.every(k => KEY.test(k)), keys.join());
  assert.equal(new Set(keys).size, 3);
  assert.deepEqual(c.lessons.map(l => [l.title, l.text]), LESSONS.map(l => [l.title, l.text]));
  assert.equal((await kim.post('/api/enrol', { courseId: cid })).status, 200);
  assert.deepEqual((await courseOf(kim, cid)).lessons.map(l => l.key), keys);
  assert.deepEqual((await courseOf(omar, cid)).lessons, LESSONS.map(l => ({ title: l.title })));   // outsiders still get titles only
});

test('keys stay the same when the course is edited; keys from the editor are kept, bad or repeated ones replaced', async () => {
  const id = (await grace.post('/api/courses', newCourse('Key rules'))).data.id;
  const c = await courseOf(grace, id), before = c.lessons.map(l => l.key);
  c.lessons[0].text = 'Changed text.';
  assert.equal((await grace.put(`/api/courses/${id}`, c)).status, 200);
  assert.deepEqual((await courseOf(grace, id)).lessons.map(l => l.key), before);
  c.lessons.push({ title: 'Four', text: 'Added by the editor.', key: 'abcdef123456' });
  c.lessons.push({ title: 'Five', text: 'Bad key.', key: 'NOT a key!' });
  c.lessons.push({ title: 'Six', text: 'Repeated key.', key: before[0] });
  c.lessons.push({ title: 'Seven', text: 'Not a string.', key: ['abcdef'] });
  assert.equal((await grace.put(`/api/courses/${id}`, c)).status, 200);
  const after = (await courseOf(grace, id)).lessons.map(l => l.key);
  assert.deepEqual(after.slice(0, 4), [...before, 'abcdef123456']);
  assert.ok(after.every(k => typeof k === 'string' && KEY.test(k)));
  assert.equal(new Set(after).size, after.length);
  assert.equal((await grace.del(`/api/courses/${id}`)).status, 200);
});

test('files and links can be put in a lesson; enrolled students get them, outsiders cannot', async () => {
  const f = await addFile(grace, cid, 'Lesson 2 slides.pdf', '%PDF-1.4 lesson two', { lessonKey: keys[1], note: 'Read first' });
  assert.equal(f.status, 200, JSON.stringify(f.data));
  assert.ok(Number.isInteger(f.data.id));
  const l = await grace.post(`/api/courses/${cid}/materials`, { title: 'Lesson 2 video', url: 'https://example.com/v2', lessonKey: keys[1] });
  assert.equal(l.status, 200, JSON.stringify(l.data));
  assert.equal((await addFile(grace, cid, 'Lesson 3 sheet.pdf', '%PDF-1.4 lesson three', { lessonKey: keys[2] })).status, 200);
  const h = (await hub(kim)).data;
  assert.deepEqual(h.course.lessons, LESSONS.map((x, i) => ({ key: keys[i], title: x.title })));
  const two = h.materials.filter(m => m.lessonKey === keys[1]);
  assert.deepEqual(two.map(m => m.title).sort(), ['Lesson 2 slides.pdf', 'Lesson 2 video']);
  assert.equal(two.find(m => m.file).note, 'Read first');
  assert.equal(h.materials.filter(m => m.lessonKey === keys[2]).length, 1);
  const pdf = two.find(m => m.file).file;
  const r = await kim.get(`/api/files/${pdf.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal(r.data.toString(), '%PDF-1.4 lesson two');
  assert.equal((await hub(omar)).status, 403);
  assert.equal((await omar.get(`/api/files/${pdf.id}`)).status, 404);
  assert.equal((await alan.get(`/api/files/${pdf.id}`)).status, 404);
  assert.equal((await anon.get(`/api/files/${pdf.id}`)).status, 401);
  assert.equal((await hub(admin)).data.materials.filter(m => m.lessonKey).length, 3);   // admins can look, as with all materials
});

test('only the course manager can add them, and a lesson that is not in the course is refused', async () => {
  const before = (await hub(grace)).data.materials.length;
  const alanCourse = (await alan.post('/api/courses', newCourse('Alan course'))).data.id;
  const alanKey = (await courseOf(alan, alanCourse)).lessons[0].key;
  for (const lessonKey of [alanKey, 'zzzzzz000000', 12345, { k: 1 }, ['x']]) {
    const r = await grace.post(`/api/courses/${cid}/materials`, { title: 'Wrong lesson', url: 'https://example.com', lessonKey });
    assert.equal(r.status, 400, JSON.stringify(lessonKey));
    assert.match(r.data.error, /lesson was not found/);
  }
  const up = await grace.upload(cid, 'material', 'kept.pdf', '%PDF kept');   // a refused request does not use up the uploaded file
  assert.equal((await grace.post(`/api/courses/${cid}/materials`, { title: 'x', fileId: up.data.id, lessonKey: 'zzzzzz000000' })).status, 400);
  assert.equal((await grace.post(`/api/courses/${cid}/materials`, { title: 'Kept', fileId: up.data.id, lessonKey: keys[0] })).status, 200);
  assert.equal((await alan.post(`/api/courses/${cid}/materials`, { title: 'x', url: 'https://example.com', lessonKey: keys[0] })).status, 403);
  assert.equal((await admin.post(`/api/courses/${cid}/materials`, { title: 'x', url: 'https://example.com', lessonKey: keys[0] })).status, 403);
  assert.equal((await kim.post(`/api/courses/${cid}/materials`, { title: 'x', url: 'https://example.com', lessonKey: keys[0] })).status, 403);
  assert.equal((await hub(grace)).data.materials.length, before + 1);
  assert.equal((await alan.del(`/api/courses/${alanCourse}`)).status, 200);
});

test('students are notified with a link straight to the lesson; course-wide materials work as before', async () => {
  const n = await notes(kim);
  const lessonNote = n.find(x => x.text.includes('Lesson 2 video'));
  assert.equal(lessonNote.text, 'New in "Lesson files", lesson 2 (Two): Lesson 2 video');
  assert.equal(lessonNote.link, `#/learn/${cid}/lessons/${keys[1]}`);
  assert.equal((await grace.post(`/api/courses/${cid}/materials`, { title: 'Course handbook', url: 'https://example.com/handbook' })).status, 200);
  const h = (await hub(kim)).data;
  assert.equal(h.materials.find(m => m.title === 'Course handbook').lessonKey, null);
  const courseNote = (await notes(kim)).find(x => x.text.includes('Course handbook'));
  assert.equal(courseNote.text, 'New material in "Lesson files": Course handbook');
  assert.equal(courseNote.link, `#/learn/${cid}/materials`);
});

test('saving without keys (older API clients) keeps the files with the lesson at the same position', async () => {
  const c = await courseOf(grace, cid);
  const noKeys = { ...c, lessons: c.lessons.map(({ title, text, code }) => ({ title, text: text + ' (edited)', code })) };
  assert.equal((await grace.put(`/api/courses/${cid}`, noKeys)).status, 200);
  assert.deepEqual((await courseOf(grace, cid)).lessons.map(l => l.key), keys);
  assert.equal((await hub(kim)).data.materials.filter(m => m.lessonKey === keys[1]).length, 2);
});

test('moving lessons around keeps every file with its own lesson', async () => {
  const c = await courseOf(grace, cid);
  c.lessons.reverse();
  assert.equal((await grace.put(`/api/courses/${cid}`, c)).status, 200);
  const h = (await hub(kim)).data;
  assert.deepEqual(h.course.lessons.map(l => l.title), ['Three', 'Two', 'One']);
  const titleOf = key => h.course.lessons.find(l => l.key === key).title;
  assert.ok(h.materials.filter(m => m.title.startsWith('Lesson 2')).every(m => titleOf(m.lessonKey) === 'Two'));
  assert.equal(titleOf(h.materials.find(m => m.title === 'Lesson 3 sheet.pdf').lessonKey), 'Three');
  c.lessons.reverse();
  assert.equal((await grace.put(`/api/courses/${cid}`, c)).status, 200);
});

test('removing a lesson never deletes files by itself: they move to the Materials tab (the editor then deletes them)', async () => {
  const c = await courseOf(grace, cid), files = uploadsOnDisk().length;
  const inTwo = (await hub(grace)).data.materials.filter(m => m.lessonKey === keys[1]);
  c.lessons.splice(1, 1);
  assert.equal((await grace.put(`/api/courses/${cid}`, c)).status, 200);
  const h = (await hub(kim)).data;
  assert.deepEqual(h.course.lessons.map(l => l.key), [keys[0], keys[2]]);
  for (const m of inTwo) assert.equal(h.materials.find(x => x.id === m.id).lessonKey, null);
  assert.equal(h.materials.find(m => m.title === 'Lesson 3 sheet.pdf').lessonKey, keys[2]);   // other lessons are untouched
  assert.equal(uploadsOnDisk().length, files);
  const pdf = inTwo.find(m => m.file);
  assert.equal((await kim.get(`/api/files/${pdf.file.id}`)).status, 200);
  for (const m of inTwo) assert.equal((await grace.del(`/api/materials/${m.id}`)).status, 200);   // what the course editor does after saving
  await sleep(100);
  assert.equal(uploadsOnDisk().length, files - 1);
  assert.equal((await kim.get(`/api/files/${pdf.file.id}`)).status, 404);
  keys = [keys[0], keys[2]];
});

test('upload rules: sign-in needed; they list the size limit and every type the upload refuses', async () => {
  assert.equal((await anon.get('/api/upload-rules')).status, 401);
  const r = (await kim.get('/api/upload-rules')).data;
  assert.equal(r.maxMB, 1);
  assert.equal(r.blocked.length, 69);
  for (const t of ['exe', 'js', 'jar', 'msi', 'bat', 'pkg', 'appref-ms', 'ex_']) assert.ok(r.blocked.includes(t), t);
  for (const t of r.blocked) {
    const up = await grace.upload(cid, 'material', `file.${t}`, 'x');
    assert.equal(up.status, 400, t);
    assert.match(up.data.error, /cannot be uploaded/);
  }
  assert.equal((await grace.upload(cid, 'material', 'notes.txt', 'fine')).status, 200);
});

test('deleting the course removes the lesson files too', async () => {
  const id = (await grace.post('/api/courses', newCourse('Short-lived'))).data.id;
  const key = (await courseOf(grace, id)).lessons[0].key, files = uploadsOnDisk().length;
  assert.equal((await addFile(grace, id, 'temp.pdf', '%PDF temp', { lessonKey: key })).status, 200);
  assert.equal(uploadsOnDisk().length, files + 1);
  assert.equal((await grace.del(`/api/courses/${id}`)).status, 200);
  await sleep(100);
  assert.equal(uploadsOnDisk().length, files);
});

test('a course saved by an older version gets lesson keys at start-up; nothing else in it changes', async () => {
  const d2 = tempDir();
  let s2 = await startServer(d2);
  try {
    const a = await client(s2.base).login(ADMIN.email, ADMIN.password);
    const id = (await a.post('/api/courses', newCourse('Old course'))).data.id;
    const up = await a.upload(id, 'material', 'old.pdf', '%PDF old');
    assert.equal((await a.post(`/api/courses/${id}/materials`, { title: 'Old handout', fileId: up.data.id })).status, 200);
    await s2.stop();
    const db = new DatabaseSync(path.join(d2, 'lms.db'));   // make it look like 2.1: no keys, and one material pointing at a lesson that is gone
    const row = db.prepare('SELECT body FROM courses WHERE id=?').get(id), body = JSON.parse(row.body);
    body.lessons = body.lessons.map(({ title, text, code }) => ({ title, text, code }));
    const oldBody = JSON.stringify(body);
    db.prepare('UPDATE courses SET body=? WHERE id=?').run(oldBody, id);
    db.prepare("INSERT INTO materials(course_id, title, note, file_id, url, created_at, lesson_key) VALUES(?, 'Stray link', '', NULL, 'https://example.com', 1, 'gone00000000')").run(id);
    db.close();
    s2 = await startServer(d2);
    const a2 = await client(s2.base).login(ADMIN.email, ADMIN.password), c = await courseOf(a2, id);
    assert.ok(c.lessons.every(l => KEY.test(l.key)));
    const withoutKeys = JSON.parse(JSON.stringify(c));
    withoutKeys.lessons.forEach(l => delete l.key);
    assert.deepEqual(withoutKeys.lessons, JSON.parse(oldBody).lessons);
    assert.equal(c.title, 'Old course');
    const h = (await a2.get(`/api/courses/${id}/hub`)).data;
    assert.equal(h.materials.find(m => m.title === 'Stray link').lessonKey, null);   // shown in the Materials tab, not lost
    assert.equal(h.materials.find(m => m.title === 'Old handout').lessonKey, null);
    const first = c.lessons.map(l => l.key);
    await s2.stop();
    s2 = await startServer(d2);   // a second start changes nothing
    const a3 = await client(s2.base).login(ADMIN.email, ADMIN.password);
    assert.deepEqual((await courseOf(a3, id)).lessons.map(l => l.key), first);
  } finally { await s2.stop(); fs.rmSync(d2, { recursive: true, force: true }); }
});

test('the server log has no errors', () => {
  assert.doesNotMatch(srv.log(), /Error|error:/);
});
