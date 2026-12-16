import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';

// Photo-only router, budget and viewer tests depended on endpoints and controls
// explicitly retired from the operations map. Replace their availability checks
// with absence checks here and HTTP 404/no upstream checks in r10-stored-driver-history.
// The archive index, source reader and shared Delivery Admin session stay in scope.
test('staff assets have no delivery photo controls, preload, styles or network clients', () => {
  const root = new URL('../public/opsmap/', import.meta.url);
  for (const file of readdirSync(root).filter(name => /\.(?:html|m?js|css)$/i.test(name))) {
    const body = readFileSync(new URL(file, root), 'utf8');
    assert.doesNotMatch(file, /delivery-photos/i);
    assert.doesNotMatch(body, /delivery[-_]?photos?|opsmapPhoto|staffPhoto|\uB0A9\uD488\s*\uC0AC\uC9C4|\uACFC\uAC70\s*\uC0AC\uC9C4/i, file);
  }
  const runtime = readFileSync(new URL('map-phase2b-runtime.js', root), 'utf8');
  assert.match(runtime, /class="staffActions"[^]*?id="staffNotes"[^]*?id="staffHistory"[^]*?class="storeTools"/);
  for (const id of ['staffNotes','staffHistory']) assert.ok(runtime.includes('$("#' + id + '")?.addEventListener("click"'));
});
