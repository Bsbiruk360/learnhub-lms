import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = () => fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('admin section groups are in the main application sidebar, not a second content sidebar', () => {
  const source = html();
  const mainSidebar = source.slice(source.indexOf('<aside class="app-sidebar'), source.indexOf('</aside>', source.indexOf('<aside class="app-sidebar')));
  assert.match(mainSidebar, /sidebar-admin-navigation/);
  for (const group of ['ADMIN PANEL', 'MANAGEMENT', 'PLATFORM', 'WORKSPACE', 'PERSONAL']) assert.ok(mainSidebar.includes(group), `missing ${group} group in primary sidebar`);
  for (const page of ['overview', 'students', 'instructors', 'admins', 'courses', 'announcements', 'backups']) assert.ok(mainSidebar.includes(`admTabs | filter:{id:'${page}'}`) || (page === 'overview' && mainSidebar.includes("admTab('overview')")), `missing ${page} navigation entry`);
  assert.doesNotMatch(source, /class="adm-section-nav"/);
});

test('compact sidebar retains accessible labels and a control to expand navigation', () => {
  const source = html();
  assert.match(source, /aria-label="Course catalog"/);
  assert.match(source, /aria-label="My profile"/);
  assert.match(source, /Expand navigation/);
  assert.match(source, /Collapse navigation/);
});
