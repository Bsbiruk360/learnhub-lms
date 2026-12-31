// API tests for the v2.1 features: materials, assignments, grading, announcements, notifications and backups.
// Run with:  npm test      (starts its own server on a temporary database; your lms.db is not touched)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tempDir, startServer, client, sleep, ADMIN, COURSE } from './helpers.mjs';

const STAFF_PW = 'TeachPass123', STUDENT_PW = 'StudPass123';
let dir, srv, admin, grace, alan, brian, amina, omar, anon, courseId, ids = {};
const hub = (who, id = courseId) => who.get(`/api/courses/${id}/hub`);
const notes = async who => (await who.get('/api/notifications')).data;
const uploadsOnDisk = () => fs.readdirSync(path.join(dir, 'uploads'));

before(async () => {
  dir = tempDir();
  srv = await startServer(dir, { MAX_UPLOAD_MB: '1' });
  admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
  for (const [name, email] of [['Grace Hopper', 'grace@test.local'], ['Alan Turing', 'alan@test.local']]) {
    const r = await admin.post('/api/users', { name, email, role: 'instructor', password: STAFF_PW, confirm: STAFF_PW });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  grace = await client(srv.base).login('grace@test.local', STAFF_PW);
  alan = await client(srv.base).login('alan@test.local', STAFF_PW);
  const register = async (name, email) => {
    const c = client(srv.base), r = await c.post('/api/register', { name, email, password: STUDENT_PW, confirm: STUDENT_PW });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    ids[name.split(' ')[0].toLowerCase()] = (await c.get('/api/state')).data.user.id;
    return c;
  };
  brian = await register('Brian Kim', 'brian@test.local');
  amina = await register('Amina Yusuf', 'amina@test.local');
  omar = await register('Omar Outside', 'omar@test.local');   // never enrols in Grace's course
  anon = client(srv.base);
  assert.equal((await grace.post('/api/courses', COURSE('Intro to Testing'))).status, 200);
  assert.equal((await alan.post('/api/courses', COURSE('Alan Course'))).status, 200);
  courseId = (await grace.get('/api/state')).data.courses.find(c => c.title === 'Intro to Testing').id;
  for (const s of [brian, amina]) assert.equal((await s.post('/api/enrol', { courseId })).status, 200);
});
after(async () => { if (srv) await srv.stop(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

// ---------------------------------------------------------------------------------------------------------------
test('existing API is unchanged: /api/state has the same shape', async () => {
  const st = (await brian.get('/api/state')).data;
  assert.deepEqual(Object.keys(st), ['user', 'students', 'enrolments', 'courses']);
  assert.equal((await anon.get('/api/state')).data.user, null);
});

test('materials: the instructor adds a file and a link; enrolled students can open them', async () => {
  const up = await grace.upload(courseId, 'material', 'Week 1 slides.pdf', '%PDF-1.4 test', 'application/pdf');
  assert.equal(up.status, 200, JSON.stringify(up.data));
  assert.equal((await grace.post(`/api/courses/${courseId}/materials`, { title: 'Week 1 slides', note: 'Read before class', fileId: up.data.id })).status, 200);
  assert.equal((await grace.post(`/api/courses/${courseId}/materials`, { title: 'Intro video', url: 'https://example.com/video' })).status, 200);
  const h = (await hub(brian)).data;
  assert.equal(h.materials.length, 2);
  const pdf = h.materials.find(m => m.file);
  assert.equal(pdf.file.name, 'Week 1 slides.pdf');
  assert.equal(h.materials.find(m => m.url).url, 'https://example.com/video');
  const r = await brian.get(`/api/files/${pdf.file.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /^inline/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.data.toString(), '%PDF-1.4 test');
  assert.match((await brian.get(`/api/files/${pdf.file.id}?download=1`)).headers.get('content-disposition'), /^attachment/);
  const part = await brian.call('GET', `/api/files/${pdf.file.id}`, undefined, { range: 'bytes=0-3' });
  assert.equal(part.status, 206); assert.equal(part.data.toString(), '%PDF');
  assert.ok((await notes(amina)).items.some(n => n.text.includes('New material') && n.link === `#/learn/${courseId}/materials`));
});

test('materials: people outside the course cannot see or download them', async () => {
  const fileId = (await hub(brian)).data.materials.find(m => m.file).file.id;
  assert.equal((await hub(omar)).status, 403);
  assert.equal((await hub(alan)).status, 403);
  assert.equal((await hub(anon)).status, 401);
  assert.equal((await omar.get(`/api/files/${fileId}`)).status, 404);
  assert.equal((await alan.get(`/api/files/${fileId}`)).status, 404);
  assert.equal((await anon.get(`/api/files/${fileId}`)).status, 401);
  assert.equal((await admin.get(`/api/files/${fileId}`)).status, 200);
  assert.ok(!(await notes(omar)).items.some(n => n.text.includes('New material')));
});

test('materials: only the course manager can add them, and bad input is refused', async () => {
  for (const who of [brian, alan, admin]) assert.equal((await who.post(`/api/courses/${courseId}/materials`, { title: 'x', url: 'https://a.example' })).status, 403);
  for (const bad of [{ title: 'x', url: 'javascript:alert(1)' }, { title: 'x', url: 'ftp://a.example' }, { title: '', url: 'https://a.example' },
    { title: 'x' }, { title: 'x', url: 'https://a.example', fileId: 1 }])
    assert.equal((await grace.post(`/api/courses/${courseId}/materials`, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await brian.upload(courseId, 'material', 'a.pdf', 'x')).status, 403);
  assert.equal((await alan.upload(courseId, 'material', 'a.pdf', 'x')).status, 403);
  assert.equal((await anon.upload(courseId, 'material', 'a.pdf', 'x')).status, 401);
  assert.equal((await grace.upload(999999, 'material', 'a.pdf', 'x')).status, 404);
});

test('materials: the manager and admins can delete them; the file goes too', async () => {
  const up = await grace.upload(courseId, 'material', 'old.txt', 'old notes', 'text/plain');
  await grace.post(`/api/courses/${courseId}/materials`, { title: 'Old notes', fileId: up.data.id });
  const m = (await hub(grace)).data.materials.find(x => x.title === 'Old notes');
  const txt = await brian.get(`/api/files/${m.file.id}`);
  assert.equal(txt.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal((await brian.del(`/api/materials/${m.id}`)).status, 403);
  assert.equal((await alan.del(`/api/materials/${m.id}`)).status, 403);
  assert.equal((await admin.del(`/api/materials/${m.id}`)).status, 200);   // admins can remove unsuitable material
  assert.equal((await brian.get(`/api/files/${m.file.id}`)).status, 404);
  assert.ok(!(await hub(brian)).data.materials.some(x => x.title === 'Old notes'));
});

test('uploads: programs, empty files, oversized files and odd names are handled safely', async () => {
  assert.equal((await grace.upload(courseId, 'material', 'setup.exe', 'MZ')).status, 400);
  assert.equal((await grace.upload(courseId, 'material', 'run.BAT', 'x')).status, 400);
  for (const n of ['setup.exe.', 'setup.exe . ', 'tool.js', 'app.jar', 'disk.iso', 'console.msc', 'installer.pkg'])   // 2.1.1
    assert.equal((await grace.upload(courseId, 'material', n, 'MZ')).status, 400, n);
  assert.equal((await grace.upload(courseId, 'material', 'empty.pdf', '')).status, 400);
  assert.equal((await grace.upload(courseId, 'bogus', 'a.pdf', 'x')).status, 400);
  await sleep(100);
  const before = new Set(uploadsOnDisk());
  let status;
  try { status = (await grace.upload(courseId, 'material', 'big.pdf', new Uint8Array(1048576 + 10))).status; } catch (e) { status = 'connection closed'; }
  assert.ok(status === 413 || status === 'connection closed', String(status));
  await sleep(100);
  assert.ok(uploadsOnDisk().every(f => before.has(f)), 'an oversized upload must not leave a file behind');
  const odd = await grace.upload(courseId, 'material', '../../etc/passwd', 'x');
  assert.equal(odd.status, 200); assert.equal(odd.data.name, 'passwd');
  for (const f of uploadsOnDisk()) assert.match(f, /^[0-9a-f]{32}$/, 'stored files get random names inside the uploads folder');
  // web pages and SVG images are never shown in the browser (they could run scripts): always downloaded
  for (const name of ['page.html', 'logo.svg']) {
    const up = await grace.upload(courseId, 'material', name, '<script>alert(1)</script>', 'text/html');
    await grace.post(`/api/courses/${courseId}/materials`, { title: name, fileId: up.data.id });
    const r = await brian.get(`/api/files/${up.data.id}`);
    assert.equal(r.headers.get('content-type'), 'application/octet-stream');
    assert.match(r.headers.get('content-disposition'), /^attachment/);
  }
  // an uploaded file can only be attached once, by the person who uploaded it, for the purpose it was uploaded for
  const once = await grace.upload(courseId, 'material', 'once.pdf', 'x');
  assert.equal((await alan.post(`/api/courses/${courseId}/materials`, { title: 'x', fileId: once.data.id })).status, 403);
  assert.equal((await grace.post(`/api/courses/${courseId}/assignments`, { title: 'x', instructions: 'y', fileId: once.data.id })).status, 400);
  assert.equal((await grace.post(`/api/courses/${courseId}/materials`, { title: 'Once', fileId: once.data.id })).status, 200);
  assert.equal((await grace.post(`/api/courses/${courseId}/materials`, { title: 'Twice', fileId: once.data.id })).status, 400);
});

let essay, project;
test('assignments: the instructor creates them, students are notified, bad input is refused', async () => {
  const sheet = await grace.upload(courseId, 'assignment', 'worksheet.docx', 'docx-bytes');
  const past = Date.now() - 3600e3, future = Date.now() + 7 * 864e5;
  assert.equal((await grace.post(`/api/courses/${courseId}/assignments`, { title: 'Essay 1', instructions: 'Write 300 words.', dueAt: past, points: 100, fileId: sheet.data.id })).status, 200);
  assert.equal((await grace.post(`/api/courses/${courseId}/assignments`, { title: 'Project', instructions: 'Build something.', dueAt: future, points: 50 })).status, 200);
  for (const bad of [{ title: '', instructions: 'x' }, { title: 'x', instructions: '' }, { title: 'x', instructions: 'y', points: 0 },
    { title: 'x', instructions: 'y', points: 1001 }, { title: 'x', instructions: 'y', points: 2.5 }, { title: 'x', instructions: 'y', dueAt: 'tomorrow' }])
    assert.equal((await grace.post(`/api/courses/${courseId}/assignments`, bad)).status, 400, JSON.stringify(bad));
  for (const who of [brian, alan, admin]) assert.equal((await who.post(`/api/courses/${courseId}/assignments`, { title: 'x', instructions: 'y' })).status, 403);
  const list = (await hub(brian)).data.assignments;
  assert.equal(list.length, 2);
  essay = list.find(a => a.title === 'Essay 1'); project = list.find(a => a.title === 'Project');
  assert.equal(essay.mine, null); assert.equal(essay.file.name, 'worksheet.docx'); assert.equal(project.points, 50);
  const ws = await brian.get(`/api/files/${essay.file.id}`);   // Word files are downloaded, not shown
  assert.equal(ws.status, 200); assert.equal(ws.headers.get('content-type'), 'application/octet-stream');
  assert.ok((await notes(brian)).items.some(n => n.text.includes('New assignment') && n.text.includes('Essay 1')));
});

test('assignments: the manager can edit them (including the due date and attachment)', async () => {
  const r = await grace.put(`/api/assignments/${project.id}`, { title: 'Project', instructions: 'Build something small.', dueAt: project.dueAt, points: 50, removeFile: true });
  assert.equal(r.status, 200);
  assert.equal((await hub(brian)).data.assignments.find(a => a.id === project.id).instructions, 'Build something small.');
  assert.equal((await alan.put(`/api/assignments/${project.id}`, { title: 'x', instructions: 'y' })).status, 403);
  assert.equal((await brian.put(`/api/assignments/${project.id}`, { title: 'x', instructions: 'y' })).status, 403);
});

test('hand-in: students submit text and files, late work is flagged, the manager is notified', async () => {
  assert.equal((await brian.post(`/api/assignments/${essay.id}/submit`, { text: 'My essay, first try.' })).status, 200);
  assert.equal((await brian.post(`/api/assignments/${essay.id}/submit`, { text: 'My essay, final version.' })).status, 200);   // allowed until graded
  const f = await brian.upload(courseId, 'submission', 'project.zip', 'zip-bytes');
  assert.equal(f.status, 200);
  assert.equal((await brian.post(`/api/assignments/${project.id}/submit`, { text: '', fileId: f.data.id })).status, 200);
  const list = (await hub(brian)).data.assignments, e = list.find(a => a.id === essay.id).mine, p = list.find(a => a.id === project.id).mine;
  assert.equal(e.text, 'My essay, final version.'); assert.equal(e.late, true); assert.equal(e.grade, null);
  assert.equal(p.late, false); assert.equal(p.file.name, 'project.zip');
  const g = (await notes(grace)).items;
  assert.ok(g.some(n => n.text.includes('Brian Kim handed in "Essay 1"') && n.link === `#/manage/${courseId}/assignments`));
  assert.ok(g.some(n => n.text.includes('Brian Kim updated their hand-in for "Essay 1"')));
  // refused
  assert.equal((await omar.post(`/api/assignments/${essay.id}/submit`, { text: 'x' })).status, 403);
  assert.equal((await grace.post(`/api/assignments/${essay.id}/submit`, { text: 'x' })).status, 403);
  assert.equal((await amina.post(`/api/assignments/${essay.id}/submit`, { text: '' })).status, 400);
  assert.equal((await amina.post(`/api/assignments/${essay.id}/submit`, { text: 'x', fileId: f.data.id })).status, 400);   // someone else's file
  assert.equal((await omar.upload(courseId, 'submission', 'x.pdf', 'x')).status, 403);
  assert.equal((await grace.upload(courseId, 'submission', 'x.pdf', 'x')).status, 403);
  // privacy: a hand-in can only be opened by the student, the course manager and admins
  assert.equal((await brian.get(`/api/files/${p.file.id}`)).status, 200);
  assert.equal((await grace.get(`/api/files/${p.file.id}`)).status, 200);
  assert.equal((await admin.get(`/api/files/${p.file.id}`)).status, 200);
  assert.equal((await amina.get(`/api/files/${p.file.id}`)).status, 404);
  assert.equal((await alan.get(`/api/files/${p.file.id}`)).status, 404);
});

test('hand-ins list: the manager sees every enrolled student and their status', async () => {
  const r = await grace.get(`/api/assignments/${essay.id}/submissions`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.rows.map(x => x.name), ['Amina Yusuf', 'Brian Kim']);
  assert.equal(r.data.rows[0].submission, null);
  assert.equal(r.data.rows[1].submission.late, true);
  for (const who of [brian, alan]) assert.equal((await who.get(`/api/assignments/${essay.id}/submissions`)).status, 403);
  assert.equal((await admin.get(`/api/assignments/${essay.id}/submissions`)).status, 200);
  const counts = (await hub(grace)).data.assignments.find(a => a.id === essay.id);
  assert.equal(counts.submitted, 1); assert.equal(counts.graded, 0);
});

test('grading: grades are stored, shown to the student, and lock the hand-in', async () => {
  const grade = (sid, body, who = grace) => who.put(`/api/assignments/${essay.id}/grades/${sid}`, body);
  for (const bad of [{ grade: 101 }, { grade: -1 }, { grade: '90' }, {}]) assert.equal((await grade(ids.brian, bad)).status, 400, JSON.stringify(bad));
  for (const who of [alan, brian, admin]) assert.equal((await grade(ids.brian, { grade: 90 }, who)).status, 403);
  assert.equal((await grade(ids.brian, { grade: 85.25, feedback: 'Good structure.' })).status, 200);
  const mine = (await hub(brian)).data.assignments.find(a => a.id === essay.id).mine;
  assert.equal(mine.grade, 85.3); assert.equal(mine.feedback, 'Good structure.');
  assert.equal((await brian.post(`/api/assignments/${essay.id}/submit`, { text: 'sneaky change' })).status, 403);
  assert.ok((await notes(brian)).items.some(n => n.text.includes('Your work was graded: "Essay 1" 85.3/100') && n.link === `#/learn/${courseId}/grades`));
  assert.equal((await grade(ids.brian, { grade: 88, feedback: 'Re-marked.' })).status, 200);
  assert.ok((await notes(brian)).items.some(n => n.text.includes('Your grade was updated: "Essay 1" 88/100')));
  // a student who handed nothing in can still get a grade
  assert.equal((await grade(ids.amina, { grade: 0, feedback: 'Not handed in.' })).status, 200);
  assert.equal((await hub(amina)).data.assignments.find(a => a.id === essay.id).mine.grade, 0);
  // the assignment cannot be made worth less than a grade already given
  assert.equal((await grace.put(`/api/assignments/${essay.id}`, { title: 'Essay 1', instructions: 'Write 300 words.', dueAt: essay.dueAt, points: 50 })).status, 400);
  // clearing the grade lets the student hand in again
  assert.equal((await grade(ids.brian, { grade: null, feedback: '' })).status, 200);
  assert.equal((await brian.post(`/api/assignments/${essay.id}/submit`, { text: 'Improved essay.' })).status, 200);
  assert.equal((await grade(ids.brian, { grade: 92, feedback: 'Much better.' })).status, 200);
  assert.equal((await grade(ids.omar, { grade: 10 })).status, 404);   // not in the course
});

test('gradebook: the manager and admins see quiz results and every grade', async () => {
  const r = await grace.get(`/api/courses/${courseId}/gradebook`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.assignments.map(a => a.title), ['Essay 1', 'Project']);
  const b = r.data.rows.find(x => x.name === 'Brian Kim');
  assert.deepEqual(b.cells.map(c => c.status), ['graded', 'submitted']);
  assert.equal(b.cells[0].grade, 92); assert.equal(b.cells[0].late, true); assert.equal(b.quiz.passed, false);
  for (const who of [brian, alan, omar]) assert.equal((await who.get(`/api/courses/${courseId}/gradebook`)).status, 403);
  assert.equal((await admin.get(`/api/courses/${courseId}/gradebook`)).status, 200);
  const my = (await brian.get('/api/my/assignments')).data.items;
  assert.deepEqual(my.map(x => [x.title, x.status]), [['Essay 1', 'graded'], ['Project', 'submitted']]);
  assert.deepEqual((await grace.get('/api/my/assignments')).data.items, []);
});

test('announcements: course announcements reach enrolled students only', async () => {
  assert.equal((await grace.post('/api/announcements', { courseId, title: 'Class moved', body: 'Room 4 on Friday.' })).status, 200);
  for (const who of [brian, amina]) {
    assert.ok((await who.get('/api/announcements')).data.items.some(a => a.title === 'Class moved' && a.courseTitle === 'Intro to Testing'));
    assert.ok((await notes(who)).items.some(n => n.text.includes('Announcement in "Intro to Testing": Class moved')));
  }
  for (const who of [omar, alan]) assert.ok(!(await who.get('/api/announcements')).data.items.some(a => a.title === 'Class moved'));
  assert.ok((await hub(brian)).data.announcements.some(a => a.title === 'Class moved' && a.author === 'Grace Hopper'));
  for (const who of [brian, alan]) assert.equal((await who.post('/api/announcements', { courseId, title: 'x', body: 'y' })).status, 403);
  assert.equal((await grace.post('/api/announcements', { courseId, title: '', body: 'y' })).status, 400);
});

test('announcements: admins publish site-wide to everyone, all students or all instructors', async () => {
  assert.equal((await admin.post('/api/announcements', { title: 'Exam week', body: 'Exams start Monday.', audience: 'student' })).status, 200);
  assert.ok((await omar.get('/api/announcements')).data.items.some(a => a.title === 'Exam week'));
  assert.ok(!(await grace.get('/api/announcements')).data.items.some(a => a.title === 'Exam week'));
  assert.equal((await admin.post('/api/announcements', { title: 'Maintenance', body: 'Down at 10pm.', audience: 'all' })).status, 200);
  for (const who of [omar, grace, alan, brian]) assert.ok((await who.get('/api/announcements')).data.items.some(a => a.title === 'Maintenance'));
  assert.ok((await notes(alan)).items.some(n => n.text === 'Announcement: Maintenance'));
  for (const who of [grace, brian]) assert.equal((await who.post('/api/announcements', { title: 'x', body: 'y' })).status, 403);
  const id = (await admin.get('/api/announcements')).data.items.find(a => a.title === 'Exam week').id;
  assert.equal((await grace.del(`/api/announcements/${id}`)).status, 403);
  assert.equal((await admin.del(`/api/announcements/${id}`)).status, 200);
  assert.ok(!(await omar.get('/api/announcements')).data.items.some(a => a.title === 'Exam week'));
});

test('notifications: unread count, mark one or all as read, private to each user', async () => {
  const n = await notes(brian);
  assert.ok(n.unread > 0);
  const first = n.items[0];
  assert.equal((await amina.post('/api/notifications/read', { ids: [first.id] })).status, 200);
  assert.equal((await notes(brian)).unread, n.unread, "one user cannot mark another user's notifications");
  assert.equal((await brian.post('/api/notifications/read', { ids: [first.id] })).status, 200);
  assert.equal((await notes(brian)).unread, n.unread - 1);
  assert.equal((await brian.post('/api/notifications/read', {})).status, 200);
  assert.equal((await notes(brian)).unread, 0);
  assert.equal((await anon.get('/api/notifications')).status, 401);
});

test('quiz attempt reset (existing feature) still works and now notifies the student', async () => {
  assert.equal((await amina.post('/api/progress', { courseId, index: 0 })).status, 200);
  assert.equal((await amina.post('/api/quiz/start', { courseId })).status, 200);
  assert.equal((await amina.post('/api/quiz/submit', { courseId, answers: {} })).status, 200);
  assert.equal((await grace.post('/api/attempts/reset', { courseId, studentId: ids.amina })).status, 200);
  const st = (await amina.get('/api/state')).data.enrolments.find(e => e.courseId === courseId);
  assert.equal(st.attempts, 0);
  assert.ok((await notes(amina)).items.some(n => n.text.includes('quiz attempts for "Intro to Testing" were reset')));
});

test('backups: admins only; a consistent copy of the database plus the uploaded files', async () => {
  assert.equal((await grace.post('/api/backups')).status, 403);
  assert.equal((await brian.get('/api/backups')).status, 403);
  const r = await admin.post('/api/backups');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.name, /^lms-\d{8}-\d{6}(-\d+)?\.db$/);
  const info = (await admin.get('/api/backups')).data;
  assert.equal(info.items[0].name, r.data.name); assert.equal(info.keep, 14);
  const copy = new DatabaseSync(path.join(dir, 'backups', r.data.name));
  assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.ok(copy.prepare('SELECT COUNT(*) n FROM submissions').get().n >= 2);
  const stored = copy.prepare('SELECT stored FROM files').all().map(x => x.stored);
  copy.close();
  for (const s of stored) assert.ok(fs.existsSync(path.join(dir, 'backups', 'files', s)), 'missing from the backup: ' + s);
});

test('leaving a course keeps hand-ins; deleting a course removes its materials, assignments, hand-ins and files', async () => {
  assert.equal((await grace.post('/api/courses', COURSE('Temporary'))).status, 200);
  const tid = (await grace.get('/api/state')).data.courses.find(c => c.title === 'Temporary').id;
  await brian.post('/api/enrol', { courseId: tid });
  const m = await grace.upload(tid, 'material', 'temp.pdf', 'x');
  await grace.post(`/api/courses/${tid}/materials`, { title: 'Temp material', fileId: m.data.id });
  await grace.post(`/api/courses/${tid}/assignments`, { title: 'Temp task', instructions: 'Do it.' });
  const a = (await hub(grace, tid)).data.assignments[0];
  const s = await brian.upload(tid, 'submission', 'answer.pdf', 'y');
  assert.equal((await brian.post(`/api/assignments/${a.id}/submit`, { text: 'Done', fileId: s.data.id })).status, 200);
  await grace.post('/api/announcements', { courseId: tid, title: 'Temp news', body: 'z' });
  // leaving and re-joining keeps the hand-in
  assert.equal((await brian.del(`/api/enrol/${tid}`)).status, 200);
  assert.equal((await hub(brian, tid)).status, 403);
  await brian.post('/api/enrol', { courseId: tid });
  assert.equal((await hub(brian, tid)).data.assignments[0].mine.text, 'Done');
  const before = uploadsOnDisk().length;
  assert.equal((await grace.del(`/api/courses/${tid}`)).status, 200);
  await sleep(200);
  assert.equal(uploadsOnDisk().length, before - 2);
  const live = new DatabaseSync(path.join(dir, 'lms.db'));
  for (const t of ['materials', 'assignments', 'announcements', 'files']) assert.equal(live.prepare(`SELECT COUNT(*) n FROM ${t} WHERE course_id=?`).get(tid).n, 0, t);
  assert.equal(live.prepare('SELECT COUNT(*) n FROM submissions WHERE assignment_id=?').get(a.id).n, 0);
  live.close();
});

test('deleting a user removes their hand-ins and notifications', async () => {
  const temp = client(srv.base);
  await temp.post('/api/register', { name: 'Temp Student', email: 'temp@test.local', password: STUDENT_PW, confirm: STUDENT_PW });
  const tempId = (await temp.get('/api/state')).data.user.id;
  await temp.post('/api/enrol', { courseId });
  const f = await temp.upload(courseId, 'submission', 'mine.pdf', 'z');
  assert.equal((await temp.post(`/api/assignments/${project.id}/submit`, { text: 'hi', fileId: f.data.id })).status, 200);
  assert.equal((await admin.del(`/api/users/${tempId}`)).status, 200);
  await sleep(200);
  const live = new DatabaseSync(path.join(dir, 'lms.db'));
  assert.equal(live.prepare('SELECT COUNT(*) n FROM submissions WHERE student_id=?').get(tempId).n, 0);
  assert.equal(live.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=?').get(tempId).n, 0);
  assert.equal(live.prepare('SELECT COUNT(*) n FROM files WHERE owner_id=?').get(tempId).n, 0);
  live.close();
  assert.equal((await grace.get(`/api/assignments/${project.id}/submissions`)).data.rows.some(r => r.name === 'Temp Student'), false);
});

test('the server log has no errors', () => {
  assert.doesNotMatch(srv.log(), /Error|^\s+at /m);
});
