import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');

test('instructor portal uses the LMS v2.2 navy, amber and soft-neutral palette', () => {
  assert.match(html, /'instructor-mode': role\(\) === 'instructor'/);
  assert.match(css, /--brand-navy: #1b365d; --brand-navy-soft: #12294a;/);
  assert.match(css, /--bg: #f4f6fa; --card: #fff; --line: #e3e8ef; --text: #1c2733; --muted: #5b6a7e;/);
  assert.match(css, /\.app-shell\.instructor-mode \.sidebar-brand \.logo-mark \{ background: #e8a33d; color: #12294a; \}/);
  assert.match(css, /\.instructor-v22 \.instructor-stat \{[^}]*border-left: 4px solid #e8a33d/s);
  assert.match(css, /body\.theme-dark \.app-shell\.instructor-mode/);
});

test('instructor dashboard follows the v2.2 card layout and keeps course-file guidance', () => {
  const start = html.indexOf('class="instructor-dashboard instructor-v22"');
  const end = html.indexOf('<!-- COURSE TOOLS', start);
  const dashboard = html.slice(start, end);
  assert.ok(start >= 0 && end > start, 'redesigned instructor dashboard should exist');
  assert.match(dashboard, /Teach on LearnHub/);
  assert.match(dashboard, /My courses/);
  assert.equal((dashboard.match(/class="instructor-stat"/g) || []).length, 3, 'show the three data-backed course, enrolment and completion metrics');
  assert.match(dashboard, /Course tools/);
  assert.match(dashboard, /Lesson files and links:/);
  assert.match(dashboard, /Course-wide materials:/);
});
