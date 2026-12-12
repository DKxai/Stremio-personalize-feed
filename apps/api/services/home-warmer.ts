import type { Profile } from '../../../packages/shared/types.js';
import { catalogViews } from '../../../packages/recommendation/views.js';
import { TtlCache } from '../../../packages/shared/cache.js';
import { PerformanceMetrics, withPriority } from '../../../packages/shared/performance.js';
import type { FeedService } from './feed.js';
import type { MetadataProvider } from '../../../packages/metadata/cinemeta.js';

interface Active { id: string; expires: number; cursor: number; version: number }
export class HomeWarmer {
  private readonly active = new Map<string,Active>();
  private readonly prefetched = new TtlCache<boolean>(100,30*60_000);
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;
  private firstRowTimer?: ReturnType<typeof setTimeout>;
  private nextEarlyWarm = 0;
  private closed=false;
  constructor(private readonly feed:FeedService,private readonly lookup:(id:string)=>Promise<Profile|null>,
    private readonly metadata:MetadataProvider,private readonly metrics:PerformanceMetrics,
    private readonly owner?:string, private readonly enabled=true) {}
  start() {
    if(!this.enabled || this.timer || this.closed) return;
    if(this.owner) {
      this.active.set(this.owner,{id:this.owner,expires:Infinity,cursor:0,version:-1});
      // Prime the owner's first shelf after boot, without delaying readiness.
      this.firstRowTimer=setTimeout(()=>{
        this.firstRowTimer=undefined;
        this.nextEarlyWarm=Date.now()+5000;
        void this.tick(this.owner);
      },750);
      this.firstRowTimer.unref();
    }
    this.timer=setInterval(()=>{void this.tick();},30_000);
    this.timer.unref();
  }
  touch(profile:Profile) {
    if(!this.enabled || this.closed) return;
    const existing=this.active.get(profile.id);
    this.active.delete(profile.id);
    const entry=existing?.version===profile.version?existing:{id:profile.id,expires:0,cursor:0,version:profile.version};
    entry.expires=profile.id===this.owner?Infinity:Date.now()+45*60_000;
    this.active.set(profile.id,entry);
    // Coalesce profile edits and manifest/catalog bursts. The normal round-robin
    // keeps serving other profiles even when one profile changes repeatedly.
    if (this.timer && existing?.version !== profile.version && !this.firstRowTimer) {
      const wait = Math.max(250, this.nextEarlyWarm - Date.now());
      this.firstRowTimer = setTimeout(() => {
        this.firstRowTimer = undefined;
        this.nextEarlyWarm = Date.now() + 5000;
        void this.tick(profile.id);
      }, wait);
      this.firstRowTimer.unref();
    }
    while(this.active.size>4) {
      const oldest=[...this.active.keys()].find(id=>id!==this.owner);
      if(!oldest) break; this.active.delete(oldest);
    }
  }
  tick(preferredId?: string) {
    if(!this.enabled || this.closed || this.pending) return this.pending;
    for(const [id,item] of this.active) if(item.expires<Date.now()) this.active.delete(id);
    const entry=(preferredId && this.active.get(preferredId)) || this.active.values().next().value;
    if(!entry) return;
    this.active.delete(entry.id); this.active.set(entry.id,entry);
    this.pending=withPriority('background',async()=>{
      const start=performance.now();
      try {
        const profile=await this.lookup(entry.id);
        if(!profile || this.closed) {this.active.delete(entry.id);return;}
        if(profile.version!==entry.version){entry.version=profile.version;entry.cursor=0;}
        const hasHistory=Boolean(profile.favorites.length || profile.likes.length || profile.watched.length || profile.started?.length || profile.saved?.length);
        const rows=catalogViews(profile,hasHistory).filter(v=>v.home);
        if(!rows.length) return;
        const row=rows[entry.cursor++%rows.length]!;
        const titles=await this.feed.warm(profile,row.type,row.id);
        this.metrics.increment('warm.row');
        if(row.id==='recommended' && titles) {
          let count=0;
          for(const title of titles.slice(0,5)) {
            if(this.closed || count>=2) break;
            const key=title.type+':'+title.id;
            if(this.prefetched.get(key)) continue;
            this.prefetched.set(key,true); count++;
            const result=await this.metadata(title).catch(()=>null);
            this.metrics.increment(result?'prefetch.success':'prefetch.miss');
          }
        }
        this.metrics.record('warm.row',performance.now()-start);
      } catch {this.metrics.record('warm.row',performance.now()-start,true);}
    }).finally(()=>{this.pending=undefined;});
    return this.pending;
  }
  stats(){return {enabled:this.enabled,activeProfiles:this.active.size,running:Boolean(this.pending),intervalSeconds:30};}
  async close(){this.closed=true;if(this.timer)clearInterval(this.timer);if(this.firstRowTimer)clearTimeout(this.firstRowTimer);await this.pending;}
}
