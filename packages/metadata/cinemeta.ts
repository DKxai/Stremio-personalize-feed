import type { MetaDetail } from 'stremio-addon-sdk';
import type { Title } from '../shared/types.js';
import { TtlCache } from '../shared/cache.js';
import { toMetaPreview } from './mapper.js';
import type { MetadataStore } from './store.js';
import { PerformanceMetrics } from '../shared/performance.js';

export type MetadataProvider = ((title: Title) => Promise<MetaDetail | null>) & {
  movie?: (id:string) => Promise<MetaDetail|null>;
  series?: (id:string) => Promise<MetaDetail|null>;
};
interface Entry { meta:MetaDetail; fetched:number }
const fresh = 15*60_000, grace = 24*60*60_000;

export function createCinemetaProvider(fetcher:typeof fetch=fetch, store?:Pick<MetadataStore,'read'|'write'>,
  metrics=new PerformanceMetrics(), now=Date.now): MetadataProvider {
  const movies = new TtlCache<Entry>(60,grace);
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
  function refreshMovie(id:string) {
    const key='movie:'+id;
    const existing=refreshing.get(key);
    if (existing) return existing;
    if (retry.get(key)) return Promise.resolve(null);
    const task=fetchMeta('movie',id).then(meta=>{
      const entry={meta,fetched:now()};
      if (JSON.stringify(entry).length<=250_000 && !meta.videos?.some(v=>v.streams?.length)) {
        movies.set(id,entry);
        void store?.write(key,entry,grace).catch(()=>{});
      }
      return meta;
    }).catch(()=>{retry.set(key,true);metrics.increment('movie.unavailable');return null;})
      .finally(()=>refreshing.delete(key));
    refreshing.set(key,task);
    return task;
  }
  function movie(id:string) {
    if (!/^tt\d{7,10}$/.test(id)) return Promise.resolve(null);
    const key='movie:'+id;
    const existing=pending.get(key);
    if (existing) return existing;
    const task=(async()=>{
      const entry=movies.get(id) ?? await store?.read(key).catch(()=>undefined) as Entry|undefined;
      if (entry?.meta?.type==='movie' && entry.meta.id===id && typeof entry.meta.name==='string' &&
          Number.isFinite(entry.fetched) && now()>=entry.fetched && now()-entry.fetched<grace) {
        movies.set(id,entry);
        metrics.increment('movie.hit');
        if (now()-entry.fetched>=3_600_000) void refreshMovie(id);
        return entry.meta;
      }
      return refreshMovie(id);
    })().finally(()=>pending.delete(key));
    pending.set(key,task);
    return task;
  }
  const provider:MetadataProvider = async title=>{
    if (title.type==='series') return series(title.id);
    return await movie(title.id) ?? {...toMetaPreview(title),genres:title.genres,releaseInfo:String(title.year)};
  };
  provider.movie=movie;
  provider.series=series;
  return provider;
}
