import type { MetaDetail } from 'stremio-addon-sdk';
import type { PerformanceMetrics } from '../../../packages/shared/performance.js';
import type { Rules, StreamRouter } from './sources.js';

// A hint for source lookup only. Keep the complete list and its order in the metadata response.
export function nextEpisode(meta:MetaDetail, watched:Set<string>, now=Date.now()) {
  const ordered=(meta.videos ?? []).flatMap(v=>{
    const [series,season,number]=v.id.split(':');
    if (series!==meta.id || !/^tt\d{7,10}:[1-9]\d{0,3}:[1-9]\d{0,4}$/.test(v.id)) return [];
    return [{video:v,season:Number(season),number:Number(number)}];
  }).sort((a,b)=>a.season-b.season || a.number-b.number);
  let last=ordered.length-1;
  while (last>=0 && !watched.has(ordered[last]!.video.id)) last--;
  const candidate=ordered[last+1]?.video;
  if (candidate && Date.parse(candidate.released)<=now && !candidate.streams?.length) return candidate.id;
  return undefined;
}

export class EpisodePrefetch {
  private nextAllowed=0;
  private running=false;
  constructor(private metrics:PerformanceMetrics) {}
  async movie(router:StreamRouter,id:string,settings:()=>Promise<Rules>) {
    if (this.running || Date.now()<this.nextAllowed || !router.enabled) return;
    this.running=true;
    try {
      const rules=await settings();
      if (!rules.prefetch) return;
      this.nextAllowed=Date.now()+10_000;
      const results=await router.get('movie',id,rules);
      this.metrics.increment(results.length?'movie.prefetched':'movie.empty');
    } catch { this.metrics.increment('movie.prefetch_error'); }
    finally { this.running=false; }
  }
  async start(router:StreamRouter,meta:MetaDetail,settings:()=>Promise<Rules>,history:()=>Promise<string[]>) {
    if (this.running || Date.now()<this.nextAllowed || !router.enabled || !meta.videos?.length) return;
    this.running=true;
    try {
      const rules=await settings();
      if (!rules.prefetch) return;
      const id=nextEpisode(meta,new Set(await history()));
      if (!id) return;
      this.nextAllowed=Date.now()+10_000;
      const results=await router.get('series',id,rules);
      this.metrics.increment(results.length?'episode.prefetched':'episode.empty');
    } catch {this.metrics.increment('episode.prefetch_error');}
    finally {this.running=false;}
  }
}
