import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, tempDir } from './helpers.mjs';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const assetDir = new URL('../public/', import.meta.url);

test('supplied LearnHub logo and emblem are bundled and used in brand touchpoints', () => {
  for (const file of ['brand-logo.png', 'brand-icon.png']) {
    const path = new URL(file, assetDir);
    assert.ok(fs.existsSync(path), `missing local brand asset ${file}`);
    const bytes = fs.readFileSync(path);
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} should be a PNG`);
  }
  assert.match(html, /rel="icon" href="brand-icon\.png"/);
  assert.match(html, /class="auth-brand-logo" src="brand-logo\.png"/);
  assert.match(html, /class="sidebar-brand-emblem" src="brand-icon\.png"/);
  assert.match(html, /class="certificate-brand-logo" src="brand-logo\.png"/);
  assert.match(html, /class="admin-welcome-mark"[^>]*><img src="brand-icon\.png"/);
});

test('the server serves bundled PNG branding with the correct image MIME type', async () => {
  const dir = tempDir();
  let server;
  try {
    server = await startServer(dir);
    for (const file of ['brand-logo.png', 'brand-icon.png']) {
      const response = await fetch(`${server.base}/${file}`);
      assert.equal(response.status, 200, `${file} should be accessible from the app`);
      assert.match(response.headers.get('content-type') || '', /^image\/png\b/, `${file} should have an image/png content type`);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    }
  } finally {
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
