import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync, closeSync, openSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { buildServer } from '../apps/api/server.js';
import { loadConfig } from '../apps/api/config.js';
import { LiveLibrary } from '../packages/metadata/live-library.js';
import { TmdbClient } from '../packages/metadata/tmdb.js';
import { mockTmdb } from './helpers/tmdb.js';
import { vietnamDate } from '../packages/recommendation/airing.js';
import { inReleaseWindow } from '../packages/recommendation/dates.js';
import { CATALOGS } from '../packages/recommendation/catalogs.js';

const directory = mkdtempSync(join(tmpdir(), 'pf-test-'));
const databaseUrl = 'file:' + join(directory, 'feed.db');
const config = loadConfig({ PUBLIC_BASE_URL: 'https://feed.example', LOG_LEVEL: 'silent', DEMO_MODE: 'true' });
let db: PrismaClient;
let app: Awaited<ReturnType<typeof buildServer>>;
let token = '';
let otherToken = '';
let userId = '';
const authorization = () => ({ authorization: 'Bearer ' + token });
const catalog = (id = 'recommended', type = 'movie', extra = '') => '/' + token + '/catalog/' + type + '/pf-' + id + extra + '.json';

before(async () => {
  closeSync(openSync(join(directory, 'feed.db'), 'a'));
  const migrate = spawnSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: databaseUrl }, encoding: 'utf8',
  });
  assert.equal(migrate.status, 0, migrate.stderr);
  db = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  // Offline, injected metadata: transport tests do not depend on an external service.
  app = await buildServer(db, config, async title => ({ id: title.id, type: title.type, name: title.name }));
});
after(async () => { await app?.close(); await db?.$disconnect(); rmSync(directory, { recursive: true, force: true }); });

test('health, onboarding assets, unconfigured manifest and CORS work', async () => {
  assert.equal((await app.inject('/health')).json().status, 'ok');
  assert.equal((await app.inject('/configure')).statusCode, 200);
  assert.match((await app.inject('/assets/configure.js')).body, /api\/profiles/);
  const response = await app.inject('/manifest.json');
  const manifest = response.json();
  assert.equal(manifest.catalogs.length, 26);
  assert.equal(manifest.behaviorHints.configurationRequired, true);
  assert.equal(response.headers['access-control-allow-origin'], '*');
  assert(!manifest.resources.includes('stream'));
});

test('create two isolated profiles and store only a token hash', async () => {
  const a = await app.inject({ method: 'POST', url: '/api/profiles', payload: { genres: ['Sci-Fi'], favorites: ['tt0816692'] } });
  assert.equal(a.statusCode, 201, a.body);
  const data = a.json(); token = data.token; userId = data.profile.id;
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(data.manifestUrl, 'https://feed.example/' + token + '/manifest.json');
  assert.match(data.installUrl, /^stremio:\/\//);
  const b = await app.inject({ method: 'POST', url: '/api/profiles', payload: { genres: ['Comedy', 'Romance'], favorites: ['tt0108778'] } });
  assert.equal(b.statusCode, 201, b.body); otherToken = b.json().token;
  assert.notEqual(token, otherToken);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  assert.notEqual(user.tokenHash, token); assert.equal(user.tokenHash.length, 64);
  assert.equal((await app.inject('/' + token + '/manifest.json')).json().behaviorHints.configurationRequired, false);
  assert.equal((await app.inject({ url: '/api/profile', headers: authorization() })).json().profile.id, userId);
});

test('every catalog serves valid IMDb previews for both types', async () => {
  for (const type of ['movie', 'series']) for (const { id } of CATALOGS) {
    const filters: Record<string, string> = { languages: 'Tiếng Anh', origins: 'Nhật Bản', library: 'Đã xem' };
    if ((id === 'languages' && type === 'series') || (['tv-shows','gameshow'].includes(id) && type === 'movie')) continue;
    const filter = filters[id] ? '/' + new URLSearchParams({ genre: filters[id] }) : '';
    const response = await app.inject(catalog(id, type, filter));
    assert.equal(response.statusCode, 200, response.body);
    const { metas } = response.json();
    if (['recommended', 'because', 'genres', 'gems', 'top'].includes(id)) assert(metas.length > 0, type + ':' + id);
    if (['trending', 'new30', 'new60', 'new90', 'anime-new'].includes(id)) assert.equal(metas.length, 0, 'Demo must not pretend to serve live releases');
    for (const meta of metas) { assert.match(meta.id, /^tt\d+$/); assert.equal(meta.type, type); assert(meta.name); assert.match(meta.poster, /^https:/); }
    assert.match(response.headers['cache-control'] as string, /no-store/);
  }
});

test('profiles return different recommendations and pagination does not repeat titles', async () => {
  const a = (await app.inject(catalog())).json().metas;
  const b = (await app.inject('/' + otherToken + '/catalog/movie/pf-recommended.json')).json().metas;
  assert.notDeepEqual(a.slice(0, 5).map((t: { id: string }) => t.id), b.slice(0, 5).map((t: { id: string }) => t.id));
  const second = (await app.inject(catalog('recommended', 'movie', '/skip=100'))).json().metas;
  assert.equal(second.length, 0); assert(second.every((t: { id: string }) => !a.some((x: { id: string }) => x.id === t.id)));
  assert.deepEqual((await app.inject(catalog('recommended', 'movie', '/skip=9999'))).json().metas, []);
  assert.equal((await app.inject(catalog('recommended', 'movie', '/skip=-1'))).statusCode, 400);
});

test('dislike invalidates cache and does not change another profile', async () => {
  const before = (await app.inject('/' + otherToken + '/catalog/movie/pf-recommended.json')).json();
  const first = (await app.inject(catalog())).json().metas[0].id;
  const response = await app.inject({ method:'POST', url:'/api/interactions', headers:authorization(), payload:{ mediaId:first, kind:'dislike' } });
  assert.equal(response.statusCode, 200, response.body);
  assert(!(await app.inject(catalog())).json().metas.some((t: { id: string }) => t.id === first));
  assert.deepEqual((await app.inject('/' + otherToken + '/catalog/movie/pf-recommended.json')).json(), before);
});

test('editing preferences updates ranking; manual watched and clear are persistent signals', async () => {
  const changed = await app.inject({ method:'PUT', url:'/api/profile', headers:authorization(), payload:{ genres:['Animation'], favorites:['tt0910970'] } });
  assert.equal(changed.statusCode, 200, changed.body);
  const genres = (await app.inject(catalog('genres'))).json().metas;
  assert(genres.length > 0);
  assert(!genres.some((t: { id: string }) => t.id === 'tt0910970'));
  assert.equal((await app.inject({ method:'POST', url:'/api/interactions', headers:authorization(), payload:{ mediaId:'tt0266543', kind:'watched' } })).statusCode, 200);
  assert((await app.inject({ url:'/api/profile', headers:authorization() })).json().profile.watched.includes('tt0266543'));
  await app.inject({ method:'POST', url:'/api/interactions', headers:authorization(), payload:{ mediaId:'tt0266543', kind:'clear' } });
  assert(!(await app.inject({ url:'/api/profile', headers:authorization() })).json().profile.watched.includes('tt0266543'));
});

test('unknown tokens, IDs, types and invalid bodies are rejected', async () => {
  assert.equal((await app.inject('/' + 'x'.repeat(43) + '/manifest.json')).statusCode, 401);
  assert.equal((await app.inject('/api/profile')).statusCode, 401);
  assert.equal((await app.inject(catalog('unknown'))).statusCode, 404);
  assert.equal((await app.inject(catalog('recommended', 'stream'))).statusCode, 404);
  for (const payload of [{ genres:['unknown'], favorites:[] }, { genres:[], favorites:['tt999'] }, { genres:[], favorites:[] }, { genres:['Drama'], favorites:[], unexpected:'value' }]) {
    assert.equal((await app.inject({ method:'POST', url:'/api/profiles', remoteAddress:'127.0.0.2', payload })).statusCode, 400);
  }
});

test('metadata uses the SDK bridge and does not serve streams', async () => {
  const response = await app.inject('/' + token + '/meta/movie/tt0816692.json');
  assert.equal(response.statusCode, 200, response.body); assert.equal(response.json().meta.id, 'tt0816692');
  assert.equal((await app.inject('/' + token + '/stream/movie/tt0816692.json')).statusCode, 404);
});

test('profile survives closing the server and reopening the same database', async () => {
  const expected = (await app.inject({ url:'/api/profile', headers:authorization() })).json();
  await app.close(); await db.$disconnect();
  db = new PrismaClient({ datasources:{ db:{ url:databaseUrl } } });
  app = await buildServer(db, config);
  assert.deepEqual((await app.inject({ url:'/api/profile', headers:authorization() })).json(), expected);
});

test('registration invitation is enforced when configured', async () => {
  const locked = await buildServer(db, { ...config, registrationKey:'invitation-test' });
  try {
    const payload = { genres:['Drama'], favorites:[] };
    assert.equal((await locked.inject({ method:'POST', url:'/api/profiles', payload })).statusCode, 403);
    const created=await locked.inject({ method:'POST', url:'/api/profiles', payload:{...payload,registrationKey:'invitation-test'} });
    assert.equal(created.statusCode,201);assert(!JSON.stringify(created.json().profile).includes('invitation-test'));
    const stored=await db.preference.findUniqueOrThrow({where:{userId:created.json().profile.id}});assert(!stored.feed.includes('invitation-test'));
  } finally { await locked.close(); }
});


test('live TMDB catalog flow accepts searched IMDb IDs, persists feed preferences and updates profile-specific anime recommendations', async () => {
  const clock=new Date();
  const source=new LiveLibrary(new TmdbClient({token:'test-private-token'},undefined,mockTmdb([],clock)),undefined,()=>clock);
  const live=await buildServer(db,config,async t=>({id:t.id,type:t.type,name:t.name}),source);
  try {
    const library=(await live.inject('/api/library')).json();assert.equal(library.demo,false);assert.equal(library.source,'tmdb');
    assert(library.catalogs.some((c:{id:string})=>c.id==='anime-new'));
    const search=(await live.inject('/api/search?q=anime&region=US')).json();assert.equal(search.titles.length,2);
    const created=await live.inject({method:'POST',url:'/api/profiles',payload:{genres:['Animation'],favorites:['tt1000001'],region:'US',platforms:['netflix','disney'],preferredOrigins:['JP'],preferAnime:true}});
    assert.equal(created.statusCode,201,created.body);
    const {token:liveToken,profile}=created.json();assert.equal(profile.region,'US');assert.deepEqual(profile.preferredOrigins,['JP']);
    const header={authorization:'Bearer '+liveToken};
    const saved=(await live.inject({url:'/api/favorites',headers:header})).json();assert.equal(saved.titles[0].id,'tt1000001');
    for(const type of ['movie','series']) for(const id of ['trending','new30','new60','new90','anime','anime-new','korean','chinese','japanese']) {
      const response=await live.inject('/'+liveToken+'/catalog/'+type+'/pf-'+id+'.json');assert.equal(response.statusCode,200,response.body);
      const metas=response.json().metas;assert(metas.length>0,type+id);
      assert(!metas.some((m:{id:string})=>m.id==='tt1000001'));
      if (id === 'trending') {
        const platforms = metas.map((m: { description: string }) => m.description.includes('Có trên: Netflix') ? 'Netflix' : 'Disney Plus');
        const firstDisney = platforms.indexOf('Disney Plus');
        assert(firstDisney > 0);
        assert(!platforms.slice(firstDisney).includes('Netflix'));
      }
      if(id==='new30') assert(metas.every((m:{description:string})=>inReleaseWindow(m.description.slice(0,10),0,29,vietnamDate(clock))));
      if(id==='anime-new') assert(metas.every((m:{description:string})=>inReleaseWindow(m.description.slice(0,10),0,89,vietnamDate(clock))));
    }
    const seriesView = (id: string, genre: string) => '/' + liveToken + '/catalog/series/pf-' + id + '/' + new URLSearchParams({ genre }) + '.json';
    const episodes = (await live.inject('/' + liveToken + '/catalog/series/pf-anime-episodes.json')).json().metas;
    assert.match(episodes.find((meta: { id: string }) => meta.id === 'tt1000031')?.description ?? '', /Tập 3, mùa 2/);
    const next = (await live.inject(seriesView('anime', 'Sắp phát sóng'))).json().metas;
    assert.match(next.find((meta: { id: string }) => meta.id === 'tt1000031')?.description ?? '', /Dự kiến phát sóng/);
    const recentSeason = (await live.inject(seriesView('recent', 'Trong 30 ngày'))).json().metas;
    assert.match(recentSeason.find((meta: { id: string }) => meta.id === 'tt1000031')?.description ?? '', /Mùa mới/);
    const disneyOnly = (await live.inject(seriesView('trending', 'Disney+'))).json().metas;
    assert(disneyOnly.length > 0 && disneyOnly.every((meta: { description: string }) => meta.description.includes('Có trên: Disney Plus')));
    assert.equal((await live.inject(seriesView('trending', 'Prime Video'))).statusCode, 400);
    const english = (await live.inject('/' + liveToken + '/catalog/movie/pf-languages/' + new URLSearchParams({ genre: 'Tiếng Anh' }) + '.json')).json().metas;
    assert.deepEqual(english.map((meta: { id: string }) => meta.id), ['tt1000005']);
    const first=(await live.inject('/'+liveToken+'/catalog/movie/pf-anime.json')).json().metas[0].id;
    assert.equal((await live.inject({method:'POST',url:'/api/interactions',headers:header,payload:{mediaId:first,kind:'dislike'}})).statusCode,200);
    assert(!(await live.inject('/'+liveToken+'/catalog/movie/pf-anime.json')).json().metas.some((m:{id:string})=>m.id===first));
    const changed=await live.inject({method:'PUT',url:'/api/profile',headers:header,payload:{genres:['Animation'],favorites:['tt1000001'],region:'VN',preferredLanguages:['en'],homeExtras:['regional-movies']}});
    assert.equal(changed.statusCode,200,changed.body);assert.deepEqual(changed.json().profile.platforms,['netflix','disney']);
    assert.deepEqual(changed.json().profile.preferredLanguages,['en']);
    const installed = (await live.inject('/' + liveToken + '/manifest.json')).json();
    assert(installed.catalogs.some((row: { id: string; type: string }) => row.id === 'pf-lang-en' && row.type === 'movie'));
    assert.deepEqual((await live.inject('/'+liveToken+'/catalog/movie/pf-trending.json')).json().metas,[]);
    assert.equal((await live.inject('/api/search?q=x')).statusCode,400);
    assert.equal((await live.inject('/api/search?q=anime&region=XX')).statusCode,400);
  } finally { await live.close(); }
});

test('missing TMDB credentials are visible and never silently enable fixture recommendations',async()=>{
  const unconfigured=await buildServer(db,{...config,demoMode:false});
  try {
    assert.equal((await unconfigured.inject('/api/library')).json().source,'unconfigured');
    assert.equal((await unconfigured.inject('/health')).json().feedReady,false);
    const response=await unconfigured.inject('/'+token+'/catalog/movie/pf-recommended.json');assert.equal(response.statusCode,503);
  } finally { await unconfigured.close(); }
});

test('repeated parallel Home loads behind one IP have their own catalog budget', async () => {
  const isolated = await buildServer(db, config);
  try {
    const manifest = (await isolated.inject('/' + token + '/manifest.json')).json();
    const home = manifest.catalogs.filter((c: { extra: { isRequired?: boolean }[] }) => c.extra.every(e => !e.isRequired));
    let requests = 0;
    while (requests < 165) {
      const responses = await Promise.all(home.map((c: { type: string; id: string }) =>
        isolated.inject('/' + token + '/catalog/' + c.type + '/' + c.id + '.json')));
      assert(responses.every(r => r.statusCode === 200 && Array.isArray(r.json().metas)));
      requests += responses.length;
    }
    const other = await isolated.inject('/' + otherToken + '/catalog/movie/pf-recommended.json');
    assert.equal(other.statusCode, 200);
    assert(Number(other.headers['x-ratelimit-remaining']) >= 358);
    assert.equal((await isolated.inject('/health')).statusCode, 200);
  } finally { await isolated.close(); }
});

test('optional hub exposes only configured channel groups and authenticated playback', async () => {
  const channel = { id: 'pf-tv-official', name: 'Official test', group: 'f1' as const, url: 'https://example.com/live.m3u8' };
  const hub = await buildServer(db, { ...config, hubProfileId: userId, channels: [channel] });
  try {
    const manifest = (await hub.inject('/' + token + '/manifest.json')).json();
    assert(manifest.types.includes('tv'));
    assert(manifest.catalogs.some((c: { id: string }) => c.id === 'pf-f1'));
    assert(!manifest.catalogs.some((c: { id: string }) => c.id === 'pf-live'));
    const tv = '/' + token;
    assert.equal((await hub.inject(tv + '/catalog/tv/pf-f1.json')).json().metas[0].id, channel.id);
    assert.equal((await hub.inject(tv + '/meta/tv/' + channel.id + '.json')).json().meta.name, channel.name);
    assert.equal((await hub.inject(tv + '/stream/tv/' + channel.id + '.json')).json().streams[0].url, channel.url);
    assert.equal((await hub.inject('/' + 'x'.repeat(43) + '/stream/tv/' + channel.id + '.json')).statusCode, 401);
    assert.equal((await hub.inject('/api/hub')).statusCode, 401);
    assert.equal((await hub.inject({ url: '/api/hub', headers: authorization() })).json().f1Count, 1);
    assert(!(await hub.inject('/' + otherToken + '/manifest.json')).json().types.includes('tv'));
    assert.equal((await hub.inject('/' + otherToken + '/stream/tv/' + channel.id + '.json')).statusCode, 404);
    assert.equal((await hub.inject({ url: '/api/hub', headers: { authorization: 'Bearer ' + otherToken } })).json().f1Count, 0);
  } finally { await hub.close(); }
});

test('performance dashboard is authenticated and exposes aggregate diagnostics without credentials',async()=>{
  assert.equal((await app.inject('/api/performance')).statusCode,401);
  assert.equal((await app.inject(catalog())).statusCode,200);
  const response=await app.inject({url:'/api/performance',headers:authorization()});
  assert.equal(response.statusCode,200);
  const data=response.json();assert.equal(data.build,'personal-hub-fast-v3');assert(data.memory.rssMb>0);
  assert(data.latency['catalog.home']?.count>0);
  assert(!response.body.includes(token));
  assert.equal((await app.inject('/health')).json().version,'0.7.1');
});

test('hub rules require owner, persist across restart, reject stale edits and hide private URLs',async()=>{
  const hubConfig={...config, hubProfileId:userId, sportsManifest:'https://sports.example/private/manifest.json',
    sources:[{id:'first',name:'Cinema',timeoutMs:5000,tier:1,manifest:'https://addon.example/private/manifest.json'}]};
  const instance=await buildServer(db,hubConfig);
  const read={url:'/api/hub',headers:authorization()};
  const get=await instance.inject(read);
  assert(!get.body.includes('private'));
  const {rules,revision}=get.json();
  const put={method:'PUT' as const,url:'/api/hub/rules',headers:authorization(),payload:{rules:{...rules,limit:8},revision}};
  const stranger={authorization:'Bearer '+otherToken};
  try {
    assert.equal((await instance.inject({...put,headers:stranger})).statusCode,403);
    assert.equal((await instance.inject({url:'/api/hub/sports',headers:stranger})).statusCode,404);
    const manifest=(await instance.inject('/'+token+'/manifest.json')).json();
    assert(manifest.catalogs.some((row:any)=>row.id==='pf-sports-now'));
    assert(!(await instance.inject('/'+otherToken+'/manifest.json')).body.includes('pf-sports'));
    assert.equal((await instance.inject(put)).statusCode,200);
    assert.equal((await instance.inject(put)).statusCode,409);
  } finally {await instance.close();}
  const restarted=await buildServer(db,hubConfig);
  try {assert.equal((await restarted.inject(read)).json().rules.limit,8);} finally {await restarted.close();}
});

test('only the owner can link approved manifests, restore encrypted links and remove them',async()=>{
  const options={...config,hubProfileId:userId,streamConfigure:'https://aio.example/configure'};
  const hub=await buildServer(db,options);
  const link={method:'PUT' as const,url:'/api/hub/connection',headers:authorization()};
  const stremverse={kind:'stremverse',manifest:'https://stremverse1.alwaysdata.net/manifest.json'};
  const formulio={kind:'formulio',manifest:'https://formulio.hayd.uk/private-123/manifest.json'};
  const sports={kind:'sports',manifest:'stremio://sports.highfly.to/private-123/manifest.json'};
  const aio={kind:'aio',manifest:'https://aio.example/stremio/private-123/manifest.json'};
  const get={url:'/api/hub',headers:authorization()};
  try {
    assert.equal((await hub.inject({...link,headers:{authorization:'Bearer '+otherToken},payload:sports})).statusCode,403);
    for (const payload of [{...sports,kind:'formulio'},{...formulio,kind:'stremverse'},{...aio,kind:'sports'},{...sports,kind:'aio'},{...sports,manifest:'https://sports.highfly.to/manifest.json'},
      {...sports,manifest:'https://sports.highfly.to.example/private-123/manifest.json'},{kind:'sports'}]) {
      const response=await hub.inject({...link,payload});
      assert.equal(response.statusCode,400);
      assert(!response.body.includes('private-123'));
    }
    for (const payload of [sports,aio,formulio,stremverse]) assert.equal((await hub.inject({...link,payload})).statusCode,200);
    const rows=await db.hubConnection.findMany({where:{userId}});
    assert.equal(rows.length,4);
    assert(rows.every(row=>!Buffer.from(row.ciphertext,'base64').toString().includes('private-123')));
    assert(!(await hub.inject(get)).body.includes('private-123'));
    assert(!(await hub.inject('/'+otherToken+'/manifest.json')).body.includes('pf-sports-now'));
  } finally {await hub.close();}
  const restarted=await buildServer(db,options);
  try {
    const manifest='/'+token+'/manifest.json';
    assert((await restarted.inject(manifest)).body.includes('pf-sports-now'));
    assert.deepEqual((await restarted.inject(get)).json().connections.sort(),['aio','formulio','sports','stremverse']);
    for (const kind of ['aio','formulio','sports','stremverse']) {
      assert.equal((await restarted.inject({...link,payload:{kind,manifest:null}})).statusCode,200);
    }
    assert(!(await restarted.inject(manifest)).body.includes('pf-sports-now'));
    assert.equal((await restarted.inject(get)).json().streamEnabled,false);
    assert.equal(await db.hubConnection.count({where:{userId}}),0);
  } finally {await restarted.close();}
});

test('owner series bypasses TMDB and shares prefetched results with Stremio without leaking activity',async()=>{
  const original=global.fetch;
  let lookups=0, resolves=0;
  const id='tt1234999';
  const video=id+':1:1';
  global.fetch=async input=>{
    const url=new URL(String(input));
    if (url.host==='v3-cinemeta.strem.io') return Response.json({meta:{id,name:'Series',type:'series',videos:[{id:video,released:'2017-01-01'}]}});
    if (url.host!=='aio.example') throw Error('Unexpected host');
    lookups++;
    return Response.json({streams:[{url:'https://media.example/episode',name:'1080p'}]});
  };
  const hub=await buildServer(db,{...config,hubProfileId:userId,streamManifest:'https://aio.example/private/manifest.json'},undefined,{
    mode:'fixtures',resolve:async()=>{resolves++;return undefined;},search:async()=>[],
    candidates:async()=>({titles:[],source:'fixtures',revision:'test'}),
  });
  try {
    const headers=authorization();
    const {rules,revision}=(await hub.inject({url:'/api/hub',headers})).json();
    assert.equal((await hub.inject({url:'/api/hub/rules',method:'PUT',headers,payload:{revision,rules:{...rules,prefetch:true}}})).statusCode,200);
    const response=await hub.inject('/'+token+'/meta/series/'+id+'.json');
    assert.equal(response.json().meta.videos[0].id,video);
    assert.match(String(response.headers['server-timing']),/meta;dur=/);
    assert.equal(resolves,0);
    for (let i=0;i<100 && !lookups;i++) await new Promise(resolve=>setTimeout(resolve,5));
    assert.equal(lookups,1);
    const stream='/stream/series/'+video+'.json';
    assert.equal((await hub.inject('/'+otherToken+stream)).statusCode,404);
    const result=await hub.inject('/'+token+stream);
    assert.equal(result.json().streams.length,1);
    assert.match(String(result.headers['server-timing']),/lookup;dur=/);
    assert.equal(lookups,1);
    const diagnostics=await hub.inject({url:'/api/performance',headers});
    assert.equal(diagnostics.json().latency['lookup.series'].count,1);
    assert.equal(diagnostics.json().stream.providers['aio.series'].count,2);
    assert(!diagnostics.body.includes(id));
    assert(!diagnostics.body.includes('private'));
  } finally {global.fetch=original;await hub.close();}
});

test('Sports Streams catalog, genre, meta and playback share the verified HLS event',async()=>{
  const original=global.fetch;
  let probes=0;
  global.fetch=async input=>{
    const url=new URL(String(input));
    if (url.pathname.endsWith('/manifest.json')) return Response.json({catalogs:[{type:'sport',id:'sports_live'}]});
    if (url.pathname.includes('/catalog/')) return Response.json({metas:[
      {id:'streamed:race',name:'Formula 1 Grand Prix',releaseInfo:'LIVE',description:'LIVE NOW'},
      {id:'leaf:sports',name:'Sports TV',releaseInfo:'LIVE',description:'Live IPTV Recording LIVE NOW'},
    ]});
    if (url.pathname.includes('/stream/')) return Response.json({streams:[{url:'https://sports.example/video.m3u8'}]});
    if (url.pathname.endsWith('.m3u8')) return new Response('#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:'+(++probes)+'\n#EXTINF:1,\n'+probes+'.ts');
    return new Response(new Uint8Array([0x47,0x01,0x02]));
  };
  const hub=await buildServer(db,{...config,hubProfileId:userId,sportsManifest:'https://sports.example/abc/manifest.json'});
  try {
    const base='/'+token;
    const catalog=base+'/catalog/tv/pf-sports-now/';
    const {metas}= (await hub.inject(catalog+'genre=F1.json')).json();
    assert.equal(metas.length,1);
    assert.deepEqual((await hub.inject(catalog+'genre='+encodeURIComponent('Bóng đá')+'.json')).json().metas,[]);
    const suffix='/tv/'+metas[0].id+'.json';
    assert.equal((await hub.inject(base+'/meta'+suffix)).json().meta.name,'Formula 1 Grand Prix');
    assert.equal(probes,0);
    assert.equal((await hub.inject(base+'/stream'+suffix)).json().streams.length,1);
    assert.equal(probes,2);
  } finally {global.fetch=original;await hub.close();}
});

test('a slow movie provider does not hold a title already shown on Home or repeat the source search',async()=>{
  const original=global.fetch;
  const id='tt8763432';
  const {profile}=(await app.inject({url:'/api/profile',headers:authorization()})).json();
  const {feedPreferences}=await import('../packages/shared/preferences.js');
  const {MetadataStore}=await import('../packages/metadata/store.js');
  const {TITLES}=await import('../packages/metadata/fixtures.js');
  const movie={...TITLES.find(t=>t.type==='movie')!,id,name:'Local'};
  await new MetadataStore(db).save(movie,feedPreferences(profile).region);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  let sources=0,details=0;
  global.fetch=async input=>{
    const url=new URL(String(input));
    if (url.host==='v3-cinemeta.strem.io') {
      details++;
      await gate;
      return Response.json({meta:{id,name:'Full detail',type:'movie'}});
    }
    if (url.host!=='aio.example') throw Error('Unexpected host');
    sources++;
    return Response.json({streams:[{url:'https://media.example/film'}]});
  };
  const hub=await buildServer(db,{...config,hubProfileId:userId,streamManifest:'https://aio.example/private/manifest.json'});
  let deadline:ReturnType<typeof setTimeout>|undefined;
  try {
    const headers=authorization();
    const {rules,revision}=(await hub.inject({url:'/api/hub',headers})).json();
    assert.equal((await hub.inject({url:'/api/hub/rules',method:'PUT',headers,payload:{revision,rules:{...rules,prefetch:true}}})).statusCode,200);
    const url='/'+token+'/meta/movie/'+id+'.json';
    const preview=await Promise.race([
      hub.inject(url),
      new Promise<never>((_,reject)=>{deadline=setTimeout(()=>reject(Error('Movie request stalled')),1800);}),
    ]);
    assert.equal(preview.json().meta.name,'Local');
    assert.equal(preview.json().cacheMaxAge,0);
    assert.equal(sources,1);
    release();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal((await hub.inject(url)).json().meta.name,'Full detail');
    assert.equal((await hub.inject('/'+token+'/stream/movie/'+id+'.json')).json().streams.length,1);
    assert.equal(details,1);
    assert.equal(sources,1);
  } finally {clearTimeout(deadline);release();global.fetch=original;await hub.close();}
});
