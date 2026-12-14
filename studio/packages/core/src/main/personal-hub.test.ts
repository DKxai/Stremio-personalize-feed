import '../index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmdbFallback, canUseTmdb } from './resources.js';
import { tmdbAliases } from '../metadata/tmdb.js';
import { preprocessTitle, normaliseTitle } from '../parser/utils.js';

test('TMDB fallback only uses advertised IDs and preserves season and episode', () => {
  const ctx = {
    addons: [{ instanceId: 'a' }, { instanceId: 'b' }, { instanceId: 'c' }],
    supportedResources: {
      a: [
        { name: 'stream', types: ['movie', 'series'], idPrefixes: ['tmdb:'] },
      ],
      b: [{ name: 'stream', types: ['series'], idPrefixes: ['tt'] }],
      c: [{ name: 'meta', types: ['series'], idPrefixes: ['tmdb'] }],
    },
  } as any;
  assert.equal(canUseTmdb(ctx, 'movie', 'tt1234567'), true);
  assert.equal(canUseTmdb(ctx, 'series', 'kitsu:12:7'), false);
  assert.deepEqual(tmdbFallback(ctx, 'series', 'tt1234567:2:7', 55), {
    id: 'tmdb:55:2:7',
    addons: [ctx.addons[0]],
  });
  assert.equal(tmdbFallback(ctx, 'movie', 'tt1234567', 73)?.id, 'tmdb:73');
  assert.equal(tmdbFallback(ctx, 'series', 'tt1234567', 55), undefined);
  assert.equal(tmdbFallback(ctx, 'series', 'kitsu:12:7', 55), undefined);
  assert.equal(tmdbFallback(ctx, 'movie', 'tt1234567', -1), undefined);
});

test('Asian aliases survive partial translations, full-width characters and bilingual releases', () => {
  const aliases = tmdbAliases(
    {
      alternative_titles: {
        results: [{ title: '기생충', iso_3166_1: 'KR' }, null],
      },
      translations: {
        translations: [
          null,
          { data: { name: 'Ký sinh trùng' }, iso_639_1: 'vi' },
        ],
      },
    },
    'series'
  );
  assert.deepEqual(
    aliases.map((item) => item.title),
    ['기생충', 'Ký sinh trùng']
  );
  const titles = ['기생충', 'Parasite'];
  assert.equal(normaliseTitle('Ｐａｒａｓｉｔｅ'), 'parasite');
  assert.equal(preprocessTitle('기생충 Parasite', [], titles), '기생충');
  assert.equal(
    preprocessTitle('기생충 Stranger', [], titles),
    '기생충 Stranger'
  );
  assert.equal(
    preprocessTitle('Gisaengchung / Parasite', [], titles),
    'Parasite'
  );
});
