import type { Title, Profile, MediaType } from '../../../packages/shared/types.js';
import type { CatalogId } from '../../../packages/recommendation/catalogs.js';
import { TtlCache } from '../../../packages/shared/cache.js';
import { PerformanceMetrics, withPriority } from '../../../packages/shared/performance.js';
import { dateOnly } from '../../../packages/recommendation/dates.js';
import { vietnamDate } from '../../../packages/recommendation/airing.js';

export interface SnapshotStore {
  read(key: string): Promise<unknown | undefined>;
  write(key: string, value: unknown, ttl: number): Promise<void>;
}
export interface HomeSnapshot {
  titles: Title[];
  nextPage: number;
  sourceOffset?: number;
  sourceOrder?: string;
  finished: boolean;
  generatedAt: number;
}
export interface HomeIdentity { profile: Profile; type: MediaType; catalog: CatalogId }
const MINUTE = 60_000;
const urgent = new Set<CatalogId>(['cinema','anime-episodes','anime-season','recent','trending']);
const diversityRows = new Set<CatalogId>(['recommended','lang-ko','lang-ja','lang-zh','lang-en','anime','gems','because','gameshow']);
export function homePolicy(id: CatalogId) {
  return { fresh: id === 'trending' ? 30*MINUTE : urgent.has(id) ? 10*MINUTE : 20*MINUTE,
    maxAge: urgent.has(id) ? 2*60*MINUTE : 24*60*MINUTE };
}
export function homeKey({profile,type,catalog}: HomeIdentity, now: number) {
  // Never share rankings across users, profile versions or days for time-sensitive rows.
  const day = urgent.has(catalog) ? dateOnly(vietnamDate(new Date(now))) : '';
  return (catalog==='gems' ? 'home:gems:v4:' : 'home:v3:') + JSON.stringify([profile.id,profile.version,type,catalog,day]);
}
function valid(value: unknown): value is HomeSnapshot {
  if (!value || typeof value !== 'object') return false;
  const row = value as HomeSnapshot;
  return Array.isArray(row.titles) && row.titles.length <= 100 && row.titles.every(t=>t && /^tt\d{7,10}$/.test(t.id) && typeof t.name === 'string' && ['movie','series'].includes(t.type))
    && (row.sourceOrder === undefined || (typeof row.sourceOrder === 'string' && /^[a-f0-9]{64}$/.test(row.sourceOrder)))
    && Number.isInteger(row.nextPage) && row.nextPage >= 1 && row.nextPage <= 4 && (row.sourceOffset===undefined || Number.isInteger(row.sourceOffset) && row.sourceOffset>0 && row.sourceOffset<=200) && typeof row.finished === 'boolean' && Number.isFinite(row.generatedAt);
}

/** Ordered, bounded, per-profile Home snapshots. Refreshes never replace a live pagination cursor. */
export class HomeSnapshots {
  private readonly memory = new TtlCache<HomeSnapshot>(96,24*60*MINUTE);
  private readonly reads = new Map<string,Promise<HomeSnapshot|undefined>>();
  private readonly staged = new TtlCache<HomeSnapshot>(32,24*60*MINUTE);
  private readonly retry = new TtlCache<boolean>(96,MINUTE);
  private readonly visible = new TtlCache<string[]>(96,30*MINUTE);
  private readonly writes = new Map<string, Promise<void>>();
  private refresh?: Promise<void>;
  private closed = false;
  constructor(private readonly store: SnapshotStore, private readonly metrics: PerformanceMetrics, private readonly now:()=>number=Date.now) {}
  async read(identity: HomeIdentity) {
    const key = homeKey(identity,this.now());
    const cached = this.memory.get(key);
    if (cached && this.usable(identity,cached)) { this.metrics.increment('home.memory_hit'); return cached; }
    const pending=this.reads.get(key);
    if(pending) return pending;
    const task = (async()=>{
      const disk=await this.store.read(key).catch(()=>undefined);
      if(valid(disk) && this.usable(identity,disk)) {
        this.memory.set(key,disk); this.metrics.increment('home.disk_hit'); return disk;
      }
      this.metrics.increment('home.miss'); return undefined;
    })().finally(()=>this.reads.delete(key));
    this.reads.set(key,task); return task;
  }
  usable(identity: HomeIdentity, snapshot: HomeSnapshot) {
    const age=this.now()-snapshot.generatedAt;
    return age>=0 && age<homePolicy(identity.catalog).maxAge;
  }
  fresh(identity: HomeIdentity, snapshot: HomeSnapshot) { return this.usable(identity,snapshot) && this.now()-snapshot.generatedAt < (snapshot.titles.length ? homePolicy(identity.catalog).fresh : MINUTE); }
  private visibleKey(identity: HomeIdentity) { return JSON.stringify([identity.profile.id,identity.profile.version,identity.type,identity.catalog]); }
  diversify(identity: HomeIdentity,titles: Title[], preceding: readonly CatalogId[]) {
    if(!diversityRows.has(identity.catalog)) return titles;
    const seen=new Set(preceding.flatMap(catalog=>this.visible.get(this.visibleKey({...identity,catalog}))??[]));
    if(!seen.size) return titles;
    // Only reorder the first page, never remove titles or change pagination membership.
    const prefix=titles.slice(0,30);
    const unique=prefix.filter(t=>!seen.has(t.id)), repeated=prefix.filter(t=>seen.has(t.id));
    if(unique.length && repeated.length) {
      this.metrics.increment('home.diversified');
      return [...unique,...repeated,...titles.slice(30)];
    }
    return titles;
  }
  observe(identity: HomeIdentity,titles: Title[]) { this.visible.set(this.visibleKey(identity),titles.slice(0,8).map(t=>t.id)); }
  async save(identity: HomeIdentity,snapshot: HomeSnapshot) {
    if(this.closed || !valid(snapshot)) return;
    const key=homeKey(identity,snapshot.generatedAt);
    this.memory.set(key,snapshot);
    // Keep the newest write last even when refresh overlaps a first visit.
    const pending = (this.writes.get(key) ?? Promise.resolve())
      .then(() => this.store.write(key, snapshot, homePolicy(identity.catalog).maxAge))
      .catch(() => this.metrics.increment('home.disk_error'));
    this.writes.set(key, pending);
    await pending;
    if (this.writes.get(key) === pending) this.writes.delete(key);
  }
  take(identity: HomeIdentity) {
    const key=homeKey(identity,this.now());
    const snapshot=this.staged.get(key);
    if(!snapshot || !this.usable(identity,snapshot)) return undefined;
    this.staged.delete(key); return snapshot;
  }
  stage(identity: HomeIdentity,build:()=>Promise<HomeSnapshot>) {
    const key=homeKey(identity,this.now());
    if(this.closed || this.refresh || this.retry.get(key) || this.staged.get(key)) return false;
    this.metrics.increment('home.refresh_started');
    this.refresh=withPriority('background',async()=>{
      const started=performance.now();
      try {
        const snapshot=await build();
        if(this.closed || homeKey(identity,this.now())!==key) return;
        if(valid(snapshot)) {
          await this.save(identity,snapshot);
          this.staged.set(key,snapshot);
        }
        this.metrics.record('home.refresh',performance.now()-started);
      } catch {
        this.retry.set(key,true); this.metrics.record('home.refresh',performance.now()-started,true);
      }
    }).finally(()=>{this.refresh=undefined;});
    return true;
  }
  async close() { this.closed=true; await this.refresh; await Promise.all(this.writes.values()); }
}
