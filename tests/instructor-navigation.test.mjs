import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');

test('instructor navigation is grouped in the primary sidebar and dashboard metrics are data-backed', () => {
  const html = read('../public/index.html');
  const app = read('../public/app.js');
  const sidebarStart = html.indexOf('<aside class="app-sidebar');
  const sidebarEnd = html.indexOf('</aside>', sidebarStart);
  const sidebar = html.slice(sidebarStart, sidebarEnd);
  const instructorStart = sidebar.indexOf('<div class="sidebar-instructor-navigation"');
  const instructorNav = sidebar.slice(instructorStart, sidebar.indexOf('<div class="sidebar-admin-navigation"', instructorStart));
  assert.ok(sidebarStart >= 0 && sidebarEnd > sidebarStart, 'primary sidebar should exist');
  assert.ok(instructorStart >= 0, 'instructor navigation group should exist in the primary sidebar');
  for (const label of ['INSTRUCTOR PANEL', 'TEACHING', 'WORKSPACE', 'Overview', 'My courses', 'Create a course', 'Course catalog', 'Community']) {
    assert.ok(instructorNav.includes(label), `missing ${label} in instructor sidebar`);
  }
  assert.match(instructorNav, /aria-label="Instructor overview"/);
  assert.match(instructorNav, /aria-label="Teaching workspace"/);
  assert.match(app, /showInstructorCourses = function/);
  assert.match(app, /scrollIntoView/);
  assert.match(html, /{{myCourses\(\)\.length}}/);
  assert.match(html, /{{myStudents\(\)}}/);
  assert.match(html, /{{myFinished\(\)}}/);
  assert.doesNotMatch(html, /Courses to manage/);
  assert.match(html, /Lesson files and links:/);
  assert.match(html, /Course-wide materials:/);
});
