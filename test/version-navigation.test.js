const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const publicDir = path.join(__dirname, '..', 'public');

test('V1 is available at /v1 and links directly to V2', () => {
  const v1 = fs.readFileSync(path.join(publicDir, 'v1', 'index.html'), 'utf8');
  assert.match(v1, /upgrade-notice/i);
  assert.ok(v1.includes('href="/"'), 'V1 upgrade link should point to the V2 root');
  assert.match(v1, /Upgrade to 42 TECH WIFI V2/i);
});

test('V2 identifies itself as the latest version and links to V1', () => {
  const v2 = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
  assert.match(v2, /42 TECH WIFI V2/i);
  assert.ok(v2.includes('href="/v1/"'));
});
