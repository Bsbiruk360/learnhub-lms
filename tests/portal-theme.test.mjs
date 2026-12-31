import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');

test('the shared v2.2 visual system is applied to student, instructor and admin app shells', () => {
  assert.match(html, /class="app-shell v22-theme"/);
  assert.match(html, /class="student-dashboard"/);
  assert.match(html, /class="admin-page"/);
  assert.match(css, /--brand-navy: #1b365d; --brand-navy-soft: #12294a;/);
  assert.match(css, /--bg: #f4f6fa; --card: #fff; --line: #e3e8ef; --text: #1c2733; --muted: #5b6a7e;/);
  assert.match(css, /\.app-shell\.v22-theme \.admin-welcome \{ background: linear-gradient\(115deg,#12294a 0%,#1b365d 100%\); \}/);
  assert.match(css, /\.app-shell\.v22-theme \.dash-stat \{[^}]*border-left: 4px solid #e8a33d/s);
  assert.match(css, /body\.theme-dark \.app-shell\.v22-theme/);
});

test('student dashboard keeps real learning progress, tasks, and announcements after simplification', () => {
  const start = html.indexOf('class="student-dashboard"');
  const end = html.indexOf('<!-- COURSE PLAYER', start);
  const dashboard = html.slice(start, end);
  assert.ok(start >= 0 && end > start, 'student dashboard should exist');
  for (const item of ['{{myEnrolments().length}}', '{{totalDone()}}', '{{finished()}}', '{{todoLeft()}}', 'Continue learning', 'Upcoming tasks', 'Announcements', 'Recent activity']) {
    assert.ok(dashboard.includes(item), `missing ${item} from student dashboard`);
  }
  assert.doesNotMatch(dashboard, /dash-date-card|dash-activity-card/);
});
