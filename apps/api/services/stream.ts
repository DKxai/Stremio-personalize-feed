import { TtlCache } from '../../../packages/shared/cache.js';

export type Channel = { id: string; name: string; group: 'f1' | 'live'; url: string; poster?: string };
type Stream = Record<string, unknown>;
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
export class StreamBridge {
  private readonly pending = new Map<string, Promise<Stream[]>>();
  private readonly cache = new TtlCache<Stream[]>(100, 15_000);
  private cooldownUntil = 0;
  private active = 0;
  private readonly base?: URL;
  constructor(manifest?: string, private readonly timeoutMs = 12_000, private readonly fetcher: typeof fetch = fetch) {
    if (manifest) {
      const url = httpUrl(manifest, true);
      if (!url.pathname.endsWith('/manifest.json') || url.search) throw new Error('AIOSTREAMS_MANIFEST_URL must end in /manifest.json');
      this.base = new URL(url.href.slice(0, -'manifest.json'.length));
    }
  }
  get enabled() { return Boolean(this.base); }
  async get(type: string, id: string): Promise<Stream[]> {
    if (!this.base || !validMedia(type, id)) return [];
    const key = type + ':' + id;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const pending = this.pending.get(key);
    if (pending) return pending;
    if (this.active >= 6 || Date.now() < this.cooldownUntil) return [];
    this.active++;
    const task = (async () => {
      try {
        const url = new URL('stream/' + type + '/' + encodeURIComponent(id) + '.json', this.base);
        const response = await this.fetcher(url, { signal: AbortSignal.timeout(this.timeoutMs), redirect: 'error', headers: { accept: 'application/json' } });
        if (!response.ok) { if (response.status === 429 || response.status >= 500) this.cooldownUntil = Date.now() + 3000; return []; }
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
        const streams = data.streams.filter((stream: unknown) => stream && typeof stream === 'object' && !Array.isArray(stream)).slice(0, 150) as Stream[];
        if (streams.length) this.cache.set(key, streams);
        return streams;
      } catch { this.cooldownUntil = Date.now() + 3000; return []; }
    })().finally(() => { this.pending.delete(key); this.active--; });
    this.pending.set(key, task);
    return task;
  }
}
