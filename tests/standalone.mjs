import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createServer as httpServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';

test('standalone Studio protects the owner, saves a config and keeps the new feed across restarts', async (t) => {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const dir = await mkdtemp(join(tmpdir(), 'studio-test-'));
  const old = join(dir, 'legacy.db');
  await writeFile(old, 'untouched');
  const password = randomBytes(16).toString('hex');
  const counts = { fast: 0, slow: 0, subs: 0 };
  let holdManifest = false, delayedManifests = 0;
  const gate = Promise.withResolvers();
  const mock = httpServer(async (req, res) => {
    const name = req.url.split('/')[1];
    const json = data => res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(data));
    if (holdManifest && name === 'slow' && req.url.endsWith('/manifest.json')) {
      delayedManifests++;
      await Promise.race([gate.promise, wait(1500)]);
    }
    if (req.url.endsWith('/manifest.json')) return json({
      id:'test.'+name, name, version:'1.0.0', catalogs:[], types:['movie','series'],
      resources:[name==='subs'?'subtitles':'stream']
    });
    counts[name]++;
    if (name==='subs') return json({subtitles:counts.subs === 1 ? null : [
      {id:'1',url:'https://example.org/en.srt',lang:'eng'},
      {id:'2',url:'https://example.org/vi.srt',lang:'vie'}
    ]});
    if (name==='slow') await gate.promise;
    const movie = (label) => ({name:label, url:'https://example.org/'+label+'.mkv',
      behaviorHints:{filename:'Test.2026.'+label+'.WEB-DL.mkv'}});
    json({streams:name==='slow'?[movie('2160p'),movie('1080p')]:[movie('720p'), movie('1080p')]});
  });
  mock.listen(0,'127.0.0.1');
  await once(mock,'listening');
  const mockUrl='http://127.0.0.1:'+mock.address().port;
  t.after(()=>{gate.resolve();mock.closeAllConnections();mock.close();});
  const env = {
    MANIFEST_CACHE_TTL: '1',
    TORRENTIO_URL: mockUrl,
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(port),
    SERVER_PORT: '',
    PUBLIC_BASE_URL: base,
    NODE_USE_ENV_PROXY: '0',
    STUDIO_ENABLED: 'true',
    STUDIO_SECRET_KEY: randomBytes(32).toString('hex'),
    STUDIO_ADMIN_AUTH: 'admin:' + password,
    DATABASE_URL: 'file:' + old,
    STUDIO_AI_SUBTITLE_KEY: '',
    STUDIO_AI_SUBTITLE_PROVIDER: 'gemini',
    STUDIO_GEMINI_API_KEY: 'fixture-only',
    STUDIO_FEED_DATABASE_URL: 'file:' + join(dir, 'fresh.db'),
    DEMO_MODE: 'true',
    TMDB_API_KEY: '',
    TMDB_READ_ACCESS_TOKEN: '',
    TMDB_ACCESS_TOKEN: '',
    LOG_LEVEL: 'error',
    ID_MAPPINGS_ENABLED: 'false',
    SCENE_MAPPINGS_ENABLED: 'false',
    ANIME_DB_LEVEL_OF_DETAIL: 'none',
    REGISTRATION_KEY: '',
    SPORTS_MANIFEST_URL: '',
    LIVE_CHANNELS_JSON: '[]',
    SPORTS_HLS_ORIGINS: '',
    SPORTS_SOURCES_JSON: '[]',
    STREAM_SOURCES_JSON: '[]',
    AIOSTREAMS_MANIFEST_URL: 'https://unused.invalid/manifest.json',
  };
  let child;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    await exit;
    clearTimeout(timer);
  }
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });
  async function start() {
    child = spawn(process.execPath, ['scripts/start.mjs'], {
      env,
      stdio: 'ignore',
    });
    for (let i = 0; i < 150; i++) {
      if (child.exitCode !== null)
        throw Error('Studio exited with code ' + child.exitCode);
      const r = await fetch(base + '/health').catch(() => null);
      if (r?.ok && (await r.json()).studio) return;
      await wait(200);
    }
    assert.fail('Studio startup timeout');
  }
  let cookie = '',
    token = '';
  const call = (path, method = 'GET', body, headers = {}) =>
    fetch(base + path, {
      method,
      redirect: 'manual',
      headers: {
        origin: base,
        accept: 'application/json',
        cookie,
        ...(token ? { authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const session = (origin = base) =>
    call('/personal/session', 'POST', null, { 'x-personal-hub': '1', origin });
  async function login() {
    cookie = '';
    token = '';
    const res = await call('/api/v1/auth/login', 'POST', {
      username: 'admin',
      password,
    });
    assert.ok(res.ok, 'login ' + res.status);
    cookie = res.headers
      .getSetCookie()
      .map((v) => v.split(';')[0])
      .join('; ');
    assert.equal((await session('https://other.invalid')).status, 403);
    const r = await session();
    assert.ok(r.ok);
    assert.match(r.headers.get('cache-control'), /no-store/);
    token = (await r.json()).token;
    assert.equal(token.length, 43);
  }
  await start();
  assert.equal((await call('/')).headers.get('location'), '/stremio/configure');
  assert.equal((await (await call('/health')).json()).build,'studio-fast-v4');
  assert.equal((await call('/manifest.json')).headers.get('location'),'/stremio/manifest.json');
  assert.ok(!(await session()).ok);
  assert.equal(
    (await call('/api/profiles', 'POST', { genres: ['Drama'], favorites: [] }))
      .status,
    403,
  );
  const editor = (settings, headers = {}) =>
    call(
      '/personal/sports',
      'POST',
      { action: settings ? 'save' : 'read', settings },
      { 'x-personal-hub': '1', ...headers },
    );
  assert.ok(!(await editor()).ok);
  await login();
  assert.equal(
    (await editor(null, { origin: 'https://other.invalid' })).status,
    403,
  );
  const hub = async () => (await call('/api/hub')).json();
  const profile = async () =>
    (await (await call('/api/profile')).json()).profile;
  assert.equal((await hub()).owner, true);
  assert.equal((await hub()).streamEnabled, false);
  assert.equal((await profile()).region, 'VN');
  assert.ok(
    (
      await call('/api/profile', 'PUT', {
        genres: ['Drama'],
        favorites: [],
        region: 'VN',
      })
    ).ok,
  );
  const films = (
    await (
      await call('/' + token + '/catalog/movie/pf-recommended.json')
    ).json()
  ).metas;
  assert.ok(films.length);
  assert.ok(
    (
      await call('/api/interactions', 'POST', {
        kind: 'save',
        mediaId: films[0].id,
      })
    ).ok,
  );
  const linked = (manifest) =>
    call('/api/hub/connection', 'PUT', { kind: 'studio', manifest });
  assert.equal(
    (await linked('https://other.invalid/stremio/u/user/manifest.json')).status,
    400,
  );
  const feedUrl = '/' + token;
  const original = await (await call(feedUrl + '/manifest.json')).json();
  for (const id of [
    'pf-cinema',
    'pf-sports-now',
    'pf-sports-replay',
  ])
    assert.ok(
      original.catalogs.some((c) => c.id === id),
      id,
    );
  assert.deepEqual(original.catalogs.filter(c=>c.type==='tv').map(c=>c.name),['Live Sport','Replay']);
  const initial = await (await editor()).json();
  const channel = {
    id: 'football-test',
    name: 'Match',
    group: 'football',
    enabled: true,
    links: [
      { value: 'https://example.org/private-a.m3u8' },
      { value: 'https://example.org/private-b.m3u8', label: 'Viet HD' },
    ],
  };
  const input = { ...initial, rows: [channel] };
  const saved = await (await editor(input)).json();
  assert.equal(saved.revision, 1);
  assert.ok(!JSON.stringify(saved).includes('private-'));
  assert.equal((await editor(input)).status, 409);
  const stream = async () =>
    (await (await call(feedUrl + '/stream/tv/pf-tv-football-test.json')).json())
      .streams;
  assert.deepEqual(
    (await stream()).map((s) => s.url),
    channel.links.map((l) => l.value),
  );
  const listing = await (
    await call(feedUrl + '/catalog/tv/pf-football.json')
  ).json();
  assert.equal(listing.metas[0].name, 'Match');
  assert.equal(listing.cacheMaxAge, 0);
  saved.rows[0].links.reverse();
  saved.rows[0].links[1].value = 'https://example.org/private-c.m3u8';
  const swap = await (await editor(saved)).json();
  assert.deepEqual(
    (await stream()).map((s) => s.url),
    [channel.links[1].value, 'https://example.org/private-c.m3u8'],
  );
  swap.rows[0].enabled = false;
  const off = await (await editor(swap)).json();
  assert.deepEqual(await stream(), []);
  off.rows[0].enabled = true;
  off.rows[0].links[0].value = 'https://127.0.0.1/path';
  assert.equal((await editor(off)).status, 400);
  assert.deepEqual(await stream(), []);
  off.rows[0].links[0].value = '';
  off.rows.push({
    id: 'extra',
    name: 'Test',
    group: 'addon',
    enabled: true,
    links: [{ value: 'stremio://sport.example/private-key/manifest.json' }],
    live: 'sport-main',
    includeGroups:['F1'],
    type: 'sport',
    origins: ['https://cdn.example'],
  });
  const active = await (await editor(off)).json();
  assert.equal((await hub()).sports.sources[0].name, 'Test');
  assert.ok(!JSON.stringify(active).includes('private-key'));
  assert.deepEqual(active.rows[1].includeGroups,['F1']);
  const updated=await (await call(feedUrl + '/manifest.json')).json();
  assert(!JSON.stringify(updated).includes('private-key'));
  assert.deepEqual(updated.catalogs.map(c=>c.id),original.catalogs.map(c=>c.id));
  assert(updated.catalogs.find(c=>c.id==='pf-sports-now').extra[0].options.includes('Nguồn · Test'));
  const ownerToken = token;
  token = '';
  const { formatter, sortCriteria } = JSON.parse(
    await readFile('studio/resources/templates/debrid-starter.json', 'utf8'),
  ).config;
  const created = await call('/api/v1/user', 'POST', {
    config: { formatter, sortCriteria, presets: [], services: [] },
    password: 'Test-1!' + password,
  });
  const data = await created.json();
  assert.ok(
    created.ok,
    'create ' + created.status + ' ' + (data.error?.message ?? ''),
  );
  const { uuid, encryptedPassword } = data.data;
  assert.ok(uuid && encryptedPassword);
  const root = '/stremio/' + uuid + '/' + encryptedPassword;
  const manifest = await call(root + '/manifest.json');
  assert.ok(manifest.ok, 'manifest ' + manifest.status);
  const initialManifest=await manifest.json();
  assert.ok(initialManifest.id);
  assert.equal(initialManifest.resources.filter(r=>(r.name||r)==='catalog').length,1);
  assert(initialManifest.resources.includes('catalog'));
  assert.deepEqual(initialManifest.catalogs.map(c=>c.id),updated.catalogs.map(c=>c.id));
  t.diagnostic('First install with no external add-ons contains '+initialManifest.catalogs.length+' catalogs');
  assert.match(manifest.headers.get('cache-control'), /no-store/);
  const headers = {
    authorization:
      'Basic ' + Buffer.from(uuid + ':Test-1!' + password).toString('base64'),
  };
  const choose=(enabled,origin=base)=>call('/api/v1/linked-accounts/personal','POST',{enabled},{...headers,origin});
  assert.equal((await choose(true,'https://other.invalid')).status,403);
  assert.equal((await (await choose()).json()).data.enabled,true);
  const translation = async translate => (await (await call('/api/v1/linked-accounts/personal','POST',{translate},headers)).json()).data;
  assert.equal((await translation()).aiProvider,'Gemini');
  assert.equal((await translation()).translate,false);
  assert.equal((await translation(true)).translate,true);
  const openProfile=()=>call('/api/v1/linked-accounts/personal','POST',{initialise:true},headers);
  assert.equal((await choose(false)).status,200);
  assert.equal((await (await openProfile()).json()).data.enabled,false);
  assert.equal((await (await call(root+'/manifest.json')).json()).catalogs.length,0);
  assert.equal((await translation()).translate,false);
  const savedProfile=await call('/api/v1/profiles','POST',{uuid,password:'Test-1!'+password,label:'Studio owner'});
  assert.ok(savedProfile.ok);
  const profileId=(await savedProfile.json()).data.profile.id;
  assert.ok((await call('/api/v1/profiles/'+profileId,'PATCH',{alias:'studio-owner'})).ok);
  await stop();
  // Reproduce an earlier installation without a persisted selection.
  const sqlite=new DatabaseSync(join(dir,'fresh.db'));
  sqlite.exec("DELETE FROM HubConnection WHERE kind='embedded-profile'");
  sqlite.close();
  await start();
  // No browser cookie is sent on an actual Stremio installation.
  cookie='';
  const deployed=await (await call(root+'/manifest.json')).json();
  assert.equal(deployed.catalogs.length,updated.catalogs.length);
  const indirect=await fetch(base+'/stremio/u/studio-owner/manifest.json');
  assert.deepEqual((await indirect.json()).catalogs,deployed.catalogs);
  const primary=await (await call(root+'/batch/uhd/manifest.json')).json();
  assert.deepEqual(primary.catalogs,deployed.catalogs);
  const companion=await (await call(root+'/batch/fhd/manifest.json')).json();
  assert.deepEqual(companion.catalogs,[]);
  assert(!(await openProfile()).ok);
  await login();
  token='';
  const selected=(await (await openProfile()).json()).data;
  assert.deepEqual(selected.catalogs.map(c=>c.id),updated.catalogs.map(c=>c.id));
  const remember=await call('/api/v1/user/session','POST',{remember:true},headers);
  assert.ok(remember.ok);
  const configCookie=remember.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  const fromSession=await call('/api/v1/linked-accounts/personal','POST',{initialise:true},{cookie:cookie+'; '+configCookie});
  assert.equal((await fromSession.json()).data.enabled,true);
  assert.equal((await choose(true)).status,200);
  const builtIn=await (await call(root+'/manifest.json')).json();
  assert.equal(builtIn.catalogs.filter(c=>c.id==='pf-sports-now').length,1);
  assert(!JSON.stringify(builtIn).includes(ownerToken));
  assert.ok((await (await call(root+'/catalog/movie/pf-saved.json')).json()).metas.some(m=>m.id===films[0].id));
  const live=(await (await call(root+'/catalog/tv/pf-sports-now.json')).json()).metas;
  assert.equal(live[0].name,'Match');
  const requested='/tv/'+live[0].id+'.json';
  assert.equal((await (await call(root+'/meta'+requested)).json()).meta.name,'Match');
  assert.equal((await (await call(root+'/stream'+requested)).json()).streams.length,2);
  const auto = await call(
    '/api/v1/linked-accounts/sync',
    'POST',
    null,
    headers,
  );
  assert.equal(auto.status, 200);
  assert.deepEqual((await auto.json()).data, []);
  assert.equal(
    (
      await call('/api/v1/linked-accounts/fake/feed', 'POST', null, {
        ...headers,
        origin: 'https://other.invalid',
      })
    ).status,
    403,
  );
  const fixture = await call('/api/v1/user','POST',{
    config:{formatter, sortCriteria:{global:[{key:'resolution',direction:'desc'}]},
      preferredResolutions:['2160p','1080p','720p'], services:[], hideErrors:true,
      presets:['fast','slow','subs'].map(name=>({type:'custom',instanceId:name,enabled:true,
        options:{name,manifestUrl:mockUrl+'/'+name+'/manifest.json',timeout:5000}}))},
    password:'Test-2!'+password,
  });
  const fixtureBody = await fixture.json();
  assert.ok(fixture.ok, JSON.stringify(fixtureBody.error));
  const f = fixtureBody.data;
  const access = '/stremio/'+f.uuid+'/'+f.encryptedPassword;
  const groups = ['uhd','uhd2','fhd','fhd2','hd','more'];
  const manifests=await Promise.all(groups.map(async b=>(await call(access+'/batch/'+b+'/manifest.json')).json()));
  assert.equal(new Set(manifests.map(m=>m.id)).size,6,JSON.stringify(manifests));
  assert.ok(manifests.slice(1).every(m=>m.resources.length===1 && m.resources[0].name==='stream'),JSON.stringify(manifests));
  assert.ok(manifests[0].resources.some(r=>r.name==='subtitles'));
  assert(!manifests[0].catalogs.some(c=>c.id.startsWith('pf-')));
  const subs=await (await call(access+'/batch/uhd/subtitles/movie/test-1.json')).json();
  assert.deepEqual(subs.subtitles.map(s=>s.lang),['vie','eng'],JSON.stringify({counts,subs}));
  assert.equal(counts.subs,2);
  await wait(2300); // expire the manifest and its stale replay window
  holdManifest = true;
  const lookupStart=performance.now();
  const pages=groups.map(async b=>{
    const result=await call(access+'/batch/'+b+'/stream/movie/test-1.json');
    assert.equal(result.status,200);
    return (await result.json()).streams;
  });
  const first=await pages[2];
  assert.equal(first[0]?.url,'https://example.org/1080p.mkv',JSON.stringify({counts,first}));
  t.diagnostic('First FHD from a cold cache with slow manifest after '+Math.round(performance.now()-lookupStart)+' ms');
  assert.equal(delayedManifests,1);
  assert.equal(counts.slow,0);
  const tracks = await (await call(access+'/batch/uhd/subtitles/series/test%3A1%3A1.json')).json();
  assert.deepEqual(tracks.subtitles.map(s=>s.lang),['vie','eng']);
  assert.equal(counts.slow,0, 'subtitle lookup should finish before the stalled manifest');
  holdManifest = false;
  gate.resolve();
  const all=(await Promise.all(pages)).flat();
  assert.deepEqual(all.map(item=>item.url),['https://example.org/2160p.mkv','https://example.org/1080p.mkv','https://example.org/720p.mkv']);
  assert.equal(counts.fast,1);
  assert.equal(counts.slow,1);
  assert.equal((await call(access+'/batch/unknown/manifest.json')).status,404);
  const episode=async n=>(await (await call(access+'/batch/uhd/stream/series/test%3A1%3A'+n+'.json')).json()).streams;
  await Promise.all([episode(1),episode(2),episode(1)]);
  assert.equal(counts.fast,3);
  assert.equal(counts.slow,3);
  token = ownerToken;
  assert.equal((await linked(base + root + '/manifest.json')).status, 400);
  assert.ok(!JSON.stringify(await hub()).includes(encryptedPassword));
  assert.equal((await call('/configure?page=sports')).headers.get('location'),'/stremio/configure');
  const filtered=await call(root+'/catalog/tv/pf-sports-now/genre='+encodeURIComponent('Kênh riêng')+'.json');
  assert.equal((await filtered.json()).metas[0].name,'Match');
  await stop();
  await start();
  await login();
  assert.ok(token === ownerToken);
  assert.equal((await stream())[0].url, channel.links[1].value);
  assert.equal((await stream())[0].name, 'Match · Viet HD');
  assert.equal((await editor({ ...active, rows: [] })).status, 200);
  assert.deepEqual(await stream(), []);
  assert.deepEqual((await profile()).genres, ['Drama']);
  assert.ok((await profile()).saved.includes(films[0].id));
  assert.ok(!(await hub()).connections.includes('studio'));
  assert.equal((await (await choose()).json()).data.enabled,true);
  assert.equal((await choose(false)).status,200);
  await stop();
  await start();
  await login();
  assert.equal((await (await openProfile()).json()).data.enabled,false);
  assert.equal((await (await call(root+'/manifest.json')).json()).catalogs.length,0);
  assert.equal(await readFile(old, 'utf8'), 'untouched');
});
