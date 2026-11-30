import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StreamBridge, parseChannels } from '../apps/api/services/stream.js';

test('bridge coalesces requests, keeps engine order and does not fetch invalid IDs', async () => {
  let calls = 0;
  const bridge = new StreamBridge('http://engine:3000/stremio/private/manifest.json', 1000, async input => {
    calls++;
    assert.equal(new URL(String(input)).pathname, '/stremio/private/stream/series/tt1234567%3A1%3A2.json');
    return Response.json({ streams: [{ name: 'first', url: 'https://example.com/first' }, { name: 'second', url: 'https://example.com/second' }] });
  });
  const [a,b] = await Promise.all([bridge.get('series','tt1234567:1:2'),bridge.get('series','tt1234567:1:2')]);
  assert.deepEqual(a,b); assert.equal(a[0]?.name,'first');
  assert.deepEqual(await bridge.get('series','tt1234567:1:2'),a);
  assert.deepEqual(await bridge.get('movie','../bad'),[]);
  assert.equal(calls,1);
});
test('channels are explicit, bounded and require HTTPS', () => {
  assert.deepEqual(parseChannels(),[]);
  assert.equal(parseChannels('[{"id":"f1","name":"Official","group":"f1","url":"https://example.com/live.m3u8"}]')[0]?.id,'pf-tv-f1');
  assert.throws(()=>parseChannels('[{"id":"f1","name":"Official","group":"f1","url":"file:///etc/passwd"}]'));
});
