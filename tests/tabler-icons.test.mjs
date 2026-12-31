import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, tempDir } from './helpers.mjs';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const html = read('../public/index.html');
const app = read('../public/app.js');
const sprite = read('../public/vendor/tabler-icons.svg');

test('the UI uses locally bundled Tabler icons and all referenced symbols exist', () => {
  const ids = new Set([...sprite.matchAll(/<symbol\b[^>]*\bid="([^"]+)"/g)].map((match) => match[1]));
  const referenced = [...html.matchAll(/tabler-icons\.svg#([a-z0-9-]+)/g)].map((match) => match[1]);
  assert.ok(referenced.length >= 15, 'primary UI areas should use the icon sprite');
  for (const id of referenced) assert.ok(ids.has(id), `missing Tabler symbol ${id}`);
  for (const id of ['layout-dashboard', 'users', 'school', 'user-shield', 'books', 'speakerphone', 'database-export']) {
    assert.match(app, new RegExp(`icon: '${id}'`), `admin tab should map to ${id}`);
    assert.ok(ids.has(id), `admin tab symbol ${id} should be bundled`);
  }
  assert.match(html, /ng-attr-href="\/vendor\/tabler-icons\.svg#\{\{t\.icon\}\}"/);
  assert.ok(fs.existsSync(new URL('../public/vendor/TABLER-LICENSE.txt', import.meta.url)), 'Tabler MIT license should ship with the icons');
  assert.doesNotMatch(html, /https?:\/\/(?:cdn\.|unpkg\.com|fonts\.googleapis\.com)/i, 'icons should not depend on a CDN');
});

test('the server serves the local Tabler sprite as SVG', async () => {
  const dir = tempDir();
  let server;
  try {
    server = await startServer(dir);
    const response = await fetch(`${server.base}/vendor/tabler-icons.svg`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /^image\/svg\+xml\b/);
    const body = await response.text();
    assert.match(body, /<symbol[^>]+id="layout-dashboard"/);
    assert.match(body, /<symbol[^>]+id="database-export"/);
  } finally {
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
