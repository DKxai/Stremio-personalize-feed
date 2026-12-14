import type { DiscoverBatch, LibrarySource } from '../../../packages/metadata/live-library.js';
import type { Profile, MediaType, Title } from '../../../packages/shared/types.js';
import { feedPreferences } from '../../../packages/shared/preferences.js';
import { RecommendationEngine } from '../../../packages/recommendation/engine.js';
import { PAGE_SIZE, type CatalogId } from '../../../packages/recommendation/catalogs.js';
import type { CatalogQuery } from '../../../packages/recommendation/catalog-query.js';
import type { CommunitySignals } from '../../../packages/recommendation/community.js';
import { latestRelease, vietnamDate } from '../../../packages/recommendation/airing.js';
import { inReleaseWindow, releaseWindow } from '../../../packages/recommendation/dates.js';
import { animeThemes, catalogViews, selectCatalog } from '../../../packages/recommendation/views.js';
import { TtlCache } from '../../../packages/shared/cache.js';
import { UpstreamUnavailable } from '../../../packages/metadata/tmdb.js';
import { HomeSnapshots, homeKey, type HomeIdentity, type HomeSnapshot, type SnapshotStore } from './home-snapshot.js';
import { PerformanceMetrics, PriorityScope, currentPriority, withScope } from '../../../packages/shared/performance.js';

interface ProfileSignals {
  seeds: Title[];
  community: ReadonlyMap<string, number> | undefined;
}

const DISCOVERY_PAGE_SIZE = 30;
const rotatingHomeRows = new Set<CatalogId>(['recommended', 'because', 'gems', 'recent', 'anime', 'anime-season', 'lang-ko', 'lang-en', 'lang-ja', 'lang-zh']);

// Keep a strong match and surface a deeper suggestion within the first three posters.
// Only permute a fixed prefix so a refresh cannot move titles across page boundaries.
function homePreview(titles: Title[], count: number, turn: number, now: number): Title[] {
  const prefix = titles.slice(0, count);
  if (prefix.length < 2) return prefix;
  const split = Math.min(5, Math.ceil(prefix.length / 2));
  const near = prefix[turn % split]!;
  const deeper = prefix.slice(split);
  const today = vietnamDate(new Date(now));
  const fresh = deeper.filter(t => inReleaseWindow(latestRelease(t, today), 0, 89, today));
  const pick = fresh.length && turn % 2 === 0
    ? fresh[Math.floor(turn / 2) % fresh.length]!
    : deeper[turn % deeper.length]!;
  const lead = turn % 2 === 0 ? [near, pick] : [pick, near];
  return [...lead, ...prefix.filter(t => t !== near && t !== pick)];
}

interface DiscoveryList {
  titles: Title[];
  ids: Set<string>;
  nextPage: number;
  sourceOffset?: number;
  sourceOrder?: string;
  finished: boolean;
  revision: number;
  loading?: Promise<void>;
  loadingScope?: PriorityScope;
  preview?: { count: number; turn: number; refreshedAt: number };
  materializedAt?: number;
  lastPageAt?: number;
  firstCount?: number;
  persisted?: boolean;
  // A visible page is frozen at its original length even when lookahead extends the cursor.
  delivered?: Map<number,number>;
}

export class FeedService {
  private readonly discovery = new TtlCache<DiscoveryList>(64, 30 * 60_000);
  private revision = 0;
  private readonly engine = new RecommendationEngine();
  private readonly signals = new TtlCache<ProfileSignals>(100, 300_000);
  private readonly partialSignals = new Map<string, ProfileSignals>();
  private readonly loadingSignals = new Map<string, Promise<ProfileSignals>>();

  private readonly home?: HomeSnapshots;
  private readonly restoring = new Map<string,Promise<DiscoveryList>>();
  private readonly seedCache = new TtlCache<Title>(600,300_000);
  private lookahead?: Promise<void>;
  private lookaheadTimer?: ReturnType<typeof setTimeout>;
  private closed=false;
  private implicitLookaheadAt=0;
  private focus?: {key:string;state:DiscoveryList;target:number;load:()=>Promise<void>};
  constructor(readonly library: LibrarySource, private readonly community?: CommunitySignals, private readonly now: () => number = Date.now, store?: SnapshotStore, private readonly metrics = new PerformanceMetrics(), private readonly scrollPrefetch=false) {
    if(store && library.mode === 'tmdb') this.home = new HomeSnapshots(store,metrics,now);
  }
  async close() {
    this.closed=true;if(this.lookaheadTimer)clearTimeout(this.lookaheadTimer);
    await this.lookahead;await this.home?.close();
    await Promise.allSettled(this.loadingSignals.values());
  }
  private queueLookahead(key:string,state:DiscoveryList,target:number,load:()=>Promise<void>) {
    if(this.closed || !this.scrollPrefetch || this.library.mode!=='tmdb' || state.finished || state.titles.length>=target || target>1000) return;
    this.focus={key,state,target,load};
    if(this.lookahead || this.lookaheadTimer) return;
    this.lookaheadTimer=setTimeout(()=>{
      this.lookaheadTimer=undefined;
      const focus=this.focus;this.focus=undefined;
      if(!focus || this.closed || this.discovery.get(focus.key)!==focus.state) return;
      this.lookahead=withScope(new PriorityScope('background'),async()=>{
        const start=performance.now();let failed=false;
        try {
          for(let i=0;i<2 && !this.closed && !this.focus && !focus.state.finished && focus.state.titles.length<focus.target;i++) await focus.load();
          this.metrics.increment('discover.prefetch');
        } catch {failed=true;}
        finally {this.metrics.record('discover.prefetch',performance.now()-start,failed);}
      }).finally(()=>{
        this.lookahead=undefined;
        const next=this.focus;this.focus=undefined;
        if(next)this.queueLookahead(next.key,next.state,next.target,next.load);
      });
    },150);
    this.lookaheadTimer.unref();
  }
  async warm(profile:Profile,type:MediaType,catalog:CatalogId) {
    if(!this.home) return undefined;
    const identity={profile,type,catalog}; const key=homeKey(identity,this.now());
    const existing=this.discovery.get(key);
    if(existing?.loading || (existing?.lastPageAt!==undefined && this.now()-existing.lastPageAt<120_000)) return undefined;
    return this.page(profile,type,catalog,{skip:0});
  }
  private newList(snapshot?: HomeSnapshot): DiscoveryList {
    return { titles: snapshot ? [...snapshot.titles] : [], ids: new Set(snapshot?.titles.map(t=>t.id)), nextPage:snapshot?.nextPage??0, sourceOffset:snapshot?.sourceOffset, sourceOrder:snapshot?.sourceOrder, finished:snapshot?.finished??false, revision:++this.revision, materializedAt:snapshot?.generatedAt, firstCount:snapshot?Math.min(30,snapshot.titles.length):undefined, persisted:Boolean(snapshot) };
  }
  private async restore(key:string,identity:HomeIdentity) {
    const pending=this.restoring.get(key); if(pending) return pending;
    const task=(async()=>{
      const snapshot=await this.home!.read(identity);
      const state=this.discovery.get(key)??this.newList(snapshot);
      this.discovery.set(key,state); return state;
    })().finally(()=>this.restoring.delete(key));
    this.restoring.set(key,task); return task;
  }
  private async seed(id:string, type:MediaType|undefined, region:string) {
    const key=JSON.stringify([id,type,region]);
    const cached=this.seedCache.get(key);
    if(cached) { this.metrics.increment('ranking.seed_reused'); return cached; }
    const value=await this.library.resolve(id,type,region);
    if(value) this.seedCache.set(key,value); return value;
  }
  async recommend(profile: Profile, type: MediaType, catalog: CatalogId, query: CatalogQuery = { skip: 0 }, sourceProfile = profile): Promise<Title[]> {
    if (catalog === 'because' && !profile.favorites.length && !profile.likes.length && !profile.watched.length && !profile.started?.length && !profile.saved?.length) return [];
    const [batch, signals] = await Promise.all([
      this.library.candidates(sourceProfile, type, catalog, query),
      this.profileSignals(profile),
    ]);
    const platformKey = catalog === 'trending' ? [...feedPreferences(profile).platforms].sort().join(',') : '';
    return this.engine.recommend(
      query.genre ? { ...profile, genres: [query.genre] } : profile,
      type, catalog, batch.titles.filter(title => !query.genre || title.genres.includes(query.genre)),
      signals.seeds, `${batch.revision}:${platformKey}:${query.genre || 'all'}:${Math.floor(Date.now() / 300_000)}`, signals.community,
    );
  }

  // Do not let remote history hydration block a visible shelf. The full
  // profile continues to improve later pages without reshuffling this one.
  private async shelfSignals(profile: Profile, first: boolean) {
    if (!first || currentPriority() === 'background') return this.profileSignals(profile);
    const key = `${profile.id}:${profile.version}`;
    const ready = this.signals.get(key);
    if (ready) return ready;
    const pending = withScope(new PriorityScope('background'), () => this.profileSignals(profile));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([pending, new Promise<ProfileSignals>(resolve => {
        timer = setTimeout(() => {
          this.metrics.increment('ranking.partial_history');
          resolve(this.partialSignals.get(key) ?? { seeds: [], community: undefined });
        }, 60);
      })]);
    } finally { clearTimeout(timer); }
  }

  private async profileSignals(profile: Profile) {
    const key = `${profile.id}:${profile.version}`;
    const cached = this.signals.get(key);
    if (cached) return cached;
    const pending = this.loadingSignals.get(key);
    if (pending) return pending;

    // Preserve explicit negatives even when a large library fills the network budget.
    const recent = [...new Set([
      ...profile.dislikes.slice(0, 4), ...profile.likes.slice(0, 8), ...profile.favorites.slice(0, 5),
      ...profile.watched.slice(0, 8), ...(profile.started ?? []).slice(0, 3), ...(profile.saved ?? []).slice(0, 2),
      ...profile.favorites.slice(5, 30), ...(profile.started ?? []).slice(3, 5), ...(profile.saved ?? []).slice(2, 5),
    ])].slice(0, 30);
    const history = [...new Set([
      ...recent, ...profile.favorites.slice(0, 30), ...profile.likes.slice(0, 64), ...profile.dislikes.slice(0, 24), ...profile.watched.slice(0, 40),
    ])];
    const region = feedPreferences(profile).region;
    const task = (async () => {
      const [local, community] = await Promise.all([
        this.library.cachedTitles?.(history, region).catch(() => []) ?? [],
        this.community?.scores(profile),
      ]);
      const known = new Map<string, Title>();
      for (const title of local) {
        const type = profile.itemTypes?.[title.id];
        if (!type || title.type === type) known.set(title.id, title);
      }
      // Only the recent subset may cause remote lookups. Older evidence is local-only.
      const missing = recent.filter(id => !known.has(id));
      const partial = { seeds: [...known.values()], community };
      this.partialSignals.set(key, partial);
      let incomplete = false;
      let cursor = 0;
      const hydrate = async () => {
        while (!this.closed && cursor < missing.length) {
          const id = missing[cursor++]!;
          try {
            const title = await this.seed(id, profile.itemTypes?.[id], region);
            if (title) { known.set(id, title); partial.seeds.push(title); }
          } catch (error) {
            if (!(error instanceof UpstreamUnavailable)) throw error;
            incomplete = true;
          }
        }
      };
      await Promise.all([hydrate(), hydrate()]);
      const seeds = history.flatMap(id => known.get(id) ?? []);
      if (local.length) this.metrics.increment('ranking.history_batch');
      const signals = { seeds, community };
      this.signals.set(key, signals, incomplete ? 30_000 : 300_000);
      return signals;
    })().finally(() => { this.loadingSignals.delete(key); this.partialSignals.delete(key); });
    this.loadingSignals.set(key, task);
    return task;
  }

  private async paginate(key: string, skip: number, size: number, load: (state: DiscoveryList) => Promise<DiscoverBatch>, home = false, rotate = false, identity?: HomeIdentity, explicitDiscover=false, minimum=1) {
    let list = this.discovery.get(key);
    if (!list) {
      list = identity && this.home ? await this.restore(key,identity) : this.newList();
      this.discovery.set(key, list);
    }
    const materialized = identity && this.home ? this.home : undefined;
    const now=this.now();
    if (materialized && identity && skip===0 && !list.loading && (list.lastPageAt===undefined || now-list.lastPageAt>=2*60_000)) {
      const staged=materialized.take(identity);
      if(staged) { list=this.newList(staged); this.discovery.set(key,list); }
      else if(list.materializedAt!==undefined && !materialized.usable(identity,{titles:[],nextPage:1,finished:false,generatedAt:list.materializedAt})) {
        list=this.newList(); this.discovery.set(key,list);
      }
    }
    const state = list;
    if(skip>0) state.lastPageAt=now;
    const foreground=currentPriority()!=='background';
    const fastScroll=this.scrollPrefetch && this.library.mode==='tmdb' && foreground && (explicitDiscover || skip>0);
    const receivedAt=performance.now();
    const extend = async (target:DiscoveryList) => {
      const { titles: batch, more, nextOffset, cursorPage, sourceOrder } = await load(target);
      for (const title of batch) {
        if (target.ids.has(title.id)) continue;
        target.titles.push(title);
        target.ids.add(title.id);
      }
      target.sourceOrder = nextOffset === undefined ? undefined : sourceOrder;
      if (nextOffset !== undefined) {
        target.sourceOffset=nextOffset;
        if (cursorPage !== undefined) target.nextPage = cursorPage;
      } else {
        target.nextPage++;
        target.sourceOffset = undefined;
      }
      target.finished = !more;
    };
    const snapshot=(target:DiscoveryList):HomeSnapshot=>({titles:[...target.titles],nextPage:target.nextPage,sourceOffset:target.sourceOffset,sourceOrder:target.sourceOrder,finished:target.finished,generatedAt:target.materializedAt??this.now()});
    const diversify=(target:DiscoveryList)=>{
      if(!materialized || !identity) return;
      const preceding=catalogViews(identity.profile).filter(v=>v.home && v.type===identity.type);
      const index=preceding.findIndex(v=>v.id===identity.catalog);
      target.titles=materialized.diversify(identity,target.titles,preceding.slice(0,Math.max(0,index)).map(v=>v.id));
    };
    const minimumHomeTitles = identity?.catalog === 'recommended' ? 4 : minimum;
    const build=async()=>{
      const fresh=this.newList();
      for(let i=0;i<4 && !fresh.finished && fresh.titles.length<minimumHomeTitles;i++) await extend(fresh);
      if(!fresh.finished && !fresh.titles.length) throw new UpstreamUnavailable();
      diversify(fresh); fresh.materializedAt=this.now(); return snapshot(fresh);
    };
    // Bound upstream work for stale offsets and exceptionally sparse filters.
    // Progress survives retries, including a failure while fetching a later batch.
    const extendShared=async()=>{
      if(state.loading) state.loadingScope?.promote(currentPriority());
      else {
        const priority = currentPriority();
        const firstPick = identity?.catalog === 'recommended' && skip === 0 && priority === 'home';
        const scope = new PriorityScope(firstPick ? 'recommended' : priority);
        state.loadingScope = scope;
        state.loading=withScope(scope,()=>extend(state)).finally(()=>{state.loading=undefined;state.loadingScope=undefined;});
      }
      await state.loading;
    };
    let budget = home && skip === 0 ? 4 : 16;
    const delivered=state.delivered?.get(skip);
    const required = delivered !== undefined ? skip + delivered
      : home && skip === 0 ? state.firstCount ?? minimumHomeTitles : skip + size;
    if(fastScroll && state.titles.length>skip && state.titles.length>=required) this.metrics.increment('discover.buffer_hit');
    else if(fastScroll && state.titles.length<=skip) this.metrics.increment('discover.buffer_miss');
    while (!state.finished && state.titles.length < required) {
      // Stremio uses the number of returned items as the next skip. Return a useful
      // partial page instead of waiting on sparse filters; never return a false empty page.
      const available=state.titles.length-skip;
      if(delivered === undefined && fastScroll && available>0 && (available>=8 || (skip>0 && state.loading) || performance.now()-receivedAt>=1200)) break;
      if (--budget < 0) {
        if (state.titles.length > skip) break;
        throw new UpstreamUnavailable('Đang chuẩn bị thêm kết quả. Hãy thử lại.');
      }
      try {await extendShared();} catch(error) {
        if ((fastScroll || (home && skip === 0)) && state.titles.length > skip && error instanceof UpstreamUnavailable) break;
        throw error;
      }
    }
    if(materialized && identity && skip===0 && !state.loading && state.nextPage>0) {
      if(!state.persisted) {
        // Save only the initial cursor; later pages are not mixed into a new session.
        if(state.lastPageAt===undefined && state.nextPage<=4) {
          diversify(state); state.materializedAt=this.now(); state.firstCount=Math.min(size,state.titles.length);
          state.persisted=true; void materialized.save(identity,snapshot(state));
        }
      } else if(state.materializedAt!==undefined && !materialized.fresh(identity,snapshot(state))) {
        this.metrics.increment('home.stale_hit'); materialized.stage(identity,build);
      } else this.metrics.increment('home.ready_hit');
    }
    if (home && skip === 0) state.firstCount ??= Math.min(size, state.titles.length);
    const limit=delivered ?? (skip===0 && state.firstCount!==undefined ? state.firstCount : size);
    const output=(titles:Title[])=>{
      if(materialized && identity && skip===0) materialized.observe(identity,titles);
      if(fastScroll && titles.length) {
        state.delivered??=new Map();state.delivered.set(skip,titles.length);
        if(state.delivered.size>80)state.delivered.delete(state.delivered.keys().next().value!);
        this.queueLookahead(key,state,skip+titles.length+size,extendShared);
      } else if(foreground && this.scrollPrefetch && identity && skip===0 && titles.length && !state.finished && !this.lookahead && !this.focus && !this.lookaheadTimer && Date.now()-this.implicitLookaheadAt>=20_000) {
        // Unfiltered Discover and Home share the same Stremio request shape. Allow
        // one speculative next batch, not one per row in a Home burst.
        this.implicitLookaheadAt=Date.now();
        this.queueLookahead(key,state,titles.length+size,extendShared);
      }
      return titles;
    };
    if (rotate && skip < 18 && state.titles.length) {
      const now = this.now();
      state.preview ??= { count: Math.min(18, state.firstCount ?? state.titles.length), turn: 0, refreshedAt: now };
      const preview = state.preview;
      if (skip === 0 && currentPriority()!=='background' && now - preview.refreshedAt >= 60_000) {
        preview.turn++;
        preview.refreshedAt = now;
      }
      if (skip < preview.count) {
        const prefix = preview.turn === 0 ? state.titles.slice(0, preview.count) : homePreview(state.titles, preview.count, preview.turn, preview.refreshedAt);
        return output([...prefix.slice(skip), ...state.titles.slice(preview.count, skip + limit)].slice(0,limit));
      }
    }
    return output(state.titles.slice(skip, skip + limit));
  }

  async page(profile: Profile, type: MediaType, catalog: CatalogId | 'search', query: CatalogQuery): Promise<Title[]> {
    const region = feedPreferences(profile).region;
    const identity = this.home && catalog!=='search' && !query.genre && !query.search && catalogViews(profile).some(v=>v.home && v.id===catalog && v.type===type) ? {profile,type,catalog} : undefined;
    const key = identity ? homeKey(identity,this.now()) : JSON.stringify([profile.id, profile.version, type, catalog, query.genre, query.search]);
    if (catalog === 'search') {
      const term = query.search;
      if (!term) return [];
      return this.paginate(key, query.skip, DISCOVERY_PAGE_SIZE, async state => {
        const page = state.nextPage + 1;
        if (this.library.searchPage) return this.library.searchPage(term, region, type, page);
        const titles = await this.library.search(term, region, type, page);
        return { titles, more: titles.length >= 20 };
      },false,false,undefined,true);
    }
    const view = selectCatalog(profile, catalog, type, query.genre);
    const id = view.id;
    profile = view.profile;
    if (id === 'saved' || id === 'watched') {
      const ids = [...new Set(id === 'watched' ? [...profile.watched, ...(profile.started ?? [])] : [...(profile.saved ?? []), ...profile.favorites, ...profile.likes])]
        .filter(id => !profile.itemTypes?.[id] || profile.itemTypes[id] === type);
      return this.paginate(key, query.skip, PAGE_SIZE, async state => {
        const start = state.nextPage * PAGE_SIZE;
        const results = await Promise.all(ids.slice(start, start + PAGE_SIZE).map(id => this.library.resolve(id, type, region)));
        const titles = results.filter((t): t is Title => Boolean(t)).map(t => ({ ...t, activityNote: profile.watched.includes(t.id) ? 'Đã xem' : profile.episodeCounts?.[t.id] ? `Đã xem ${profile.episodeCounts[t.id]} tập · chưa đánh dấu cả bộ` : profile.likes.includes(t.id) || profile.favorites.includes(t.id) ? 'Yêu thích' : 'Đã lưu trong thư viện' }));
        return { titles, more: start + PAGE_SIZE < ids.length };
      });
    }
    const theme = view.theme && animeThemes[view.theme];
    const window = view.releaseBand && releaseWindow(view.releaseBand);
    const today = vietnamDate(new Date());
    const eligible = (title: Title) => (!['tv-shows','gameshow'].includes(id) || title.originCountries?.some(code =>
      view.country ? code === view.country : ['GB', 'JP', 'KR', 'CN'].includes(code))) && (!theme || [...title.genres, ...title.keywords].some(value => theme.test(value)))
      && (!window || inReleaseWindow(latestRelease(title, today), ...window, today));
    const slicedRows=new Set<CatalogId>(['recommended','anime','gems','because','top','genres','lang-ko','lang-en','lang-ja','lang-zh','korean','japanese','chinese','animation','tv-shows','gameshow','anime-completed','anime-gems','donghua']);
    const quick = Boolean(this.library.homeCandidates && !query.genre && ['recommended', 'anime', 'gems', 'recent', 'trending', 'anime-season', 'anime-episodes', 'lang-ko', 'lang-en', 'lang-ja', 'lang-zh', 'korean', 'japanese', 'chinese'].includes(id));
    return this.paginate(key, query.skip, DISCOVERY_PAGE_SIZE, async state => {
      if (quick && state.nextPage === 0) {
        const [batch, signals] = await Promise.all([
          this.library.homeCandidates!(profile, type, id),
          this.shelfSignals(profile, query.skip === 0),
        ]);
        const titles = this.engine.recommend(profile, type, id, batch.titles.filter(eligible),
          signals.seeds, 'home/' + state.revision + '/' + batch.revision, signals.community);
        return { titles, more: Boolean(batch.more), nextOffset: batch.nextOffset, sourceOrder: batch.sourceOrder, cursorPage: 1 };
      }
      if (!this.library.discoverPage || (id === 'recommended' && state.nextPage === 0)) {
        const titles = await this.recommend(profile, type, id, { skip: 0, genre: view.genre });
        return { titles: titles.filter(eligible), more: Boolean(this.library.discoverPage) };
      }
      const page = quick || id === 'recommended' ? state.nextPage : state.nextPage + 1;
      // Preserve complete first batches for Home, dates and platform ordering.
      // Discover may continue within the same source round instead of hydrating 80+ IDs at once.
      const sliced = state.sourceOffset !== undefined || (this.scrollPrefetch && slicedRows.has(id) && (state.nextPage > 0 || Boolean(query.genre) || !identity));
      const [slice, signals] = await Promise.all([
        this.library.discoverPage(profile, type, id, page, view.genre, view.country,sliced?state.sourceOffset??0:undefined), this.shelfSignals(profile, !query.genre && id !== 'because' && query.skip === 0),
      ]);
      // A persisted cursor can outlive the TMDB list it indexed (e.g. overnight).
      // Replay the changed round once and deduplicate against the delivered IDs.
      let source = slice;
      if (state.sourceOrder && slice.sourceOrder && state.sourceOrder !== slice.sourceOrder) {
        source = await this.library.discoverPage(profile, type, id, page, view.genre, view.country);
        this.metrics.increment('discover.source_changed');
      }
      if (id === 'because' && !signals.seeds.length) return { titles: [], more: false };
      const candidates = source.titles.filter(t => !state.ids.has(t.id) && eligible(t));
      const titles = this.engine.recommend(view.genre ? { ...profile, genres: [view.genre] } : profile,
        type, id, candidates, signals.seeds, 'discover/' + state.revision + '/' + page + '/' + (state.sourceOffset??0),
        signals.community, state.titles.slice(-4));
      return { titles, more: source.more, nextOffset:source.nextOffset, sourceOrder:source.sourceOrder };
    }, !query.genre, !query.genre && rotatingHomeRows.has(id), identity, Boolean(query.genre) || !catalogViews(profile).some(v=>v.id===catalog && v.type===type && v.home), id==='gems' || id==='animation' ? 12 : 1);
  }
}
