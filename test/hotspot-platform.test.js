const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const adminHtml = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
const hotspotJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'hotspot.js'), 'utf8');

test('admin dashboard exposes a personal mobile hotspot platform', () => {
  assert.match(adminHtml, /id="hotspotForm"/);
  assert.match(adminHtml, /id="hotspotList"/);
  assert.match(adminHtml, /Mobile Hotspot Management/);
});

test('hotspot manager supports editing saved hotspot profiles', () => {
  assert.match(hotspotJs, /data-edit-hotspot/);
  assert.match(hotspotJs, /method:\s*'PATCH'/);
});

test('dashboard explains that Android system controls need native integration', () => {
  assert.match(adminHtml, /Android companion/i);
});
