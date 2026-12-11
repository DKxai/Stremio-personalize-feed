import type { MetaDetail } from 'stremio-addon-sdk';
import type { Title } from '../shared/types.js';
import { TtlCache } from '../shared/cache.js';
import { toMetaPreview } from './mapper.js';
import type { MetadataStore } from './store.js';
import { PerformanceMetrics } from '../shared/performance.js';

export type MetadataProvider = ((title: Title) => Promise<MetaDetail | null>) & {
  series?: (id:string) => Promise<MetaDetail|null>;
};
interface Entry { meta:MetaDetail; fetched:number }
const fresh = 15*60_000, grace = 24*60*60_000;

export function createCinemetaProvider(fetcher:typeof fetch=fetch, store?:Pick<MetadataStore,'read'|'write'>,
  metrics=new PerformanceMetrics(), now=Date.now): MetadataProvider {
  const movies = new TtlCache<MetaDetail>(60,3_600_000);
  const episodes = new TtlCache<Entry>(32,grace);
  const pending = new Map<string,Promise<MetaDetail|null>>();
  const refreshing = new Map<string,Promise<MetaDetail|null>>();
  const retry = new TtlCache<boolean>(80,30_000);

  async function fetchMeta(type:string,id:string) {
    const response=await fetcher(`https://v3-cinemeta.strem.io/meta/${type}/${id}.json`, {
      signal:AbortSignal.timeout(6000), headers:{accept:'application/json'},
    });
    if (!response.ok) {await response.body?.cancel();throw Error('Metadata unavailable');}
    const {meta}=await response.json() as {meta?:MetaDetail};
    if (!meta || meta.id!==id || meta.type!==type || typeof meta.name!=='string') throw Error('Invalid metadata');
    return meta;
  }
  function validEpisodes(meta:MetaDetail|undefined,id:string) {
    return meta?.type==='series' && meta.id===id && typeof meta.name==='string' && Array.isArray(meta.videos)
      && meta.videos.length>0 && meta.videos.every(v=>typeof v?.id==='string' && v.id.startsWith(id+':'));
  }
  function refresh(id:string) {
    const existing=refreshing.get(id);
    if (existing) return existing;
    if (refreshing.size>=8 || retry.get(id)) return Promise.resolve(null);
    const task=fetchMeta('series',id).then(async meta=>{
      if (!validEpisodes(meta,id)) throw Error('Invalid episodes');
      const entry={meta,fetched:now()};
      const size=JSON.stringify(entry).length;
      if (size<=500_000) episodes.set(id,entry);
      if (store && size<=250_000 && !meta.videos?.some(v=>v.streams?.length)) await store.write('episodes:'+id,entry,grace).catch(()=>{});
      return meta;
    }).catch(()=>{retry.set(id,true);metrics.increment('episodes.unavailable');return null;})
      .finally(()=>refreshing.delete(id));
    refreshing.set(id,task);
    return task;
  }
  async function loadEpisodes(id:string) {
    let entry=episodes.get(id);
    if (entry) metrics.increment('episodes.ram');
    if (!entry && store) {
      const saved=await store.read('episodes:'+id).catch(()=>undefined) as Entry|undefined;
      if (saved && validEpisodes(saved.meta,id) && Number.isFinite(saved.fetched)) {
        entry=saved;
        episodes.set(id,entry);
        metrics.increment('episodes.sqlite');
      }
    }
    if (entry && now()>=entry.fetched && now()-entry.fetched<grace) {
      if (now()-entry.fetched>=fresh) void refresh(id);
      return entry.meta;
    }
    metrics.increment('episodes.miss');
    return refresh(id);
  }
  function series(id:string) {
    if (!/^tt\d{7,10}$/.test(id)) return Promise.resolve(null);
    const existing=pending.get(id);
    if (existing) return existing;
    const task=loadEpisodes(id).finally(()=>pending.delete(id));
    pending.set(id,task);
    return task;
  }
  const provider:MetadataProvider = title=>{
    if (title.type==='series') return series(title.id);
    const key='movie:'+title.id;
    const cached=movies.get(key);
    if (cached) return Promise.resolve(cached);
    const existing=pending.get(key);
    if (existing) return existing;
    const task=fetchMeta('movie',title.id).then(meta=>{
      movies.set(key,meta);
      return meta;
    }).catch(()=>({...toMetaPreview(title),genres:title.genres,releaseInfo:String(title.year)}))
      .finally(()=>pending.delete(key));
    pending.set(key,task);
    return task;
  };
  provider.series=series;
  return provider;
}
