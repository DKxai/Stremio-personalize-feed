import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planFeedRefresh } from './feed.js';

test('refresh touches only the installed Personal Feed with the exact owner token', () => {
  const url = 'https://example.org/UserAb/manifest.json';
  const manifest = {
    id: 'community.dkxai.personalizedfeed',
    resources: [],
    catalogs: [{ id: 'pf-cinema' }],
  };
  const old = {
    transportUrl: url,
    flags: { official: false },
    manifest: { ...manifest, catalogs: [] },
  };
  const other = { ...old, transportUrl: url.toLowerCase() };
  const next = planFeedRefresh([other, old], url, manifest)!;
  assert.deepEqual(next, [other, { ...old, manifest }]);
  assert.equal(planFeedRefresh(next, url, manifest), null);
  for (const items of [
    [],
    [other],
    [old, old],
    [{ ...old, flags: { protected: true } }],
    [{ ...old, manifest: { id: 'another' } }],
    [old, {}],
  ])
    assert.throws(() => planFeedRefresh(items, url, manifest));
});
