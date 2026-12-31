// v2.9.14 regression tests for the UI review fixes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { client, startServer, tempDir, ADMIN, COURSE, ROOT } from './helpers.mjs';

const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public/style.css'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');

test('course level: unknown values are refused, empty still means Beginner', async () => {
  const dir = tempDir(), srv = await startServer(dir);
  try {
    const admin = await client(srv.base).login(ADMIN.email, ADMIN.password);
    await admin.post('/api/users', { name: 'Ida', email: 'ida@test.local', role: 'instructor', password: 'TeachPass123', confirm: 'TeachPass123' });
    const ida = await client(srv.base).login('ida@test.local', 'TeachPass123');
    const bad = await ida.post('/api/courses', { ...COURSE('Hard course'), level: 'Advanced' });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /Beginner or Intermediate/);
    const ok = await ida.post('/api/courses', { ...COURSE('Empty level'), level: '' });
    assert.equal(ok.status, 200);
    const mid = await ida.post('/api/courses', { ...COURSE('Mid course'), level: 'Intermediate' });
    assert.equal(mid.status, 200);
    const all = (await ida.get('/api/state')).data.courses;
    assert.equal(all.find(c => c.title === 'Empty level').level, 'Beginner');
    assert.equal(all.find(c => c.title === 'Mid course').level, 'Intermediate');
  } finally { await srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('no text in the stylesheet is set below 12px', () => {
  for (const m of css.matchAll(/font-size\s*:\s*(\d*\.?\d+)(rem|px)/g)) {
    const px = m[2] === 'rem' ? +m[1] * 16 : +m[1];
    assert.ok(px >= 12, `font-size ${m[0]} is below 12px`);
  }
});

test('phones: tab bars wrap and wide admin lists stack into cards', () => {
  const phone = css.slice(css.lastIndexOf('@media (max-width: 640px)'));
  assert.match(phone, /\.tabs, \.community-tabs \{ flex-wrap: wrap/);
  assert.match(phone, /table\.stack-sm thead \{ display: none/);
  assert.equal((html.match(/class="[^"]*stack-sm/g) || []).length, 2, 'Admin Courses and Announcements tables stack');
  assert.match(html, /Swipe sideways to see every column/);
});

test('dark mode: primary buttons use dark text and the Teach announcements are readable', () => {
  assert.match(css, /body\.theme-dark \.btn-brand[^{]*\{ background: #93b9e8; color: #0b1730; \}/);
  assert.match(css, /body\.theme-dark \.app-shell \.instructor-v22 \.instructor-announcement h3[^{]*\{ color: #f1f5f9; \}/);
});

test('wording and layout fixes from the review are in place', () => {
  assert.doesNotMatch(html, /\bEnroll\b/, 'one spelling: Enrol');
  assert.doesNotMatch(html, /\{\{c\.questions\.length\}\} quiz questions/, 'no "1 quiz questions"');
  assert.doesNotMatch(html, /↗|<kbd>/, 'no stray arrows or keyboard hints');
  assert.doesNotMatch(html, /admin-quick-actions/, 'no duplicate quick-access strip on Admin');
  assert.match(html, /\{\{admSection\(\)\.label\}\}/, 'Admin pages say which section you are in');
  assert.match(html, /Hand in your work/, 'the hand-in form opens on request');
  assert.doesNotMatch(js, /Instructor on LearnHub\./, 'no filler instructor bio');
  for (const h of ['Live classes', 'Course discussions', 'Course chat', 'Study helper']) assert.ok(!html.includes(`<h3 class="section-title">${h}</h3>`), `Community tab "${h}" does not repeat its heading`);
});
