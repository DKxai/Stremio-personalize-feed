import { test } from 'node:test';
import assert from 'node:assert/strict';

Object.assign(process.env, {
  NODE_ENV: 'test',
  BASE_URL: 'http://localhost:7000',
  SECRET_KEY: '0'.repeat(64),
  AIOSTREAMS_AUTH: 'fixture-owner:fixture-password',
  LOG_LEVEL: 'error',
  STUDIO_AI_SUBTITLE_PROVIDER: 'openai',
  STUDIO_AI_SUBTITLE_KEY: 'dummy-test-key',
  STUDIO_AI_SUBTITLE_HOSTS: 'subs.example',
});
const { offerTranslation, translationHandler, translationProvider } =
  await import('../studio/packages/server/dist/routes/stremio/translation.js');
const { planStremioCollection } =
  await import('../studio/packages/core/dist/linked-accounts/platforms/stremio.js');

test('Stremio preserves unrelated add-ons and only undoes companions on explicit opt-out', () => {
  const url = 'https://test.example/stremio/u/my/manifest.json';
  const manifest = {
    id: 'own',
    name: 'Studio',
    version: '1.0.0',
    resources: ['stream', 'catalog', 'subtitles'],
    types: ['movie'],
    catalogs: [],
  };
  const targets = [{ url, manifest }];
  const other = {
    transportUrl: 'https://another.example/manifest.json',
    manifest: { id: 'other' },
    flags: { protected: true },
  };
  const rows = [{ transportUrl: url, manifest }, other];
  const streamsOnly = [{url,manifest:{...manifest,resources:['stream','catalog']}}];
  const v4=planStremioCollection(rows,streamsOnly,true).next;
  assert.equal(v4.length,7);
  v4[0].transportUrl=v4[0].transportUrl.replace('/batch/now/','/batch/uhd/');
  const installed = planStremioCollection(rows, targets, true).next;
  assert.deepEqual(planStremioCollection(v4,targets,true).next,installed);
  assert.match(installed[0].transportUrl,/\/batch\/now\//);
  assert.deepEqual(
    installed.map((r) => r.manifest.id),
    [
      'own',
      'own.batch.uhd2',
      'own.batch.fhd',
      'own.batch.fhd2',
      'own.batch.hd',
      'own.batch.more',
      'own.batch.subdl',
      'own.batch.subsource',
      'own.batch.opensubs',
      'own.batch.ai',
      'other',
    ]
  );
  assert.deepEqual(
    planStremioCollection(installed, targets, true).next,
    installed
  );
  assert.equal(planStremioCollection(installed, targets).next.length, 11);
  assert.deepEqual(
    planStremioCollection(installed, targets, false, true).next,
    rows
  );
  const copy = structuredClone(installed);
  copy[2].flags = { protected: true };
  copy[3].transportUrl = 'https://other.example/manifest.json';
  assert.deepEqual(planStremioCollection(copy, targets, false, true).next, [
    rows[0],
    copy[2],
    copy[3],
    other,
  ]);
});

test('AI is lazy, coalesces requests, preserves timestamps and fails closed on malformed output', async (t) => {
  const vi = { id: 'vi', lang: 'vi-VN', url: 'https://subs.example/v.srt' };
  const en = {
    id: 'en',
    lang: 'eng',
    url: 'https://subs.example/source.srt?token=private',
  };
  function list(...subtitles) {
    const data = { subtitles };
    offerTranslation(data, 'owner', 'https://test.example');
    return data.subtitles;
  }
  assert.equal(list().length, 0);
  assert.equal(list(vi).length, 1);
  assert.equal(list(vi, en)[0], vi);
  assert.match(list(vi, en)[1].name, /AI/);
  assert.equal(list({ ...en, url: 'https://evil.example/s.srt' }).length, 1);
  let calls = 0,
    bad = false;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls++;
    assert.equal(opts.redirect, url.startsWith('https://subs.example/') ? 'manual' : 'error');
    if (url.startsWith('https://subs.example/'))
      return new Response(
        '1\n00:00:01,020 --> 00:00:03,040\nHello!' + (bad ? '?' : '') + '\n'
      );
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert(!opts.body.includes('private'));
    assert.equal(JSON.parse(opts.body).store, false);
    const content = JSON.stringify({
      lines: [{ id: bad ? 5 : 0, text: 'Xin chào!' }],
    });
    return Response.json({ choices: [{ message: { content } }] });
  });
  const [ai] = list(en);
  assert.equal(calls, 0);
  assert.equal(ai.lang, 'vie');
  assert(!ai.url.includes('private'));
  assert.equal((await read(ai, false)).code, 404);
  const [r1, r2] = await Promise.all([read(ai), read(ai)]);
  assert.equal(calls, 2);
  assert.equal(r1.value, r2.value);
  assert.match(r1.value, /00:00:01,020 --> 00:00:03,040\nXin chào!/);
  bad = true;
  assert.equal((await read(list({ ...en, url: en.url + '2' })[0])).code, 502);
});

async function read(track, authorised = true) {
  const res = {
    code: 200,
    set() {
      return this;
    },
    status(c) {
      this.code = c;
      return this;
    },
    send(v) {
      this.value = v;
    },
    end() {},
  };
  await translationHandler(
    {
      app: { locals: { hasTranslation: () => authorised } },
      params: { ticket: track.url.split('/').at(-1).split('.')[0] },
    },
    res
  );
  return res;
}

test('Gemini only receives dialogue, keeps VTT cue times across concurrent batches and reuses signed URL rotations', async (t) => {
  process.env.STUDIO_AI_SUBTITLE_PROVIDER = 'gemini';
  process.env.STUDIO_GEMINI_API_KEY = 'fake-key';
  const vtt =
    'WEBVTT\n\n' +
    Array.from({ length: 121 }, (_, n) => {
      const stamp = [Math.floor(n / 60), n % 60]
        .map((s) => String(s).padStart(2, '0'))
        .join(':');
      return (
        '00:' + stamp + '.015 --> 00:' + stamp + '.974 align:start\nLine ' + n
      );
    }).join('\n\n');
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.includes('subs.example/broken'))
      return new Response(null, { status: 503 });
    if (url.includes('subs.example')) return new Response(vtt);
    calls++;
    assert.match(url, /^https:\/\/generativelanguage.googleapis.com\//);
    assert.equal(opts.headers['x-goog-api-key'], 'fake-key');
    assert.doesNotMatch(opts.body, /subs.example|private|-->|fake-key/);
    const { lines } = JSON.parse(
      JSON.parse(opts.body).contents[0].parts[0].text
    );
    if (lines[0].id === 0) await new Promise((r) => setTimeout(r, 20));
    const text = JSON.stringify({
      lines: lines.map(({ id }) => ({ id, text: 'Câu ' + id })),
    });
    return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
  });
  const offer = (suffix) => {
    const data = {
      subtitles: ['broken', 'good'].map((id) => ({
        id,
        lang: 'eng',
        url: 'https://subs.example/' + id + '?private=' + suffix,
      })),
    };
    offerTranslation(data, 'viewer', 'https://test.example');
    return data.subtitles[0];
  };
  const first = await read(offer(1));
  assert.equal(first.code, 200);
  assert.equal(first.value.split('-->').length, 122);
  assert.match(first.value, /00:00:00,015 --> 00:00:00,974\nCâu 0/);
  assert.match(first.value, /00:02:00,015 --> 00:02:00,974\nCâu 120/);
  assert.equal((await read(offer(2))).value, first.value);
  assert.equal(calls, 2);
});

test('Azure handles ASS, enforces quota errors without switching to a paid API, and never auto-selects OpenAI', async (t) => {
  delete process.env.STUDIO_AI_SUBTITLE_PROVIDER;
  delete process.env.STUDIO_GEMINI_API_KEY;
  delete process.env.STUDIO_AZURE_TRANSLATOR_KEY;
  assert.equal(translationProvider(), undefined);
  process.env.STUDIO_AZURE_TRANSLATOR_KEY = 'fake-azure';
  process.env.STUDIO_AZURE_TRANSLATOR_REGION = 'eastasia';
  let quota = false;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.includes('subs.example'))
      return new Response(
        'Dialogue: 0,0:00:04.56,0:00:06.78,Default,,0,0,0,,' +
          (quota ? 'Bye' : 'Hello')
      );
    assert.match(
      url,
      /^https:\/\/api.cognitive.microsofttranslator.com\/translate\?.*to=vi/
    );
    assert.equal(opts.headers['Ocp-Apim-Subscription-Key'], 'fake-azure');
    assert.equal(opts.headers['Ocp-Apim-Subscription-Region'], 'eastasia');
    if (quota) return new Response(null, { status: 429 });
    assert.deepEqual(JSON.parse(opts.body), [{ Text: 'Hello' }]);
    return Response.json([{ translations: [{ text: 'Xin chào' }] }]);
  });
  function track(id) {
    const data = {
      subtitles: [
        { id, lang: 'eng', url: 'https://subs.example/' + id + '.ass' },
      ],
    };
    offerTranslation(data, 'owner', 'https://test.example');
    return data.subtitles[0];
  }
  assert.match(
    (await read(track('one'))).value,
    /00:00:04,560 --> 00:00:06,780\nXin chào/
  );
  quota = true;
  assert.equal((await read(track('two'))).code, 429);
});

test('RPDB personal catalog respects overrides and keeps cached TMDB originals intact', async () => {
  const {catalogPosters} = await import('../studio/packages/core/dist/main/catalog.js');
  const user = {posterService:'rpdb',rpdbApiKey:'fixture-rpdb-only',usePosterServiceForMeta:false};
  const data = [{id:'tt0123456',poster:'https://images.example/movie.jpg'}];
  const [movie] = await catalogPosters(user,data,'movie');
  assert.equal(movie.poster,'https://api.ratingposterdb.com/fixture-rpdb-only/imdb/poster-default/tt0123456.jpg?fallback=true');
  assert.equal(data[0].poster,'https://images.example/movie.jpg');
  assert.deepEqual(await catalogPosters(user,data,'movie',false), data);
  const [series] = await catalogPosters({...user,usePosterRedirectApi:true},data,'series');
  assert.match(series.poster,/\/api\/v1\/posters\/rpdb/);
});

const {selectDebrid,playbackDebrid} = await import('../studio/packages/core/dist/utils/debrid-profile.js');
const {checkDebridAccount} = await import('../studio/packages/server/dist/routes/api/debrid-account.js');
const oldProfile = {
  addonName:'TorBox VN · 4K',
  services:[
    {id:'torbox',enabled:true,credentials:{apiKey:'tb-fixture-only'}},
    {id:'realdebrid',enabled:false,credentials:{apiKey:'rd-fixture-only'}},
  ],
  serviceWrap:{enabled:true,presets:['b02'],services:['torbox']},
  presets:[
    {type:'library',instanceId:'b01',options:{name:'TorBox Library',services:['torbox']}},
    {type:'torrentio',instanceId:'b02',options:{}},
    {type:'anime-tosho-new',instanceId:'b05',options:{services:['torbox']}},
    {type:'opensubtitles-v3-plus',instanceId:'b06',options:{language:['vi','en']}}
  ],
  variants:[{id:'hd',script:'set addonName = "TorBox VN · Full HD"\nset preferredResolutions = ["1080p"]'}],
  excludeUncached:true,preferredResolutions:['2160p','1080p'],
};

for (const active of [['realdebrid'],['torbox'],['realdebrid','torbox'],[]]){
  test('4K profile switches providers and keeps keys isolated for '+(active.join('+')||'both off'),()=>{
    const before=structuredClone(oldProfile);
    const config=selectDebrid(before,active);
    const playback=playbackDebrid(config);
    assert.deepEqual(before,oldProfile);
    assert.equal(playback.excludeUncached,true);
    assert.deepEqual(playback.preferredResolutions,before.preferredResolutions);
    assert.deepEqual(playback.presets.at(-1),before.presets.at(-1));
    for(const provider of before.services){
      const expected=active.includes(provider.id);
      assert.equal(config.services.find(s=>s.id===provider.id).enabled,expected);
      assert.equal(JSON.stringify(playback).includes(provider.credentials.apiKey),expected);
    }
    if(active.length){
      assert.deepEqual(config.serviceWrap.services,active);
      assert.deepEqual(playback.presets[0].options.services,active);
      assert.deepEqual(playback.presets[2].options.services,active);
    }else{
      assert(!playback.presets.some(p=>p.type==='library'||p.type==='anime-tosho-new'));
      assert(!playback.services.length);
    }
    const restored=selectDebrid(config,['realdebrid']);
    assert.equal(restored.addonName,'Real-Debrid VN · 4K');
    assert.equal(restored.presets[0].options.name,'Real-Debrid Library');
    assert.match(restored.variants[0].script,/Real-Debrid VN · Full HD/);
    assert.equal(restored.services.find(s=>s.id==='realdebrid').credentials.apiKey,'rd-fixture-only');
  });
}

test('switches leave unrelated services, custom manifests, user labels and non-target selectors alone',()=>{
  const config=structuredClone(oldProfile);
  config.addonName='Personal cinema';
  config.serviceWrap.services=['alldebrid'];
  config.presets.push({type:'custom',options:{manifestUrl:'https://example.org/torbox/manifest.json'}});
  config.services.push({id:'alldebrid',enabled:true,credentials:{apiKey:'other-fixture'}});
  const next=selectDebrid(config,['realdebrid']);
  assert.deepEqual(next.services.at(-1),config.services.at(-1));
  assert.equal(next.addonName,config.addonName);
  assert.deepEqual(next.variants,config.variants);
  assert.deepEqual(next.serviceWrap,config.serviceWrap);
  assert.deepEqual(next.presets.at(-1),config.presets.at(-1));
  const automatic=selectDebrid({...config,serviceWrap:{enabled:true,services:[]}},['realdebrid']);
  assert.deepEqual(automatic.serviceWrap.services,[]);
});

test('account check uses only fixed provider endpoints, no redirects, no credential or account details in replies',async()=>{
  const calls=[];
  const check=async(url,init)=>{
    assert.equal(init.redirect,'error');
    assert.equal(init.cache,'no-store');
    assert.equal(init.method,'GET');
    assert.equal(init.headers.Authorization,'Bearer fixture-only-key');
    calls.push(url);
    return Response.json(url.includes('real-debrid')?
      {type:'premium',premium:3600,email:'hidden@example.org'}:
      {success:true,data:{plan:0,email:'hidden@example.org'}});
  };
  assert.equal(await checkDebridAccount('realdebrid',' fixture-only-key ',check),'premium');
  assert.equal(await checkDebridAccount('torbox','fixture-only-key',check),'free');
  assert.equal(await checkDebridAccount('fake','fixture-only-key',check),'format');
  assert.equal(await checkDebridAccount('torbox','https://bad.example/',check),'format');
  assert.deepEqual(calls,['https://api.real-debrid.com/rest/1.0/user','https://api.torbox.app/v1/api/user/me?settings=false']);
  for(const [code,reason] of [[401,'invalid'],[403,'denied'],[429,'limited'],[500,'unavailable']]){
    assert.equal(await checkDebridAccount('realdebrid','fixture-only-key',async()=>new Response('fixture-only-key',{status:code})),reason);
  }
  assert.equal(await checkDebridAccount('realdebrid','fixture-only-key',async()=>{throw Error('fixture-only-key');}),'unavailable');
  assert.equal(await checkDebridAccount('realdebrid','fixture-only-key',async()=>Response.json({type:'free',premium:0})),'free');
});

test('switch off an automatic library without changing the saved preset or losing the previous key',()=>{
  const library={type:'library',instanceId:'b01',options:{}};
  const torbox={type:'torbox-search',instanceId:'b02',options:{}};
  const profile={...oldProfile,services:[oldProfile.services[0]],presets:[library,torbox]};
  const rd=selectDebrid(profile,['realdebrid']);
  assert.deepEqual(rd.services[1],{id:'realdebrid',enabled:true,credentials:{}});
  assert.deepEqual(playbackDebrid(rd).presets,[library]);
  const off=selectDebrid(rd,[]);
  assert.deepEqual(playbackDebrid(off).presets,[]);
  assert.deepEqual(off.presets,profile.presets);
  const restored=playbackDebrid(selectDebrid(off,['torbox']));
  assert.deepEqual(restored.presets,profile.presets);
  assert.equal(restored.services[0].credentials.apiKey,'tb-fixture-only');
});

test(
  'RD checks overlap, isolate ownership and keys, and share only in-flight hashes',
  { timeout: 10000 },
  async (t) => {
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'rd-studio-'));
    const core = await import('../studio/packages/core/dist/index.js');
    await core.initDb('sqlite://' + join(dir, 'check.db'));
    t.after(async () => {
      await core.closeDb();
      await rm(dir, { recursive: true, force: true });
    });
    await core.initialiseConfig();
    const {
      StremThruService,
      createRdStarter,
      encryptString,
      generatePlaybackUrl,
      resolvePlaybackTarget,
      parsePlaybackUrl,
    } = core;
    const ip = '192.0.2.4',
      key = 'local-rd-fixture-only';
    const make = (token = key) =>
      new StremThruService({
        serviceName: 'realdebrid',
        clientIp: ip,
        stremthru: {
          baseUrl: 'https://example.invalid',
          store: 'realdebrid',
          token,
        },
        capabilities: { torrents: true, usenet: false },
      });
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((x) => x.repeat(40));
    await t.test('a new proxy seek is not held up by an abandoned CDN range', { timeout: 4000 }, async (t) => {
      const { createServer } = await import('node:http');
      const { createRequire } = await import('node:module');
      const { default: router } = await import('../studio/packages/server/dist/routes/api/proxy.js');
      const express = createRequire(new URL('../studio/packages/server/package.json', import.meta.url))('express');
      const firstRead = Promise.withResolvers();
      const cancelled = Promise.withResolvers();
      const requests = [];
      const cdn = createServer((req, res) => {
        if (req.url === '/redirect') {
          res.writeHead(307, { location: '/movie' }).end();
          return;
        }
        requests.push(req.headers.range);
        if (req.headers.range === 'bytes=0-') {
          res.once('close', cancelled.resolve);
          firstRead.resolve();
          return;
        }
        res.writeHead(206, {
          'content-type': 'video/mp4',
          'content-range': 'bytes 4096-4099/4100',
          'content-length': 4,
        }).end('seek');
      });
      const serve = async (server) => {
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        t.after(() => { server.closeAllConnections(); server.close(); });
        return 'http://127.0.0.1:' + server.address().port;
      };
      const cdnUrl = await serve(cdn);
      const app = express();
      app.use('/api/v1/proxy', router);
      const appUrl = await serve(createServer(app));
      const proxy = new core.BuiltinProxy({
        id: 'builtin', enabled: true, url: 'http://localhost:7000',
        credentials: 'fixture-owner:fixture-password',
      });
      const [link] = await proxy.generateUrls([{ url: cdnUrl + '/redirect', filename: 'movie.mp4', type: 'stream' }]);
      const url = appUrl + new URL(link).pathname;
      const stopFirst = new AbortController();
      t.after(() => stopFirst.abort());
      const first = fetch(url, { headers: { range: 'bytes=0-' }, signal: stopFirst.signal }).catch(e => e);
      await firstRead.promise;
      stopFirst.abort();
      const seek = await fetch(url, { headers: { range: 'bytes=4096-' } });
      assert.equal(seek.status, 206);
      assert.equal(seek.headers.get('content-range'), 'bytes 4096-4099/4100');
      assert.equal(await seek.text(), 'seek');
      await cancelled.promise;
      assert.equal((await first).name, 'AbortError');
      assert.deepEqual(requests, ['bytes=0-', 'bytes=4096-']);
    });
    const one = make(),
      two = make(),
      other = make('different-account');
    const started = Promise.withResolvers(),
      release = Promise.withResolvers(),
      library = Promise.withResolvers();
    const got = [];
    const response = (magnet) => ({
      data: {
        items: magnet.map((hash) => ({ hash, status: 'cached', files: [] })),
      },
    });
    for (const service of [one, two, other]) {
      service.listMagnets = async () => library.promise;
      service.stremthru = {
        store: {
          checkMagnet: async ({ magnet }) => {
            got.push([...magnet]);
            started.resolve();
            await release.promise;
            return response(magnet);
          },
        },
      };
    }
    const first = one.checkMagnets([a, b], 'tt01', true);
    await started.promise;
    const second = two.checkMagnets([b, c], 'tt01', false);
    const separate = other.checkMagnets([a], 'tt01', false);
    release.resolve();
    assert.deepEqual((await second).map((x) => x.hash).sort(), [b, c]);
    assert.deepEqual(
      (await separate).map((x) => x.hash),
      [a],
    );
    library.resolve([
      { hash: a, status: 'failed' },
      { hash: b, status: 'downloaded' },
    ]);
    const rows = await first;
    assert.equal(rows[0].status, 'failed');
    assert.equal(rows[1].library, true);
    assert.deepEqual(got.flat().sort(), [a, a, b, c]);
    const clean = await one.checkMagnets([a, b], 'tt01', false);
    assert(clean.every((x) => !x.library && x.status === 'cached'));
    let tries = 0;
    one.stremthru.store.checkMagnet = async ({ magnet }) => {
      if (!tries++) throw new Error('network fixture');
      return response(magnet);
    };
    await assert.rejects(
      one.checkMagnets([d], 'tt01', false),
      /network fixture/,
    );
    assert.equal((await one.checkMagnets([d], 'tt01', false)).length, 1);

    await t.test(
      'opt-in starts just one owned RD URL, then player reuses that link for the same IP',
      async (t) => {
        const user = {
          uuid: 'fixture',
          ip,
          services: [
            { id: 'realdebrid', enabled: true, credentials: { apiKey: key } },
          ],
        };
        const cfg = { ...user, rdQuickPlay: true };
        const file = { type: 'torrent', hash: a, sources: [], fileIndex: 1 };
        const encrypted = encryptString(
          JSON.stringify({ id: 'realdebrid', credential: key }),
        ).data;
        const url = generatePlaybackUrl(encrypted, 'fixture', file, 'film.mkv');
        const row = {
          url,
          type: 'debrid',
          service: { id: 'realdebrid', cached: true },
          torrent: { infoHash: a },
          addon: { serviceWrapped: true },
        };
        const target = parsePlaybackUrl(url);
        const adds = [],
          links = [];
        t.mock.method(
          StremThruService.prototype,
          'addMagnet',
          async function () {
            adds.push(this.config.clientIp);
            return {
              id: 'new',
              status: 'downloaded',
              hash: a,
              files: [{ name: 'film.mkv', link: 'opaque', index: 1, size: 1 }],
            };
          },
        );
        t.mock.method(
          StremThruService.prototype,
          'generateTorrentLink',
          async (_, ip) => {
            links.push(ip);
            return 'https://video.invalid/' + ip;
          },
        );
        assert.equal(createRdStarter(user, 'movie', 'tt1'), undefined);
        assert.equal(
          createRdStarter({ ...cfg, proxy: { enabled: true } }, 'movie', 'tt1'),
          undefined,
        );
        assert.equal(
          createRdStarter(
            { ...cfg, autoRemoveDownloads: true },
            'movie',
            'tt1',
          ),
          undefined,
        );
        assert.equal(
          createRdStarter({ ...cfg, services: [] }, 'movie', 'tt1'),
          undefined,
        );
        const warm = createRdStarter(cfg, 'movie', 'tt1');
        warm({ ...row, url: 'https://other.invalid/stream' });
        warm({ ...row, service: { ...row.service, cached: false } });
        warm({ ...row, torrent: { infoHash: a, private: true } });
        await new Promise((r) => setImmediate(r));
        assert.equal(adds.length, 0);
        const finished = Promise.withResolvers();
        const begin = createRdStarter(cfg, 'movie', 'tt1', async (...args) => {
          try {
            const value = await resolvePlaybackTarget(...args);
            finished.resolve(value);
            return value;
          } catch (e) {
            finished.reject(e);
            throw e;
          }
        });
        begin(row);
        begin(row);
        assert.equal(await finished.promise, 'https://video.invalid/' + ip);
        assert.equal(
          await resolvePlaybackTarget(target, { clientIp: ip }),
          'https://video.invalid/' + ip,
        );
        assert.deepEqual(adds, [ip]);
        assert.deepEqual(links, [ip]);
        await resolvePlaybackTarget(target, { clientIp: '192.0.2.9' });
        assert.deepEqual(links, [ip, '192.0.2.9']);
      },
    );

    await t.test(
      'V9 redirects repeated ranges to the exact winning RD file and isolates requests',
      async (t) => {
        const { RangePins, ReplayLinks, replayKey } =
          await import('../studio/packages/server/dist/routes/api/rd-replay.js');
        const { default: router } =
          await import('../studio/packages/server/dist/routes/api/debrid.js');
        const { createRequire } = await import('node:module');
        const express = createRequire(
          new URL('../studio/packages/server/package.json', import.meta.url),
        )('express');
        const app = express();
        let address = ip;
        app.use(
          '/api/v1/debrid',
          (req, res, next) => {
            req.userIp = address;
            next();
          },
          router,
        );
        const server = app.listen(0, '127.0.0.1');
        await new Promise((resolve) => server.once('listening', resolve));
        t.after(() => server.close());
        const encrypted = encryptString(
          JSON.stringify({ id: 'realdebrid', credential: 'fixture-v9' }),
        ).data;
        function makeRow(hash, meta = 'ep-one') {
          return {
            type: 'debrid',
            service: { id: 'realdebrid', cached: true },
            torrent: { infoHash: hash },
            filename: 'test.mkv',
            url: generatePlaybackUrl(
              encrypted,
              meta,
              { type: 'torrent', hash, sources: [], fileIndex: 1 },
              'test.mkv',
            ),
          };
        }
        const slow = makeRow(a),
          fast = makeRow(b);
        const cfg = {
          maxAttempts: 1,
          parallel: 2,
          staggerMs: 15,
          preferredGraceMs: 10,
          maxWaitMs: 1500,
          contentTypes: ['debrid'],
          allowCrossType: false,
          duplicateStaggerMs: 15,
          sameReleaseLimit: 0,
          onlySameReleaseFailover: false,
        };
        const profile = core.UserDataSchema.parse({
          sortCriteria: { global: [{ key: 'resolution', direction: 'desc' }] },
          formatter: { id: 'prism' },
          presets: [],
          services: [],
          failover: { ...cfg, enabled: true },
        });
        const checked = await core.validateConfig(profile, { resourceRead: true, decryptValues: true });
        assert.equal(checked.failover.parallel, 2);
        assert.equal(checked.failover.maxAttempts, 1);
        await core.buildPlayChain([slow, fast], cfg, 'fixture');
        const ep2 = [makeRow(a, 'ep-two'), makeRow(b, 'ep-two')];
        await core.buildPlayChain(ep2, cfg, 'fixture');
        const origin = 'http://127.0.0.1:' + server.address().port;
        const path = (row) => origin + new URL(row.url).pathname;
        const request = (row, method = 'GET', start = 0) =>
          fetch(path(row), {
            method,
            headers: { range: 'bytes=' + start + '-' },
            redirect: 'manual',
            signal: AbortSignal.timeout(3500),
          });
        const started = [],
          hold = Promise.withResolvers();
        t.after(() => hold.resolve());
        t.mock.method(
          StremThruService.prototype,
          'addMagnet',
          async function (magnet) {
            const hash = magnet.includes(a) ? a : b;
            started.push(hash);
            if (hash === a) {
              await hold.promise;
              throw new Error('simulated delay');
            }
            return {
              id: 'ok',
              status: 'downloaded',
              hash: b,
              files: [
                { name: 'test.mkv', link: 'fixture', index: 1, size: 5000 },
              ],
            };
          },
        );
        t.mock.method(
          StremThruService.prototype,
          'generateTorrentLink',
          async () => 'https://media.invalid/b',
        );
        assert.equal((await request(slow, 'HEAD')).status, 405);
        assert.equal(started.length, 0);
        const first = await request(slow);
        assert.equal(first.status, 307);
        assert.match(first.headers.get('server-timing'), /backup/);
        assert.deepEqual(started, [a, b]);
        for (const [method, start] of [
          ['HEAD', 0],
          ['GET', 0],
          ['GET', 4096],
          ['GET', 20],
        ]) {
          const r = await request(slow, method, start);
          assert.equal(r.status, 307);
          assert.equal(r.headers.get('location'), 'https://media.invalid/b');
          assert.match(r.headers.get('server-timing'), /reuse/);
          assert.match(r.headers.get('cache-control'), /no-store/);
        }
        assert.equal(started.length, 2);
        assert.equal((await request(ep2[0], 'HEAD')).status, 405);
        assert.equal((await request(fast, 'HEAD')).status, 405);
        address = '192.0.2.8';
        assert.equal((await request(slow, 'HEAD')).status, 405);
        const pins = new RangePins();
        pins.remember('session', 1, 600, 0);
        assert.equal(pins.read('session', 'bytes=16000-', 310000), 1);
        assert.equal(pins.read('session', 'bytes=-50', 310000), 1);
        assert.equal(pins.read('session', 'bytes=0-', 310000), undefined);
        assert.equal(pins.read('other', 'bytes=100-', 310000), undefined);
        assert.equal(pins.read('session', 'bytes=100-', 601000), undefined);
        const test = new ReplayLinks(1);
        const r = parsePlaybackUrl(slow.url);
        assert.equal(replayKey(r, 'a', undefined), undefined);
        for (const k of Object.keys(r))
          assert.notEqual(
            replayKey(r, 'a', ip),
            replayKey({ ...r, [k]: 'other' }, 'a', ip),
          );
        test.remember('one', 'https://media.invalid', 1, 0);
        assert(test.read('one', 999));
        assert.equal(test.read('one', 1000), undefined);
        test.remember('two', 'https://media.invalid', 1000, 0);
        test.remember('three', 'https://media.invalid', 1000, 0);
        assert.equal(test.read('two', 1), undefined);
        assert.equal(test.read('three', 300000), undefined);
      },
    );

    await t.test(
      'Service Wrap starts RD before metadata, respects fast search and passes an owned cached link to the starter',
      async (t) => {
        const { resolveServiceWrappedStreams } =
          await import('../studio/packages/core/dist/main/serviceWrapper.js');
        const metadata = Promise.withResolvers(),
          started = Promise.withResolvers();
        const user = {
          uuid: 'test',
          ip,
          rdSkipOwnership: true,
          rdQuickPlay: true,
          checkOwned: true,
          serviceWrap: { enabled: true, services: ['realdebrid'] },
          services: [
            { id: 'realdebrid', enabled: true, credentials: { apiKey: key } },
          ],
        };
        const addon = {
          serviceWrapped: true,
          preset: { id: 'b02', type: 'torrentio', options: {} },
          name: 'test',
          enabled: true,
        };
        const streams = [
          {
            id: '1',
            type: 'p2p',
            filename: 'Sample.2025.2160p.WEB-DL.mkv',
            size: 1000000000,
            addon,
            torrent: { infoHash: c, sources: [], fileIdx: 1 },
          },
        ];
        t.mock.method(
          StremThruService.prototype,
          'checkMagnets',
          async function (hashes, sid, checkOwned) {
            started.resolve({ hashes, sid, checkOwned });
            return [{ id: -1, hash: c, status: 'cached', files: [] }];
          },
        );
        const context = {
          id: 'tt0100001',
          getMetadata: () => metadata.promise,
        };
        const job = resolveServiceWrappedStreams(streams, context, user, [
          addon,
        ]);
        assert.deepEqual(await started.promise, {
          hashes: [c],
          sid: context.id,
          checkOwned: false,
        });
        metadata.resolve(undefined);
        const results = await job;
        assert.deepEqual(results.errors, []);
        const first = results.streams[0];
        assert.equal(first.service.cached, true);
        const link = Promise.withResolvers();
        createRdStarter(user, 'movie', context.id, async (target, scope) => {
          link.resolve([target, scope]);
          return undefined;
        })(first);
        const [target, scope] = await link.promise;
        assert.equal(target.filename, streams[0].filename);
        assert.equal(scope.clientIp, ip);
      },
    );
  },
);

test('V10 movie search overlaps metadata, defers playback, and reuses only an identical request', async () => {
  const { createMergedSearch } = await import('../studio/packages/server/dist/routes/stremio/merged.js');
  const before = process.env.PERSONAL_HUB_EMBEDDED;
  process.env.PERSONAL_HUB_EMBEDDED = 'true';
  try {
    const gate = Promise.withResolvers();
    const requests = [];
    const { warmMovie, merged } = createMergedSearch(async (user, type, id, _, __, send) => {
      requests.push([user.rdQuickPlay, type, id]);
      await gate.promise;
      send([{ title: 'Test' }], { streams: [{ name: 'Test' }] }, { id: 'first' });
    });
    const id = 'tt1234567';
    const user = { uuid: 'owner', ip: '192.0.2.1', rdQuickPlay: true, rdSearchAhead: true,
      services: [{ id: 'realdebrid', enabled: true }] };
    warmMovie({ ...user, rdSearchAhead: false }, id);
    warmMovie({ ...user, services: [] }, id);
    warmMovie({ ...user, groups: { enabled: true, groupings: [{}] } }, id);
    warmMovie(user, id + ':1:2');
    await Promise.resolve();
    assert.equal(requests.length, 0);
    warmMovie(user, id);
    warmMovie(user, 'tt7654321');
    await Promise.resolve();
    assert.deepEqual(requests, [[false, 'movie', id]]);
    assert.equal(user.rdQuickPlay, true);
    const job = merged(structuredClone(user), 'movie', id);
    gate.resolve();
    assert.equal((await job.read(() => true)).deferred.id, 'first');
    assert.equal(merged(user, 'movie', id), job);
    assert.equal(requests.length, 1);
    for (const other of [{ ...user, ip: '192.0.2.2' }, { ...user, uuid: 'other' }]) {
      assert.notEqual(merged(other, 'movie', id), job);
    }
    await Promise.resolve();
    assert.equal(requests.length, 3);
  } finally {
    if (before === undefined) delete process.env.PERSONAL_HUB_EMBEDDED;
    else process.env.PERSONAL_HUB_EMBEDDED = before;
  }
});
