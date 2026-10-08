import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sendWebAsset } from '../src/web-assets.js';

test('Next exports serve their scripts and CSS with a strict CSP; source files remain private', () => {
  const read = route => {
    const response = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body.toString(); } };
    response.served = sendWebAsset(response, route);
    return response;
  };
  for (const route of ['/', '/auth', '/rooms']) {
    const page = read(route);
    assert.equal(page.status, 200, 'Run npm run build before npm test');
    assert.match(page.body, /__NEXT_DATA__/);
    const csp = page.headers['Content-Security-Policy'];
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    for (const [, script] of page.body.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
      if (script) assert.ok(csp.includes(createHash('sha256').update(script).digest('base64')));
    }
    for (const [, asset] of page.body.matchAll(/(?:src|href)="(\/_next\/static\/[^"?]+)"/g)) {
      const resource = read(asset);
      assert.equal(resource.status, 200, asset);
      if (asset.endsWith('.css')) assert.doesNotMatch(resource.body, /\.table-caption\s*\{\s*display:\s*table-caption/, 'Tailwind must not override the poker table caption');
    }
  }
  for (const route of ['/config.json', '/pages/auth.jsx', '/_next/static/../../../package.json', '/__proto__']) assert.equal(read(route).served, false);
  assert.equal(read('/_next/static/missing.js').status, 404);
});
