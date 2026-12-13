import { StreamBridge, httpUrl, type Stream } from './stream.js';
import { PerformanceMetrics } from '../../../packages/shared/performance.js';

export interface Source { id: string; name: string; manifest: string; tier: number; timeoutMs: number }
export interface Rules {
  disabled: string[];
  tiers: Record<string, number>;
  resolution: number;
  maxGB: number;
  prefer: string;
  exclude: string;
  sort: 'source' | 'quality' | 'small';
  limit: number;
  label: boolean;
  dedupe: boolean;
  quick: boolean;
  prefetch: boolean;
}
export const defaults: Rules = {
  disabled: [], tiers: {}, resolution: 0, maxGB: 0, prefer: '', exclude: '',
  sort: 'source', limit: 150, label: false, dedupe: true, quick: true, prefetch: false,
};

export function parseSources(raw = '[]', timeout = 12000): Source[] {
  const list = JSON.parse(raw);
  if (!Array.isArray(list) || list.length > 8) throw Error('Invalid STREAM_SOURCES_JSON');
  const ids = new Set(['aio']);
  return list.map(item => {
    if (!item || typeof item.id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(item.id) ||
      ids.has(item.id) || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 60 ||
      ![1,2,3].includes(item.tier ?? 1) || !Number.isInteger(item.timeoutMs ?? timeout) ||
      (item.timeoutMs ?? timeout) < 1000 || (item.timeoutMs ?? timeout) > 30000) throw Error('Invalid stream source');
    const url = httpUrl(item.manifest);
    if (!url.pathname.endsWith('/manifest.json') || url.search) throw Error('Invalid source manifest');
    ids.add(item.id);
    return { id:item.id, name:item.name, manifest:url.href, tier:item.tier ?? 1, timeoutMs:item.timeoutMs ?? timeout };
  });
}

export function parseRules(input: unknown): Rules {
  const invalid = () => { throw Object.assign(Error('Cấu hình nguồn không hợp lệ.'), { statusCode:400 }); };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  const r = input as Rules;
  const validId = (id: unknown) => typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id);
  if (Object.keys(r).some(k => !Object.hasOwn(defaults,k)) ||
    !Array.isArray(r.disabled) || r.disabled.length > 9 || !r.disabled.every(validId) ||
    !r.tiers || typeof r.tiers !== 'object' || Array.isArray(r.tiers) || Object.keys(r.tiers).length > 9 ||
    !Object.entries(r.tiers).every(([id,tier])=>validId(id) && [1,2,3].includes(tier)) ||
    ![0,480,720,1080,1440,2160].includes(r.resolution) || !Number.isFinite(r.maxGB) || r.maxGB<0 || r.maxGB>1000 ||
    ![r.prefer,r.exclude].every(v=>typeof v==='string' && v.length<=160) ||
    !['source','quality','small'].includes(r.sort) || !Number.isInteger(r.limit) || r.limit<1 || r.limit>150 ||
    typeof r.quick !== 'boolean' || typeof r.prefetch !== 'boolean' || typeof r.label !== 'boolean' || typeof r.dedupe !== 'boolean') return invalid();
  return r;
}

const terms = (text:string) => text.toLowerCase().split(',').map(word=>word.trim()).filter(Boolean);
export function selectStreams(groups: {name:string; streams:Stream[]}[], rules:Rules) {
  const preferred = terms(rules.prefer);
  const excluded = terms(rules.exclude);
  const seen = new Set<string>();
  const matches = [];
  for (const {name, streams} of groups) for (const stream of streams) {
    if (![stream.url,stream.externalUrl,stream.infoHash,stream.ytId,stream.nzbUrl,stream.rarUrls,stream.zipUrls,stream.tgzUrls,stream.tarUrls,stream['7zipUrls']]
      .some(v=>typeof v==='string' ? v.trim() : Array.isArray(v) && v.length)) continue;
    const hints = stream.behaviorHints as {filename?:string; videoSize?:number; proxyHeaders?:unknown} | undefined;
    const text = [stream.name,stream.title,stream.description,hints?.filename].filter(s=>typeof s==='string').join(' ').toLowerCase();
    const quality = Number(text.match(/\b(480|720|1080|1440|2160|4320)p?\b/)?.[1]) || (/\b4k\b/.test(text) ? 2160 : 0);
    const sizeMatch = text.match(/(\d+(?:\.\d+)?)\s*(gib|gb|mib|mb)\b/);
    const size = typeof hints?.videoSize === 'number' ? hints.videoSize/1073741824 :
      sizeMatch ? Number(sizeMatch[1]) / (sizeMatch[2]!.startsWith('m') ? 1024 : 1) : 0;
    if ((rules.resolution && quality > rules.resolution) || (rules.maxGB && size > rules.maxGB)
      || excluded.some(term => text.includes(term))) continue;
    const key = JSON.stringify([stream.url, stream.externalUrl, stream.infoHash, stream.fileIdx, stream.ytId, hints?.proxyHeaders]);
    if (rules.dedupe && (stream.url || stream.externalUrl || stream.infoHash || stream.ytId)) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const result = rules.label ? {...stream, name:[name,stream.name].filter(Boolean).join(' · ')} : stream;
    const preference = preferred.filter(term => text.includes(term)).length;
    matches.push({result, preference, quality, size:size || Infinity});
  }
  return matches.sort((a,b)=> b.preference-a.preference ||
    (rules.sort === 'quality' ? b.quality-a.quality : rules.sort === 'small' ? a.size-b.size : 0))
    .slice(0,rules.limit).map(row=>row.result);
}

export class StreamRouter {
  private readonly providers;
  private readonly providerMetrics = new PerformanceMetrics();
  constructor(sources:Source[], aio:string|undefined, private timeout=12000, fetcher=fetch, private metrics=new PerformanceMetrics(), studio=false) {
    const all = aio ? [{id:'aio', name:studio?'Personal Hub Studio':'AIOStreams', manifest:aio, tier:1, timeoutMs:timeout}, ...sources] : sources;
    this.providers = all.map(({manifest,...source})=>({
      ...source, bridge:new StreamBridge(manifest,source.timeoutMs,fetcher,metrics,Math.floor(48/all.length),studio && source.id==='aio'),
    }));
  }
  get enabled() { return this.providers.length > 0; }
  list() { return this.providers.map(({bridge,...info})=>({...info,active:bridge.stats().active})); }
  stats() {
    const stats = this.providers.map(p=>p.bridge.stats());
    return {providers:this.providerMetrics.snapshot().latency,enabled:this.enabled, active:stats.reduce((total,s)=>total+s.active,0), capMs:this.timeout,
      movieTimeoutMs:stats[0]?.movieTimeoutMs ?? this.timeout, seriesTimeoutMs:stats[0]?.seriesTimeoutMs ?? this.timeout};
  }
  async get(type:string, id:string, rules:Rules) {
    // Studio cannot evaluate the outer Hub's filters. Let it finish a full
    // search whenever a later filter could remove or reorder its first hits.
    const quickStudio = rules.quick && !rules.exclude.trim() && !rules.prefer.trim()
      && !rules.maxGB && !rules.resolution && rules.sort==='source';
    const deadline = Date.now() + this.timeout;
    const tiers = [1,2,3].map(tier=>this.providers.filter(p => !rules.disabled.includes(p.id) &&
        (Object.hasOwn(rules.tiers,p.id) ? rules.tiers[p.id] : p.tier) === tier)).filter(group=>group.length);
    for (const [index,providers] of tiers.entries()) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      // Reserve a share for each remaining fallback. Fast failures return their unused time.
      const budget = Math.max(1, Math.floor(left/(tiers.length-index)));
      const groups = providers.map(p=>({name:p.name,streams:[] as Stream[]}));
      // Keep source order regardless of response order. A late source may populate
      // the short-lived RAM cache, but cannot mutate this response after selection.
      let finish!:()=>void, timer:ReturnType<typeof setTimeout>|undefined;
      const enough = new Promise<void>(resolve=>{finish=resolve;});
      const complete = Promise.all(providers.map(async (p,i)=>{
        const group = groups[i]!;
        const start=performance.now();
        group.streams = await p.bridge.get(type,id,budget,quickStudio);
        this.providerMetrics.record(p.id+'.'+type,performance.now()-start,!group.streams.length);
        if (group.streams.length && !selectStreams([group],rules).length) this.metrics.increment('stream.filtered_out');
        if (rules.quick && providers.length>1 && !timer && selectStreams([group],rules).length) {
          timer=setTimeout(()=>{this.metrics.increment('stream.early');finish();},200);
        }
      }));
      await Promise.race([complete,enough]);
      clearTimeout(timer);
      const selected = selectStreams(groups,rules);
      if (selected.length) return selected;
    }
    return [];
  }
}
