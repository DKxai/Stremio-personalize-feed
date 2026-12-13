import { TtlCache } from '../../../packages/shared/cache.js';
import { AdaptiveTimeout, PerformanceMetrics } from '../../../packages/shared/performance.js';

export type Channel = { id: string; name: string; group: 'f1' | 'live'; url: string; poster?: string };
export type Stream = Record<string, unknown>;
const validMedia = (type: string, id: string) => type === 'movie' ? /^tt\d{7,10}$/.test(id) : type === 'series' && /^tt\d{7,10}:\d{1,4}:\d{1,5}$/.test(id);
export function httpUrl(value: string, privateHost = false): URL {
  const url = new URL(value);
  if (url.username || url.password || url.hash || !(url.protocol === 'https:' || (privateHost && url.protocol === 'http:'))) throw new Error('Invalid upstream URL');
  return url;
}
export function parseChannels(raw = '[]'): Channel[] {
  const rows: unknown = JSON.parse(raw);
  if (!Array.isArray(rows) || rows.length > 100) throw new Error('LIVE_CHANNELS_JSON must be an array of up to 100 channels');
  const seen = new Set<string>();
  return rows.map(row => {
    if (!row || typeof row.id !== 'string' || !/^[a-z0-9-]{1,50}$/.test(row.id) || seen.has(row.id) || typeof row.name !== 'string' || !row.name.trim() || row.name.length > 120 || !['f1','live'].includes(row.group)) throw new Error('Invalid channel');
    seen.add(row.id);
    const url = httpUrl(row.url).href;
    const poster = row.poster ? httpUrl(row.poster).href : undefined;
    return { id: 'pf-tv-' + row.id, name: row.name, group: row.group, url, poster };
  });
}
// A Studio alias can redirect once, to the same resource on this listener.
export async function fetchResource(fetcher:typeof fetch, url:URL, signal:AbortSignal, localStudio=false, quick=false) {
  const alias=localStudio && url.pathname.startsWith('/stremio/u/');
  const headers = new Headers({accept:'application/json'});
  if (localStudio) headers.set('X-Personal-Hub-Quick',quick?'1':'0');
  const options={signal,headers};
  const response=await fetcher(url,{...options,redirect:alias?'manual':'error'});
  if (!alias || response.status!==302) return response;
  await response.body?.cancel();
  const dest=new URL(response.headers.get('location') ?? '',url);
  const target=dest.pathname.match(/^\/stremio\/[0-9a-f-]{36}\/[a-zA-Z0-9_=-]+(\/.*)$/i);
  const suffix=url.pathname.replace(/^\/stremio\/u\/[^/]+/,'');
  if (dest.origin!==url.origin || dest.username || dest.password || dest.search || dest.hash ||
      !target?.[1] || decodeURIComponent(target[1])!==decodeURIComponent(suffix)) throw Error('Invalid Studio redirect');
  return fetcher(dest,{...options,redirect:'error'});
}

// AIOStreams also returns notices and diagnostics in the streams array.
// They must never satisfy quick mode or prevent the next provider tier.
function diagnostic(stream:Stream) {
  const data=stream.streamData as {type?:string}|undefined;
  return data?.type==='error' || data?.type==='statistic' ||
    stream.externalUrl==='https://github.com/Viren070/AIOStreams' ||
    (typeof stream.url==='string' && /\/configure\/?(?:\?|$)/i.test(stream.url));
}

export class StreamBridge {
  private readonly pending = new Map<string, Promise<Stream[]>>();
  private readonly cache: TtlCache<Stream[]>;
  private cooldownUntil = 0;
  private active = 0;
  private readonly base?: URL;
  private readonly timeout:AdaptiveTimeout;
  constructor(manifest?: string, private readonly timeoutMs = 12_000, private readonly fetcher: typeof fetch = fetch, private readonly metrics = new PerformanceMetrics(), cacheSize=48, private readonly localStudio=false) {
    this.cache=new TtlCache<Stream[]>(cacheSize,15_000);
    this.timeout=new AdaptiveTimeout(timeoutMs,Math.ceil(timeoutMs*.8),timeoutMs);
    if (manifest) {
      const url = httpUrl(manifest, true);
      if (!url.pathname.endsWith('/manifest.json') || url.search) throw new Error('AIOSTREAMS_MANIFEST_URL must end in /manifest.json');
      this.base = new URL(url.href.slice(0, -'manifest.json'.length));
    }
  }
  get enabled() { return Boolean(this.base); }
  stats() {return {enabled:this.enabled,active:this.active,movieTimeoutMs:this.timeout.budget('movie'),seriesTimeoutMs:this.timeout.budget('series'),capMs:this.timeoutMs};}
  async get(type: string, id: string, remaining = this.timeoutMs, quick = true): Promise<Stream[]> {
    if (!this.base || !validMedia(type, id)) return [];
    const key = type + ':' + id + (this.localStudio && !quick ? ':full' : '');
    const cached = this.cache.get(key);
    if (cached) {this.metrics.increment('stream.cache_hit');return cached;}
    const pending = this.pending.get(key);
    if (pending) {
      this.metrics.increment('stream.coalesced');
      // Another caller may have started this lookup with a larger deadline.
      return new Promise(resolve=>{
        const timer=setTimeout(()=>resolve([]),remaining);
        pending.then(results=>{clearTimeout(timer);resolve(results);},()=>{clearTimeout(timer);resolve([]);});
      });
    }
    if (this.active >= 6 || Date.now() < this.cooldownUntil) {this.metrics.increment('stream.cooldown_or_capacity');return [];}
    this.metrics.increment('stream.miss');
    this.active++;
    const task = (async () => {
      const start=performance.now(); const signal=AbortSignal.timeout(Math.max(1, Math.min(remaining, this.timeout.budget(type))));
      let outcome:'success'|'timeout'|'error'='error';let validResponse=false;
      try {
        const url = new URL('stream/' + type + '/' + encodeURIComponent(id) + '.json', this.base);
        const response=await fetchResource(this.fetcher,url,signal,this.localStudio,quick);
        if (!response.ok) { await response.body?.cancel(); if (response.status === 429 || response.status === 503) this.cooldownUntil = Date.now() + 3000; return []; }
        // Bound the untrusted response even when Content-Length is missing.
        const reader = response.body?.getReader();
        if (!reader) return [];
        const chunks: Uint8Array[] = [];
        let length = 0;
        try {
          for (;;) {
            const item = await reader.read();
            if (item.done) break;
            length += item.value.byteLength;
            if (length > 2_000_000) { await reader.cancel(); return []; }
            chunks.push(item.value);
          }
        } finally { reader.releaseLock(); }
        const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!Array.isArray(data.streams)) return [];
        const streams = (data.streams as Stream[]).filter(stream => stream && typeof stream === 'object' && !Array.isArray(stream) && !diagnostic(stream)).slice(0,150);
        if (!streams.length && data.streams.length) this.metrics.increment('stream.diagnostics_only');
        validResponse=true;
        if (streams.length) {this.cache.set(key, streams);outcome='success';}
        else this.metrics.increment('stream.empty');
        return streams;
      } catch { if(signal.aborted)outcome='timeout'; return []; }
      finally {const ms=performance.now()-start;this.timeout.observe(type,ms,outcome);this.metrics.record('stream.'+type,ms,!validResponse);}
    })().finally(() => { this.pending.delete(key); this.active--; });
    this.pending.set(key, task);
    return task;
  }
}
