import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
// @ts-expect-error Deployment scripts run directly in Node.
import { decode, unpack } from '../scripts/botkeep.mjs';

test('Botkeep import fits all three limits and all bundles verify', () => {
  const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  const sizes = tracked.map((file) => statSync(file).size);
  assert.ok(sizes.length < 1000);
  assert.ok(Math.max(...sizes) < 4_000_000);
  assert.ok(sizes.reduce((a, b) => a + b, 0) < 20_000_000);
  const manifest = unpack(true, true);
  assert.match(manifest.source, /^[0-9a-f]{40}$/);
  assert.deepEqual(
    manifest.bundles.map((b: { name: string }) => b.name),
    ['feed', 'core', 'server', 'frontend', 'web'],
  );
  const feed = readFileSync(manifest.bundles[0].parts[0]);
  feed[0] ^= 1;
  assert.throws(() => decode(manifest.bundles[0], feed), /checksum/);
});

test('deployment bundles cannot write into credentials, databases or other roots', () => {
  for (const path of [
    'data/feed.db',
    '.env',
    'dist/../.env',
    'dist/a/../../data/feed.db',
    'dist/node_modules/x',
    'studio/packages/core/dist/x',
  ]) {
    const data = brotliCompressSync(
      Buffer.from(JSON.stringify([[path, 1]]) + '\nx'),
    );
    assert.throws(
      () =>
        decode(
          {
            name: 'feed',
            sha256: createHash('sha256').update(data).digest('hex'),
          },
          data,
        ),
      /invalid output/,
    );
  }
});
