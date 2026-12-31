import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

test('collapse and expand control stays beside the brand and uses local Tabler chevrons', () => {
  const html = read('../public/index.html');
  const css = read('../public/style.css');
  const button = html.match(/<button[^>]*class="sidebar-collapse"[\s\S]*?<\/button>/)?.[0] || '';
  assert.match(button, /ng-attr-aria-label="\{\{sidebarCollapsed \? 'Expand navigation' : 'Collapse navigation'\}\}"/);
  assert.match(button, /tabler-icons\.svg#chevron-right/);
  assert.match(button, /tabler-icons\.svg#chevron-left/);
  assert.match(css, /\.sidebar-collapsed \.sidebar-brand\s*\{[^}]*justify-content:\s*space-between/);
  assert.match(css, /\.sidebar-collapsed \.sidebar-brand-emblem\s*\{[^}]*width:\s*30px/);
  assert.match(css, /\.sidebar-collapsed \.sidebar-collapse\s*\{[^}]*position:\s*static/);
  assert.doesNotMatch(css, /\.sidebar-collapsed \.sidebar-collapse\s*\{[^}]*position:\s*absolute/);
});

test('tablet navigation can switch between compact and expanded widths', () => {
  const css = read('../public/style.css');
  assert.match(css, /@media \(min-width:\s*641px\) and \(max-width:\s*900px\)[\s\S]*?\.app-shell\.sidebar-collapsed \.app-sidebar\s*\{[^}]*width:\s*76px/);
  assert.match(css, /\.app-shell:not\(\.sidebar-collapsed\) \.app-sidebar\s*\{[^}]*width:\s*256px/);
});
