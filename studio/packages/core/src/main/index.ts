import { config as appConfig } from '../config/index.js';
import {
  Addon,
  Manifest,
  StrictManifestResource,
  UserData,
} from '../db/index.js';
import { Cache, createLogger, IdParser, userScopeKey } from '../utils/index.js';
import { playbackDebrid } from '../utils/debrid-profile.js';
import { withVariantSelector } from '../variants/runtime.js';
import Proxifier from '../streams/proxifier.js';
import StreamLimiter from '../streams/limiter.js';
import {
  StreamFetcher as Fetcher,
  StreamFilterer as Filterer,
  StreamSorter as Sorter,
  StreamDeduplicator as Deduplicator,
  StreamPrecomputer as Precomputer,
  StreamContext,
} from '../streams/index.js';
import type { AIOStreamsContext, AIOStreamsOptions } from './types.js';
import {
  applyPresets,
  assignPublicIps,
  fetchManifests,
  buildResources,
} from './setup.js';
import {
  resolvePlaybackSinks,
  type ResolvedPlaybackSink,
} from '../watch-state/handoff/index.js';
import { getCatalog as _getCatalog } from './catalog.js';
import {
  getStreams as _getStreams,
  getMeta as _getMeta,
  getMetaCandidates,
  getAddonsForResource,
  canUseTmdb,
  getSubtitles as _getSubtitles,
  getAddonCatalog as _getAddonCatalog,
} from './resources.js';

const logger = createLogger('core');

export class AIOStreams {
  private ctx: AIOStreamsContext;

  constructor(userData: UserData, options?: AIOStreamsOptions) {
    userData = playbackDebrid(userData);
    const filterer = new Filterer(userData);
    const precomputer = new Precomputer(userData);
    this.ctx = {
      userData,
      options,
      manifestUrl: withVariantSelector(
        `${appConfig.bootstrap.baseUrl}/stremio/${userData.uuid}/${userData.encryptedPassword}`,
        '/manifest.json',
        userData.activeVariants,
        userData.variantSelectorLocation
      ),
      manifests: {},
      supportedResources: {},
      finalResources: [],
      finalCatalogs: [],
      finalAddonCatalogs: [],
      isInitialised: false,
      addons: [],
      proxifier: new Proxifier(userData),
      limiter: new StreamLimiter(userData),
      filterer,
      precomputer,
      fetcher: new Fetcher(userData, filterer, precomputer),
      deduplicator: new Deduplicator(userData),
      sorter: new Sorter(userData),
      streamContext: null,
      addonInitialisationErrors: [],
    };
  }

  public async initialise(resource?: 'stream' | 'subtitles' | 'meta' | 'catalog'): Promise<AIOStreams> {
    if (this.ctx.isInitialised) return this;
    await this.prepare(resource);
    return this.discover();
  }

  private async prepare(resource?: 'stream' | 'subtitles' | 'meta' | 'catalog') {
    await applyPresets(this.ctx);
    if (resource) {
      // A slow subtitle-only manifest must not hold up playback, or vice versa.
      this.ctx.addons = this.ctx.addons.filter(a =>
        !a.resources?.length || a.resources.includes(resource));
    }
    await assignPublicIps(this.ctx);
  }

  private async discover() {
    await fetchManifests(this.ctx);
    buildResources(this.ctx);
    this.ctx.isInitialised = true;
    return this;
  }

  private checkInitialised() {
    if (!this.ctx.isInitialised) {
      throw new Error(
        'AIOStreams is not initialised. Call initialise() first.'
      );
    }
  }

  public async getStreams(
    id: string,
    type: string,
    preCaching: boolean = false
  ) {
    return _getStreams(this.ctx, id, type, preCaching);
  }

  /** Start each provider as soon as its own manifest is available. */
  public async streamProviders(type: string, id: string) {
    await this.prepare('stream');
    const { userData: user, addons } = this.ctx;
    // For fast merged and companion requests. Run eligible providers independently
    // without speculative playback, paid prefetch or cross-provider wait rules.
    // Complete requests still honour conditional groups and preloading.
    if (!addons.length) return [this.discover()];

    return addons.map(async addon => {
      const engine = new AIOStreams({
        ...user,
        groups: undefined,
        preloadStreams: undefined,
        precacheNextEpisode: false,
        dynamicAddonFetching: { enabled: false },
      }, { ...this.ctx.options, streamPartition: addon.instanceId });
      engine.ctx.addons = [addon];
      await engine.discover();
      if (engine.ctx.addonInitialisationErrors.length) throw Error('Provider unavailable');
      if (getAddonsForResource(engine.ctx, 'stream', type, id).length) return engine;
      // A TMDB-only provider can still serve an IMDb title. Actual mapping
      // happens in getStreams after metadata has confirmed the ID.
      return canUseTmdb(engine.ctx, type, id) ? engine : null;
    });
  }

  public async rankStreams(streams: import('../db/schemas.js').ParsedStream[]) {
    const context = this.ctx.streamContext;
    if (!context) throw Error('Missing stream context');
    const unique = await this.ctx.deduplicator.deduplicate(streams);
    return this.ctx.sorter.sort(unique, context);
  }

  public limitStreams(streams: import('../db/schemas.js').ParsedStream[]) {
    return this.ctx.limiter.limit(streams);
  }

  public async getCatalog(type: string, id: string, extras?: string) {
    return _getCatalog(this.ctx, type, id, extras);
  }

  public async getMeta(type: string, id: string) {
    return _getMeta(this.ctx, type, id);
  }

  // Start the subtitle deadline before manifest discovery. A slow stream-only
  // addon with unknown resource types cannot delay an available native track.
  public async progressiveSubtitles(type: string, id: string, extras?: string, complete=false, onReady?: Parameters<typeof _getSubtitles>[6]) {
    await this.prepare('subtitles');
    return _getSubtitles(this.ctx, type, id, extras, async addon => {
      const ctx: AIOStreamsContext = {
        ...this.ctx, addons: [addon], addonInitialisationErrors: [],
        manifests: {}, supportedResources: {}, finalResources: [],
        finalCatalogs: [], finalAddonCatalogs: [],
      };
      await fetchManifests(ctx);
      if (ctx.addonInitialisationErrors.length) throw Error('Provider unavailable');
      buildResources(ctx);
      return getAddonsForResource(ctx, 'subtitles', type, id).length > 0;
    },complete,onReady);
  }

  public async getSubtitles(type: string, id: string, extras?: string) {
    return _getSubtitles(this.ctx, type, id, extras);
  }

  public async getAddonCatalog(type: string, id: string) {
    return _getAddonCatalog(this.ctx, type, id);
  }

  public getStreamContext(): StreamContext | null {
    return this.ctx.streamContext;
  }

  public getUserData(): UserData {
    return this.ctx.userData;
  }

  public getResources(): StrictManifestResource[] {
    this.checkInitialised();
    return this.ctx.finalResources;
  }

  /** Whether any addon in this configuration could answer a meta request. */
  public canGetMeta(type: string, id: string): boolean {
    this.checkInitialised();
    return getMetaCandidates(this.ctx, type, id).length > 0;
  }

  public getCatalogs(exclude?: (url:string,type:string,id:string,name:string)=>boolean): Manifest['catalogs'] {
    this.checkInitialised();
    if(!exclude)return this.ctx.finalCatalogs;
    return this.ctx.finalCatalogs.filter(c=>{
      const addon=this.ctx.addons.find(a=>a.instanceId && c.id.startsWith(a.instanceId+'.'));
      return !addon?.instanceId || !exclude(addon.manifestUrl,c.type,c.id.slice(addon.instanceId.length+1),c.name);
    });
  }

  /** A catalog an addon declares, whether or not this configuration lists it. */
  public findAddonCatalog(
    type: string,
    id: string
  ): Manifest['catalogs'][number] | undefined {
    this.checkInitialised();
    const instanceId = id.split('.', 1)[0];
    const catalog = this.ctx.manifests[instanceId]?.catalogs?.find(
      (c) => `${instanceId}.${c.id}` === id && c.type === type
    );
    return catalog ? { ...catalog, id } : undefined;
  }

  /** An addon's catalogs answer the `date` extra with each channel's programmes. */
  public isEpgProvider(): boolean {
    this.checkInitialised();
    return Object.values(this.ctx.manifests).some(
      (manifest) => manifest?.behaviorHints?.epgProvider === true
    );
  }

  /** The longest catch-up an addon declares for its channels. */
  public catchupDays(): number {
    this.checkInitialised();
    return Math.max(
      0,
      ...Object.values(this.ctx.manifests).map(
        (manifest) => manifest?.behaviorHints?.catchupDays ?? 0
      )
    );
  }

  public getAddonCatalogs(): Manifest['addonCatalogs'] {
    this.checkInitialised();
    return this.ctx.finalAddonCatalogs;
  }

  public getAddon(instanceId: string): Addon | undefined {
    return this.ctx.addons.find((a) => a.instanceId === instanceId);
  }

  public getPlaybackSinks(): ResolvedPlaybackSink[] {
    this.checkInitialised();
    return resolvePlaybackSinks(this.ctx);
  }

  /** Addons whose manifest failed to load. */
  public getFailedAddons(): Addon[] {
    return this.ctx.addonInitialisationErrors.flatMap(({ addon }) =>
      'preset' in addon ? [addon] : []
    );
  }

  public async shouldStopAutoPlay(type: string, id: string) {
    if (
      !this.ctx.userData.areYouStillThere?.enabled ||
      !this.ctx.userData.uuid ||
      type !== 'series'
    ) {
      return false;
    }
    logger.debug({ type, id }, 'checking if autoplay should be stopped');
    let disableAutoplay = false;
    const cfg = this.ctx.userData.areYouStillThere;
    const threshold = cfg.episodesBeforeCheck ?? 3;
    const cooldownMs = (cfg.cooldownMinutes ?? 60) * 60 * 1000;
    const cache = Cache.getInstance<string, { count: number; lastAt: number }>(
      'ays',
      10000,
      appConfig.bootstrap.redisUri ? undefined : 'sql'
    );
    const parsed = IdParser.parse(id, type);
    const baseSeriesKey = parsed
      ? `${parsed.type}:${parsed.value}`
      : id.split(':')[0] || id;
    const key = `${userScopeKey(this.ctx.userData)}:${baseSeriesKey}`;
    logger.trace({ key }, 'formed ays cache key');
    const now = Date.now();
    const prev = (await cache.get(key)) || { count: 0, lastAt: 0 };
    const withinWindow = now - prev.lastAt <= cooldownMs;
    const nextCount = withinWindow ? prev.count + 1 : 1;
    if (nextCount >= threshold) {
      disableAutoplay = true;
      await cache.set(
        key,
        { count: 0, lastAt: now },
        Math.ceil(cooldownMs / 1000)
      );
    } else {
      await cache.set(
        key,
        { count: nextCount, lastAt: now },
        Math.ceil(cooldownMs / 1000)
      );
    }
    logger.debug(
      { disableAutoplay, count: nextCount, withinWindow },
      'autoplay disable check result'
    );
    return disableAutoplay;
  }
}
