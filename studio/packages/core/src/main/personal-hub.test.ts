import '../index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StremThruService } from '../debrid/stremthru.js';
import { tmdbFallback } from './resources.js';
import { tmdbAliases } from '../metadata/tmdb.js';
import { preprocessTitle, normaliseTitle } from '../parser/utils.js';
import { ExitConditionEvaluator } from '../parser/streamExpression.js';
import { forStreamRequest } from '../../../server/src/utils/quick-streams.js';

test('RD quick mode waits for cached RD results and respects custom strategies', async () => {
  const data = { services: [{ id: 'realdebrid', enabled: true }] } as any;
  const quick = (config: any, enabled = true) =>
    forStreamRequest(config, 'movie', 'tt1234567', enabled);
  const expression = quick(data).dynamicAddonFetching!.condition!;
  const ready = async (
    ms: number,
    count: number,
    cached = true,
    id = 'realdebrid'
  ) =>
    new ExitConditionEvaluator(
      Array.from({ length: count }, () => ({
        type: 'debrid',
        service: { id, cached },
      })) as any,
      ms,
      'movie',
      [],
      []
    ).evaluate(expression);
  assert.equal(await ready(600, 2), false);
  assert.equal(await ready(700, 2), true);
  assert.equal(await ready(700, 1), false);
  assert.equal(await ready(1850, 1), true);
  assert.equal(await ready(5000, 0), false);
  assert.equal(await ready(5000, 2, false), false);
  assert.equal(await ready(5000, 2, true, 'torbox'), false);
  const starter = quick({
    ...data,
    excludedStreamExpressions: [
      {
        expression:
          "queryType == 'anime.series' ? resolution(streams, '2160p') : []",
        enabled: true,
      },
    ],
  }).dynamicAddonFetching!.condition!;
  for (const type of ['anime.series', 'series']) {
    const evaluator = new ExitConditionEvaluator(
      [{ type: 'debrid', service: { id: 'realdebrid', cached: true } }] as any,
      2000,
      type,
      [],
      []
    );
    assert.equal(await evaluator.evaluate(starter), type === 'series');
  }
  assert.equal(quick(data, false), data);
  for (const config of [
    { ...data, dynamicAddonFetching: { enabled: true, condition: 'false' } },
    { ...data, groups: { enabled: true, groupings: [{}] } },
    { ...data, requiredStreamExpressions: [{ enabled: true }] },
    { services: [{ id: 'torbox' }] },
  ])
    assert.equal(quick(config), config);
  assert.equal(forStreamRequest(data, 'tv', 'live', true), data);
  assert.equal(data.dynamicAddonFetching, undefined);
});

test('availability starts while the library is pending and ownership stays account-local', async () => {
  const service = Object.create(StremThruService.prototype);
  const cached = Object.freeze({ hash: 'abbc', status: 'downloaded' });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = false;
  service.listMagnets = async () => {
    await gate;
    return [{ hash: 'ABBC', status: 'downloaded' }];
  };
  service.checkCacheGetMany = async () => {
    started = true;
    return [cached];
  };
  const result = service.checkMagnets(['abbc']);
  await new Promise((resolve) => setImmediate(resolve));
  assert(started);
  release();
  assert.equal((await result)[0].library, true);
  assert.equal(
    (await service.checkMagnets(['abbc'], undefined, false))[0].library,
    undefined
  );
  service.listMagnets = async () => [{ hash: 'abbc', status: 'invalid' }];
  assert.equal((await service.checkMagnets(['abbc']))[0].status, 'failed');
  assert.equal(cached.status, 'downloaded');
});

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
