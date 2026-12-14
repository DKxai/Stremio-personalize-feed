import { TvdbClient } from '../../packages/metadata/tvdb.js';
import Fastify, { LogController, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { timingSafeEqual } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Config } from './config.js';
import { ProfileService } from './services/profiles.js';
import { TITLES } from '../../packages/metadata/fixtures.js';
import { GENRES, PLATFORMS, REGIONS, ORIGINS, LANGUAGES, HOME_EXTRAS, feedPreferences, type FeedPreferences } from '../../packages/shared/preferences.js';
import { LiveLibrary, FixtureLibrary, UnconfiguredLibrary, type LibrarySource } from '../../packages/metadata/live-library.js';
import { MetadataStore } from '../../packages/metadata/store.js';
import { TmdbClient } from '../../packages/metadata/tmdb.js';
import { CommunitySignals } from '../../packages/recommendation/community.js';
import { FeedService } from './services/feed.js';
import { HomeWarmer } from './services/home-warmer.js';
import { PerformanceMetrics, withPriority } from '../../packages/shared/performance.js';
import { StreamRouter, defaults, parseRules } from './services/sources.js';
import { EpisodePrefetch } from './services/episodes.js';
import { Connections, type Kind } from './services/connections.js';
import { sportsEditor, publicSportsFetch, type webSports } from './services/sports-web.js';
import { SportsPool, sportGroups } from './services/sports.js';
import { createCinemetaProvider, type MetadataProvider } from '../../packages/metadata/cinemeta.js';
import { createManifest } from '../addon/manifest.js';
import { createAddon } from '../addon/addon.js';
import { toMetaPreview } from '../../packages/metadata/mapper.js';
import type { CatalogId } from '../../packages/recommendation/catalogs.js';
import { parseCatalogQuery } from '../../packages/recommendation/catalog-query.js';
import { parseLibraryEvent, parsePlayerEvent } from '../../packages/shared/stremio-events.js';
import { CATALOGS, isCatalogId } from '../../packages/recommendation/catalogs.js';
import { catalogViews } from '../../packages/recommendation/views.js';
import type { Profile } from '../../packages/shared/types.js';
import { configureHtml } from './ui/configure.js';

const preferencesSchema = {
  type: 'object', additionalProperties: false, required: ['genres', 'favorites'],
  properties: {
    genres: { type: 'array', maxItems: 12, uniqueItems: true, items: { type: 'string', enum: GENRES } },
    favorites: { type: 'array', maxItems: 10, uniqueItems: true, items: { type: 'string', pattern: '^tt[0-9]{7,10}$' } },
    region: { type: 'string', enum: REGIONS },
    platforms: { type: 'array', minItems: 1, maxItems: 10, uniqueItems: true, items: { type: 'string', enum: PLATFORMS.map(p => p.id) } },
    preferredOrigins: { type: 'array', maxItems: 6, uniqueItems: true, items: { type: 'string', enum: ORIGINS } },
    preferredLanguages: { type: 'array', maxItems: LANGUAGES.length, uniqueItems: true, items: { type: 'string', enum: LANGUAGES.map(language => language.id) } },
    homeExtras: { type: 'array', maxItems: HOME_EXTRAS.length, uniqueItems: true, items: { type: 'string', enum: HOME_EXTRAS } },
    preferAnime: { type: 'boolean' }, syncLibrary: { type: 'boolean' }, syncPlayback: { type: 'boolean' },
  },
} as const;

function httpError(statusCode: number, message: string): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

function sameSecret(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function buildServer(db: PrismaClient, config: Config, providedMetadata?: MetadataProvider, libraryOverride?: LibrarySource, ownerToken?:string) {
  // URL paths contain Stremio capability tokens. Do not log requests, URLs, or bodies.
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel },
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 16_384,
    // Stremio season callbacks can contain 100 video IDs in a single path segment.
    routerOptions: { maxParamLength: 8192 },
    ajv: { customOptions: { removeAdditional: false } },
  });
  const profiles = new ProfileService(db);
  const store = new MetadataStore(db);
  const metrics=new PerformanceMetrics();
  const metadata = providedMetadata ?? createCinemetaProvider(fetch,store,metrics);
  const prefetch=new EpisodePrefetch(metrics);
  const tmdb=!libraryOverride && (config.tmdbToken || config.tmdbApiKey) ? new TmdbClient({ token: config.tmdbToken, apiKey: config.tmdbApiKey }, store, fetch, metrics) : undefined;
  const library = libraryOverride || (tmdb
    ? new LiveLibrary(tmdb, store, undefined, config.tvdbKey ? new TvdbClient(config.tvdbKey, config.tvdbPin) : undefined)
    : config.demoMode ? new FixtureLibrary() : new UnconfiguredLibrary());
  const feed = new FeedService(library, new CommunitySignals(db), Date.now, store, metrics, Boolean(tmdb && config.homeWarm!==false));
  const warmer=new HomeWarmer(feed,id=>profiles.findById(id),metadata,metrics,config.hubProfileId,Boolean(tmdb && config.homeWarm!==false));
  const router = (manifest=config.streamManifest) => {
    // Only a validated Studio identity may be routed to our own listener.
    const local = config.studio && manifest ? 'http://127.0.0.1:'+config.port+new URL(manifest).pathname : manifest;
    return new StreamRouter(config.sources ?? [],local,config.streamTimeoutMs,fetch,metrics,config.studio);
  };
  let streams = router();
  let custom:ReturnType<typeof webSports>|undefined;
  const makeSports=(primary?:string)=>{
    const main=custom?.primaryEnabled===false ? undefined : primary;
    const extra=custom?.sources??config.sportsSources;
    return main || extra?.length ? new SportsPool(main,custom?.origins??config.sportsOrigins,extra,
      config.studio ? publicSportsFetch : fetch,Date.now,undefined,Boolean(config.studio),custom?.primaryGroups) : undefined;
  };
  let sports=makeSports(config.sportsManifest);
  if(config.studio)config.isAggregatedSport=(url,type,id,name)=>sports?.covers(url,type,id,name)??false;
  const frameSource = config.streamConfigure ? new URL(config.streamConfigure).origin : '';
  const connections = new Connections(db,frameSource,links=>{
    const sportLink = links.sports ?? config.sportsManifest;
    sports = makeSports(sportLink);
    streams = router(config.studio ? undefined : links.aio);
  });
  // Replace the old stream cache on save. Already running lookups finish on their old router.
  if(config.studio)config.invalidateStudio=()=>{streams=router();};
  const settings = async (userId:string) => {
    const row = await db.hubSettings.findUnique({where:{userId}});
    return { revision:row?.revision ?? 0, rules:row ? parseRules(JSON.parse(row.rules)) : {...defaults,dedupe:Boolean(config.sources?.length)} };
  };
  let channels = config.channels ?? [];
  let channelById = new Map(channels.map(channel => [channel.id, channel]));
  if(config.studio && ownerToken && config.hubProfileId) {
    await connections.load(config.hubProfileId,ownerToken);
    config.editSports=await sportsEditor(db,config,ownerToken,value=>{
      custom=value;
      channels=value.channels;
      channelById=new Map(channels.map(channel=>[channel.id,channel]));
      sports=makeSports(connections.links.sports??config.sportsManifest);
    });
  }
  const ownsHub = (profile: Profile) => Boolean(config.hubProfileId && profile.id === config.hubProfileId);
  const configuredManifest = (profile: Profile) => {
    const manifest = createManifest(true, profile);
    if (!ownsHub(profile)) return manifest;
    // Keep the first movie shelves distinct from their series counterparts,
    // including on clients indexing a shelf by id or by display name alone.
    if (config.studio) {
      const rows = manifest.catalogs as Array<{type:string;id:string;name:string;extra?: Array<{isRequired?:boolean}>}>;
      const onHome = (row: typeof rows[number]) => !row.extra?.some(e => e.isRequired);
      const featured = ['pf-recommended','pf-recent','pf-trending','pf-cinema','pf-animation'];
      const priority = (row: typeof rows[number]) => {
        if (!onHome(row)) return 20;
        const pos = featured.indexOf(row.id);
        return pos < 0 ? 10 : pos * 2 + Number(row.type !== 'movie');
      };
      rows.sort((a,b) => priority(a) - priority(b));
      for (const row of rows) {
        if (row.type === 'series' && row.id === 'pf-animation') row.name = 'Phim bộ · ' + row.name;
        if (row.type !== 'movie' || !onHome(row)) continue;
        row.id = 'pf-movie-' + row.id.slice(3);
        row.name = 'Phim lẻ · ' + row.name;
      }
    }
    const resources = manifest.resources;
    const catalogs = manifest.catalogs as unknown as Array<Record<string, unknown>>;
    if (streams.enabled || config.studio) resources.push({ name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt'] });
    if (channels.length || sports || config.studio) {
      (manifest.types as string[]).push('tv');
      for (const name of ['meta', 'stream']) {
        const resource = resources.find(r => typeof r !== 'string' && r.name === name);
        if (resource && typeof resource !== 'string') { resource.types.push('tv'); resource.idPrefixes.push('pf-tv-'); }
        else resources.push({ name, types: ['tv'], idPrefixes: ['pf-tv-'] });
      }
      if (sports || config.studio) {
        for (const [id,name] of [['pf-sports-now','Live Sport'],['pf-sports-replay','Replay']]) {
          catalogs.push({type:'tv',id,name,extra:[{name:'genre',options:config.studio?[...sportGroups,...(sports?.filters()??[]),...(id==='pf-sports-now'?['Kênh riêng']:[])]:sportGroups,isRequired:false},{name:'skip',isRequired:false}]});
        }
      }
      for (const [group, name] of [['f1', 'F1 · Kênh truyền hình'], ['football', 'Bóng đá · Kênh truyền hình'], ['live', 'Thể thao · Kênh khác']]) {
        if (!config.studio && channels.some(channel => channel.group === group)) catalogs.push({ type: 'tv', id: 'pf-' + group, name, extra: [{ name: 'skip', isRequired: false }] });
      }
    }
    return manifest;
  };
  await store.prune();
  const maintenance = setInterval(() => { void store.prune().catch(() => app.log.error('Cache maintenance failed')); }, 1_800_000);
  maintenance.unref();
  app.addHook('onReady',async()=>warmer.start());
  app.addHook('onClose', async () => {clearInterval(maintenance);tmdb?.close();await warmer.close();await feed.close();});
  const validateFavorites = async (ids: string[], region: string) => {
    const resolved = await withPriority('interactive',()=>Promise.all(ids.map(id => library.resolve(id, undefined, region))));
    if (resolved.some(t => !t)) throw httpError(400, 'Không tìm thấy IMDb ID trong nguồn metadata.');
    return Object.fromEntries(resolved.filter(Boolean).map(t => [t!.id, t!.type]));
  };
  await app.register(cors, { origin: '*', methods: ['GET', 'POST', 'PUT', 'OPTIONS'] });
  await app.register(rateLimit, { max: 150, timeWindow: '1 minute' });
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://images.metahub.space https://image.tmdb.org https://www.themoviedb.org; connect-src 'self'; frame-src " + (frameSource || "'none'") + "; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  });
  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const status = error.statusCode ?? 500;
    // Log stable classifications only, not errors that may embed a token or database URL.
    if (status >= 500) app.log.error({ route: request.routeOptions.url, status }, 'Request failed');
    reply.code(status).send({ error: status >= 500 ? 'Service temporarily unavailable' : error.message });
  });

  const authenticate = async (authorization?: string): Promise<Profile> => {
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
    const profile = await profiles.find(token);
    if (!profile) throw httpError(401, 'Invalid profile token');
    if (ownsHub(profile)) await connections.load(profile.id,token);
    return profile;
  };
  const fromPath = async (token: string) => {
    const profile = await profiles.find(token);
    if (!profile) throw httpError(401, 'Invalid profile token');
    if (ownsHub(profile)) await connections.load(profile.id,token);
    return profile;
  };
  const links = (token: string) => ({
    manifestUrl: `${config.publicBaseUrl}/${token}/manifest.json`,
    installUrl: `${config.publicBaseUrl.replace(/^https?:/, 'stremio:')}/${token}/manifest.json`,
  });

  app.get('/health', async () => {
    await db.$queryRaw`SELECT 1`;
    return { status: 'ok', version: '0.7.0', studio:Boolean(config.studio), build: config.studio ? 'studio-rd-v10.1' : 'personal-hub-sports-v2', sportsEditor:Boolean(config.editSports), metadata: library.mode, feedReady: library.mode === 'tmdb', storage: config.storageMode };
  });
  app.get('/', async (_request, reply) => reply.redirect('/configure'));
  app.get('/configure', async (_request, reply) => reply.type('text/html').send(configureHtml));
  app.get('/:token/configure', async (_request, reply) => reply.type('text/html').send(configureHtml));
  app.get('/assets/configure.js', async (_request, reply) => reply.type('application/javascript').send(configureScript));
  app.get('/assets/style.css', async (_request, reply) => reply.type('text/css').send(configureStyle));
  app.get('/api/library', async () => ({
    genres: GENRES,
    titles: library.mode === 'fixtures' ? TITLES.map(({ id, type, name, year, genres }) => ({ id, type, name, year, genres })) : [],
    catalogs: CATALOGS, catalogViews: catalogViews(), languages: LANGUAGES.map(({ id, name }) => ({ id, name })), platforms: PLATFORMS.map(({ id, name }) => ({ id, name })), regions: REGIONS, origins: ORIGINS, defaults: feedPreferences(),
    studio:Boolean(config.studio), demo: library.mode === 'fixtures', source: library.mode, storage: config.storageMode, invitationRequired: Boolean(config.registrationKey),
  }));
  app.post<{ Body: { genres: string[]; favorites: string[]; watched?: string[]; registrationKey?: string } & Partial<FeedPreferences> }>('/api/profiles', {
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
    schema: { body: { ...preferencesSchema, properties: { ...preferencesSchema.properties, watched: { type: 'array', maxItems: 50, uniqueItems: true, items: { type: 'string', pattern: '^tt[0-9]{7,10}$' } }, registrationKey: { type: 'string', maxLength: 256 } } } },
  }, async (request, reply) => {
    if (config.studio && !config.registrationKey) throw httpError(403,'Use the Studio owner session');
    if (config.registrationKey && !sameSecret(request.body.registrationKey ?? '', config.registrationKey)) throw httpError(403, 'Invalid invitation code');
    const { genres, favorites } = request.body;
    if (!genres.length && !favorites.length && !request.body.watched?.length) throw httpError(400, 'Choose a genre, favorite or watched title');
    const prefs = feedPreferences(request.body);
    const watched = request.body.watched ?? [];
    const types = await validateFavorites([...new Set([...favorites, ...watched])], prefs.region);
    const { token, profile } = await profiles.create(genres, favorites, prefs, watched, types);
    warmer.touch(profile);return reply.code(201).send({ token, profile, ...links(token) });
  });
  app.get('/api/profile', async request => ({ profile: await authenticate(request.headers.authorization) }));
  app.get('/api/performance',async request=>{
    const profile=await authenticate(request.headers.authorization);
    if(config.hubProfileId && !ownsHub(profile)) throw httpError(403,'Owner only');
    const memory=process.memoryUsage();const cpu=process.cpuUsage();
    return {build:config.studio?'studio-rd-v10.1':'personal-hub-sports-v2',uptimeSeconds:Math.round(process.uptime()),memory:{rssMb:Math.round(memory.rss/1048576),heapMb:Math.round(memory.heapUsed/1048576)},cpuSeconds:Math.round((cpu.user+cpu.system)/1e6),tmdb:tmdb?.stats(),stream:streams.stats(),warmer:warmer.stats(),...metrics.snapshot()};
  });
  app.put<{Body:{revision:number;rules:unknown}}>('/api/hub/rules', async request=>{
    const profile = await authenticate(request.headers.authorization);
    if (!ownsHub(profile)) throw httpError(403,'Owner only');
    const revision = request.body?.revision;
    if (!Number.isSafeInteger(revision) || revision<0) throw httpError(400,'Invalid revision');
    const rules = JSON.stringify(parseRules(request.body.rules));
    const userId = profile.id;
    const conflict = () => httpError(409,'Cấu hình đã thay đổi. Tải lại trang trước khi lưu.');
    if (revision===0) {
      try { await db.hubSettings.create({data:{userId,rules}}); }
      catch (error) {
        if ((error as {code?:string}).code==='P2002') throw conflict();
        throw error;
      }
    } else {
      const updated = await db.hubSettings.updateMany({where:{userId,revision},data:{rules,revision:{increment:1}}});
      if (!updated.count) throw conflict();
    }
    return {revision:revision+1};
  });
  app.put<{Body:{kind:Kind;manifest:string|null}}>('/api/hub/connection',async request=>{
    const profile=await authenticate(request.headers.authorization);
    if (!ownsHub(profile)) throw httpError(403,'Owner only');
    const {kind,manifest} = request.body ?? {};
    if (kind!=='sports' && (config.studio || kind!=='aio')) throw httpError(400,'Invalid provider');
    await connections.update(profile.id,request.headers.authorization!.slice(7),kind,manifest);
    return {saved:manifest!==null};
  });
  const liveChannels=()=>channels.map(({id,name,poster,group})=>({id,name,poster,type:'tv',description:'Kênh · '+(group==='f1'?'F1':group==='football'?'Bóng đá':'Khác')}));
  app.get('/api/hub/sports',async request=>{
    const profile = await authenticate(request.headers.authorization);
    const source=sports;
    if (!ownsHub(profile) || (!source && !channels.length)) throw httpError(404,'Sports not configured');
    const [live,replays] = await Promise.all([source?.directory(false)??[],source?.directory(true)??[]]);
    return { ...(source?.stats()??{sources:[],blockedHosts:[]}), live:[...live.map(e=>source!.preview(e)),...liveChannels()], replays:replays.map(e=>source!.preview(e)) };
  });
  app.get('/api/hub', async request => {
    const profile = await authenticate(request.headers.authorization);
    if (!ownsHub(profile)) return { streamEnabled: false, channelCount: 0, f1Count: 0 };
    return { owner:true, studio:Boolean(config.studio), connections:Object.keys(connections.links).filter(k=>k==='sports' || (!config.studio && k==='aio')), providers:streams.list(), ...await settings(profile.id), sports:sports?.stats(),
      streamEnabled: streams.enabled, configureUrl: config.streamConfigure, channelCount: channels.length, f1Count: channels.filter(c => c.group === 'f1').length };
  });
  app.put<{ Body: { genres: string[]; favorites: string[] } & Partial<FeedPreferences> }>('/api/profile', {
    schema: { body: preferencesSchema },
  }, async request => {
    const profile = await authenticate(request.headers.authorization);
    const { genres, favorites } = request.body;
    if (!genres.length && !favorites.length && !profile.watched.length && !profile.started?.length && !profile.likes.length && !profile.saved?.length) throw httpError(400, 'Choose at least one genre or favorite');
    const prefs = feedPreferences({ ...profile, ...request.body });
    const types = await validateFavorites(favorites, prefs.region);
    await profiles.update(profile.id, genres, favorites, prefs, types);
    const updated=await authenticate(request.headers.authorization); warmer.touch(updated); return { profile: updated };
  });
  app.post<{ Body: { mediaId: string; kind: 'like' | 'dislike' | 'watched' | 'unwatched' | 'unlike' | 'undislike' | 'save' | 'unsave' | 'clear' } }>('/api/interactions', {
    schema: { body: {
      type: 'object', required: ['mediaId', 'kind'], additionalProperties: false,
      properties: {
        mediaId: { type: 'string', pattern: '^tt[0-9]{7,10}$' },
        kind: { type: 'string', enum: ['like', 'dislike', 'watched', 'unwatched', 'unlike', 'undislike', 'save', 'unsave', 'clear'] },
      },
    } },
  }, async request => {
    const profile = await authenticate(request.headers.authorization);
    const types = await validateFavorites([request.body.mediaId], feedPreferences(profile).region);
    const type = types[request.body.mediaId]!;
    if (request.body.kind === 'save' || request.body.kind === 'unsave') await profiles.libraryEvent(profile.id, type, request.body.mediaId, { action: request.body.kind === 'save' ? 'libraryAdd' : 'libraryRemove', videoIds: [] }, 'manual');
    else await profiles.interact(profile.id, request.body.mediaId, request.body.kind, type);
    const updated=await authenticate(request.headers.authorization); warmer.touch(updated); return { profile: updated };
  });

  app.get<{ Querystring: { q: string; region?: string } }>('/api/search', {
    config: { rateLimit: { max: 15, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', required: ['q'], additionalProperties: false, properties: {
      q: { type: 'string', minLength: 2, maxLength: 80 }, region: { type: 'string', enum: REGIONS },
    } } },
  }, async request => ({ titles: await withPriority('interactive',()=>library.search(request.query.q, request.query.region || 'US')) }));
  app.get('/api/favorites', async request => {
    const profile = await authenticate(request.headers.authorization);
    return { titles: (await Promise.all(profile.favorites.map(id => library.resolve(id, undefined, feedPreferences(profile).region)))).filter(Boolean) };
  });

  app.get('/manifest.json', async () => createManifest(false));
  app.get<{ Params: { token: string } }>('/:token/manifest.json', async request => {
    const profile=await fromPath(request.params.token);
    warmer.touch(profile);
    if(ownsHub(profile) && config.homeWarm!==false && !config.demoMode) sports?.warm();
    return configuredManifest(profile);
  });
  // Use the raw extra segment: Fastify has already percent-decoded params,
  // which would turn encoded ampersands/plus signs in film names into delimiters.
  const rawExtra = (request: FastifyRequest) => request.raw.url?.split('?')[0]?.split('/').at(-1)?.slice(0, -5);
  type CatalogParams = { token: string; type: string; id: string; extra?: string };
  const catalogHandler = async (params: CatalogParams) => {
    const profile = await fromPath(params.token);
    const source=sports;
    if ((source || config.studio) && ownsHub(profile) && params.type==='tv' && ['pf-sports-now','pf-sports-replay'].includes(params.id)) {
      const query = parseCatalogQuery(params.extra);
      const byProvider=config.studio && query.genre && source?.filters().includes(query.genre) ? query.genre.slice('Nguồn · '.length) : undefined;
      const manualOnly=config.studio && query.genre==='Kênh riêng';
      if (query.search || (query.genre && !byProvider && !manualOnly && !sportGroups.includes(query.genre))) throw httpError(400,'Invalid sport');
      const replay=params.id==='pf-sports-replay';
      const events = manualOnly ? [] : await source?.directory(replay,byProvider?undefined:query.genre,byProvider)??[];
      const visible = events.filter(e=>byProvider?source!.preview(e).providers.includes(byProvider):!query.genre || e.group===query.genre);
      const entries = visible.slice(query.skip,query.skip+30).map(e=>source!.preview(e));
      const manual = config.studio && !replay ? liveChannels().filter(c=>manualOnly || !query.genre || c.description.endsWith(' · '+query.genre)) : [];
      return {metas:[...entries,...manual.slice(Math.max(0,query.skip-visible.length))].slice(0,30),cacheMaxAge:0};
    }
    if (ownsHub(profile) && params.type === 'tv' && ['pf-f1','pf-football','pf-live'].includes(params.id) && (channels.length || config.studio)) {
      const query = parseCatalogQuery(params.extra);
      return { metas: channels.filter(channel => 'pf-' + channel.group === params.id).slice(query.skip, query.skip + 30).map(({id,name,poster}) => ({ id,name,poster,type:'tv' })), cacheMaxAge: 0 };
    }
    if (config.studio && ownsHub(profile) && params.type === 'movie' && params.id.startsWith('pf-movie-')) {
      params = {...params, id: 'pf-' + params.id.slice('pf-movie-'.length)};
    }
    if ((params.type !== 'movie' && params.type !== 'series') || !params.id.startsWith('pf-') || (params.id !== 'pf-search' && !isCatalogId(params.id.slice(3)))) throw httpError(404, 'Catalog not found');
    const query = parseCatalogQuery(params.extra);
    if ((params.id === 'pf-search') !== Boolean(query.search)) throw httpError(400, 'Search requires the pf-search catalog and search query');
    if (query.genre && ['pf-saved','pf-watched','pf-search'].includes(params.id)) throw httpError(400, 'This catalog does not accept genre');
    // Avoid constructing and validating an SDK manifest for each parallel Home row.
    const id = params.id.slice(3) as CatalogId | 'search';
    warmer.touch(profile);
    const type=params.type;
    const priority=query.search || query.genre || query.skip>0 ? 'interactive' : 'home';
    const titles=await withPriority(priority,()=>feed.page(profile,type,id,query));
    return { metas: titles.map(toMetaPreview), cacheMaxAge: 0 };
  };
  const serveCatalog = async (request: FastifyRequest<{ Params: CatalogParams }>, reply: FastifyReply) => {
    const started = performance.now();
    let failed=true;
    try {
      const catalog = await catalogHandler({ ...request.params, extra: request.params.extra ? rawExtra(request) : undefined });
      failed=false;return catalog;
    } finally {
      const elapsed=performance.now()-started;
      const label=request.params.type==='tv'?'catalog.tv':request.params.extra?'catalog.filtered_or_scroll':'catalog.home';
      metrics.record(label,elapsed,failed);
      reply.header('Server-Timing', `catalog;dur=${elapsed.toFixed(1)}`);
    }
  };
  const catalogOptions = {
    config: { rateLimit: {
      max: 360, timeWindow: '1 minute',
      keyGenerator: (request: FastifyRequest) => {
        const { token } = request.params as CatalogParams;
        const profileId = profiles.cachedProfileId(token);
        return profileId ? 'profile/' + profileId : 'ip/' + request.ip;
      },
    } },
  };
  app.get<{ Params: CatalogParams }>('/:token/catalog/:type/:id.json', catalogOptions, serveCatalog);
  app.get<{ Params: CatalogParams }>('/:token/catalog/:type/:id/:extra.json', catalogOptions, serveCatalog);
  type EventParams = { token: string; type: string; id: string; extra: string };
  app.get<{ Params: EventParams }>('/:token/library/:type/:id/:extra.json', { exposeHeadRoute: false, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async request => {
    const { token, type, id, extra } = request.params;
    const profile = await fromPath(token);
    const event = parseLibraryEvent(type as 'movie' | 'series', id, rawExtra(request) ?? extra);
    if (feedPreferences(profile).syncLibrary) await profiles.libraryEvent(profile.id, type as 'movie' | 'series', id, event);
    return { success: true };
  });
  app.get<{ Params: EventParams }>('/:token/player/:type/:id/:extra.json', { exposeHeadRoute: false, config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, async request => {
    const { token, type, id, extra } = request.params;
    const profile = await fromPath(token);
    const event = parsePlayerEvent(type as 'movie' | 'series', id, rawExtra(request) ?? extra);
    if (feedPreferences(profile).syncPlayback && event.completed) await profiles.libraryEvent(profile.id, type as 'movie' | 'series', event.id, { action: 'watched', videoIds: [id] }, 'player');
    return { success: true };
  });
  if (config.hubProfileId || streams.enabled || channels.length || sports) app.get<{ Params: { token: string; type: string; id: string } }>('/:token/stream/:type/:id.json', async (request,reply) => {
    const start=performance.now();
    const { token, type, id } = request.params;
    const profile = await fromPath(token);
    if (!ownsHub(profile)) throw httpError(404, 'Stream not found');
    if (type === 'tv') {
      const channel = channelById.get(id);
      if (!channel && sports) return {streams:await sports.play(id),cacheMaxAge:0};
      return { streams: channel ? [channel.url,...(channel.backups??[])].map((url,i)=>({
        name:[channel.name,channel.labels?.[i] || (i?'Dự phòng '+i:'')].filter(Boolean).join(' · '),url
      })) : [],cacheMaxAge:0 };
    }
    if (type!=='movie' && type!=='series') return {streams:[]};
    const rules = (await settings(profile.id)).rules;
    const results = await streams.get(type,id,rules);
    const elapsed=performance.now()-start;
    metrics.record('lookup.'+type,elapsed);
    if (!results.length) metrics.increment('lookup.empty');
    reply.header('Server-Timing', 'lookup;dur='+elapsed.toFixed(1));
    return {streams:results,cacheMaxAge:0};
  });
  app.get<{ Params: { token: string; type: string; id: string } }>('/:token/meta/:type/:id.json', async (request,reply) => {
    const started=performance.now();
    const profile = await fromPath(request.params.token);
    const { type, id } = request.params;
    const source = sports;
    if ((source || config.studio) && ownsHub(profile) && type==='tv' && !channelById.has(id)) {
      const event = await source?.find(id);
      return {meta:event && source ? source.preview(event) : null,cacheMaxAge:0};
    }
    if (ownsHub(profile) && type === 'tv' && channelById.has(id)) {
      const channel = channelById.get(id)!;
      return { meta: { id, type: 'tv', name: channel.name, poster: channel.poster },cacheMaxAge:0 };
    }
    if ((type !== 'movie' && type !== 'series') || !/^tt[0-9]{7,10}$/.test(id)) throw httpError(404, 'Title not found');
    let success=false;
    try {
      // Cinemeta accepts the IMDb ID directly. Avoid a serial TMDB lookup and SDK manifest rebuild.
      // Overlap the opt-in source search with metadata, never with Home.
      if (type==='movie' && ownsHub(profile) && streams.enabled) {
        void prefetch.movie(streams,id,async()=>(await settings(profile.id)).rules);
      }
      const result = await withPriority('interactive',async()=>{
        if (type==='series' && metadata.series) return {meta:await metadata.series(id),cacheMaxAge:900};
        if (type==='movie' && metadata.movie) {
          const remote=metadata.movie(id);
          const local=store.title(id,type,feedPreferences(profile).region).catch(()=>undefined);
          // A poster already shown on Home has enough data to open the detail
          // page. Let slow Cinemeta finish populating the richer cache in RAM.
          let timer:ReturnType<typeof setTimeout>|undefined;
          const meta=await Promise.race([remote,new Promise<null>(resolve=>{
            timer=setTimeout(()=>resolve(null),350);
          })]).finally(()=>clearTimeout(timer));
          if (meta) return {meta,cacheMaxAge:3600};
          const title=await local;
          if (title?.type==='movie' && title.id===id && Array.isArray(title.genres)) {
            metrics.increment('movie.local_preview');
            return {meta:{...toMetaPreview(title),releaseInfo:String(title.year)},cacheMaxAge:0};
          }
          const late=await remote;
          if (late) return {meta:late,cacheMaxAge:3600};
        }
        return createAddon(profile,feed,metadata).get('meta',type,id);
      });
      if (!result.meta) return {meta:null,cacheMaxAge:0};
      success=true;
      if (type==='series' && ownsHub(profile) && streams.enabled && 'videos' in result.meta) {
        void prefetch.start(streams,result.meta,async()=>(await settings(profile.id)).rules,async()=>{
          const rows=await db.watchedVideo.findMany({where:{userId:profile.id,mediaId:id},select:{videoId:true}});
          return rows.map(row=>row.videoId);
        });
      }
      return result;
    } catch {return {meta:null,cacheMaxAge:0};}
    finally {
      const elapsed=performance.now()-started;
      metrics.record('meta',elapsed,!success);
      metrics.record('meta.'+type,elapsed,!success);
      reply.header('Server-Timing','meta;dur='+elapsed.toFixed(1));
    }
  });
  return app;
}

import { configureScript, configureStyle } from './ui/assets.js';
