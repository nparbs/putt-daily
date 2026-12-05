// HTTP server integration checks: security headers, SW precaching, cache-control, 413, 400, /og rate limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

test('server security headers, SW precache, versioned caching, 413, 400, and /og rate limit', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'putt-srv-'));
  const port = await freePort();
  const child = spawn(process.execPath, ['server/server.js'], {
    env: { ...process.env, PORT: String(port), DATA_DIR: tmpDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += String(d); });

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server startup timeout: ' + stderr)), 8000);
    child.stdout.on('data', d => {
      if (String(d).includes('listening')) { clearTimeout(t); resolve(); }
    });
    child.on('exit', c => { clearTimeout(t); reject(new Error('server exited ' + c + ': ' + stderr)); });
  });

  try {
    const base = 'http://127.0.0.1:' + port;

    // 1. Security headers on /
    const rHome = await fetch(base + '/');
    assert.equal(rHome.status, 200);
    assert.equal(rHome.headers.get('x-frame-options'), 'DENY');
    const csp = rHome.headers.get('content-security-policy');
    assert.ok(csp.includes("frame-ancestors 'none'"));
    assert.ok(csp.includes("base-uri 'self'"));
    assert.ok(csp.includes("form-action 'self'"));

    // 2. Service worker precache list & versioned asset headers
    const rSw = await fetch(base + '/sw.js');
    assert.equal(rSw.status, 200);
    const swText = await rSw.text();
    const m = /const ASSETS = (\[.*?\]);/.exec(swText);
    assert.ok(m, 'SW injects ASSETS list');
    const assets = JSON.parse(m[1]);
    assert.ok(assets.some(a => a.endsWith('/c/main.js')));
    assert.ok(assets.some(a => a.endsWith('/shared/physics.js')));
    assert.ok(!assets.some(a => a.endsWith('/index.html')));

    for (const a of assets) {
      const ra = await fetch(base + a, { method: 'HEAD' });
      assert.equal(ra.status, 200, a);
      assert.equal(ra.headers.get('cache-control'), 'public, max-age=31536000, immutable', a);
    }

    // 3. Mismatched /v/<hash> never gets immutable caching
    const rStale = await fetch(base + '/v/000000/c/main.js', { method: 'HEAD' });
    assert.equal(rStale.status, 200);
    assert.equal(rStale.headers.get('cache-control'), 'no-store');

    // 4. Oversized POST returns 413 cleanly over real HTTP
    const rBig = await fetch(base + '/api/run', { method: 'POST', body: 'x'.repeat(20000) });
    assert.equal(rBig.status, 413);
    assert.deepEqual(await rBig.json(), { error: 'too big' });

    // 5. Malformed percent-encoding returns 400
    const rBad = await fetch(base + '/%E0%A4%A');
    assert.equal(rBad.status, 400);

    // 6. /og/1.png returns PNG and rate-limits after 30 req/min
    const rOg = await fetch(base + '/og/1.png');
    assert.equal(rOg.status, 200);
    const ogBuf = Buffer.from(await rOg.arrayBuffer());
    assert.equal(ogBuf.readUInt32BE(16), 1200);
    assert.equal(ogBuf.readUInt32BE(20), 630);
    for (let i = 0; i < 29; i++) {
      const r = await fetch(base + '/og/1.png', { method: 'HEAD' });
      assert.equal(r.status, 200);
    }
    const rLim = await fetch(base + '/og/1.png', { method: 'HEAD' });
    assert.equal(rLim.status, 429);
  } finally {
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
