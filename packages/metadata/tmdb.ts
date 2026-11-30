import { TtlCache } from '../shared/cache.js';
import type { MetadataStore } from './store.js';
import { AdaptiveTimeout, currentPriority, PerformanceMetrics, PriorityScheduler, type Priority } from '../shared/performance.js';

export class UpstreamUnavailable extends Error {
  statusCode = 503;
  constructor(message = 'Nguồn dữ liệu TMDB tạm thời không khả dụng. Hãy thử lại sau.') { super(message); }
}
export interface TmdbCredentials { token?: string; apiKey?: string }

/** Four requests at a time, including across concurrent Stremio catalog calls. */
export class TmdbClient {
  private retryAt = 0;
  private readonly memory = new TtlCache<{value: unknown; freshUntil: number}>(240, 3_600_000);
  private readonly pending = new Map<string, { promise: Promise<any>; priority: Priority }>();
  private readonly retry = new TtlCache<boolean>(240, 30_000);
  private readonly scheduler: PriorityScheduler;
  private readonly timeout = new AdaptiveTimeout();
  constructor(private readonly credentials: TmdbCredentials, private readonly store?: MetadataStore, private readonly fetcher: typeof fetch = fetch, private readonly metrics = new PerformanceMetrics()) {
    this.scheduler = new PriorityScheduler(4, 128, 12000, metrics, 'tmdb');
  }
  stats() { return { queue: this.scheduler.stats(), timeouts: Object.fromEntries(['detail','discover','search','other'].map(group=>[group,this.timeout.budget(group)])) }; }
  close() { this.scheduler.close(); }
  get configured() { return Boolean(this.credentials.token || this.credentials.apiKey); }
  async get(path: string, params: Record<string, string | number> = {}, ttl = 1_800_000, project?: (value: any) => unknown): Promise<any> {
    if (!this.configured) throw new UpstreamUnavailable('Chưa cấu hình TMDB_READ_ACCESS_TOKEN trên máy chủ. Các catalog trực tiếp cần TMDB.');
    const query = new URLSearchParams({ language: 'vi-VN', ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
    query.sort();
    // Credentials are never included in database keys, errors or logs.
    const key = `tmdb:${path}?${query}`;
    // Only reusable detail/provider metadata gets a bounded stale grace period.
    // Search and discovery remain under their catalog-specific freshness rules.
    const staleGrace = /^(movie|tv)\/\d+$|^watch\/providers\//.test(path) ? 30 * 60_000 : 0;
    const cached = this.memory.get(key);
    if (cached && cached.freshUntil > Date.now()) { this.metrics.increment('tmdb.memory_hit'); return cached.value; }
    const priority = currentPriority();
    const pending = this.pending.get(key);
    if (pending) {
      if (priority !== 'background') { pending.priority = priority === 'interactive' ? 'interactive' : pending.priority === 'interactive' ? 'interactive' : 'home'; this.scheduler.promote(key,pending.priority); }
      this.metrics.increment('tmdb.coalesced');
      if (cached && staleGrace) return cached.value;
      return pending.promise;
    }
    if (cached && staleGrace && this.retry.get(key)) return cached.value;
    const entry: {promise: Promise<any>; priority: Priority} = { promise: undefined!, priority: cached && staleGrace ? 'background' : priority };
    const saveMemory = (value: unknown) => {
      const fresh = Math.min(ttl, 1_800_000);
      this.memory.set(key, { value, freshUntil: Date.now()+fresh }, fresh+staleGrace);
    };
    const group = /^(movie|tv)\/\d+$/.test(path) ? 'detail' : /^(discover|trending)\//.test(path) ? 'discover' : /^(search|find)\//.test(path) ? 'search' : 'other';
    const task = (async () => {
      if (!cached) {
        const disk = await this.store?.read(key).catch(()=>undefined);
        if (disk !== undefined) {
          const value = project ? project(disk) : disk;
          saveMemory(value); this.metrics.increment('tmdb.disk_hit'); return value;
        }
      }
      if (Date.now() < this.retryAt) throw new UpstreamUnavailable();
      return this.scheduler.run(key, entry.priority, async () => {
        if (Date.now() < this.retryAt) throw new UpstreamUnavailable();
        const start = performance.now();
        const signal = AbortSignal.timeout(this.timeout.budget(group));
        let outcome: 'success' | 'timeout' | 'error' = 'error';
        try {
          if (this.credentials.apiKey && !this.credentials.token) query.set('api_key', this.credentials.apiKey);
          const response = await this.fetcher(`https://api.themoviedb.org/3/${path}?${query}`, {
            headers: { accept: 'application/json', ...(this.credentials.token ? { Authorization: `Bearer ${this.credentials.token}` } : {}) }, signal,
          });
          if (response.status === 429) {
            const retry = response.headers.get('retry-after')?.trim() ?? '';
            const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
            this.retryAt = Math.max(this.retryAt, Date.now() + (Number.isFinite(delay) && delay > 0 ? delay : 30_000));
            this.metrics.increment('tmdb.rate_limited'); throw new UpstreamUnavailable();
          }
          if (response.status === 404) { outcome = 'success'; this.memory.delete(key); return undefined; }
          if (!response.ok) throw new UpstreamUnavailable(response.status === 401 ? 'TMDB từ chối API token. Kiểm tra cấu hình máy chủ.' : undefined);
          const data = await response.json();
          if (!data || typeof data !== 'object') throw new UpstreamUnavailable();
          const value = project ? project(data) : data;
          outcome = 'success'; saveMemory(value);
          await this.store?.write(key, value, ttl).catch(() => undefined);
          return value;
        } catch (error) {
          if (signal.aborted) outcome = 'timeout';
          throw error instanceof UpstreamUnavailable ? error : new UpstreamUnavailable();
        } finally {
          const ms = performance.now()-start;
          this.timeout.observe(group,ms,outcome);
          this.metrics.record('tmdb.'+group,ms,outcome!=='success');
        }
      });
    })().catch(error => { if (cached) this.retry.set(key,true); throw error instanceof UpstreamUnavailable ? error : new UpstreamUnavailable(); })
      .finally(() => this.pending.delete(key));
    entry.promise = task; this.pending.set(key,entry);
    if (cached && staleGrace) { this.metrics.increment('tmdb.stale_hit'); void task.catch(()=>{}); return cached.value; }
    this.metrics.increment('tmdb.miss'); return task;
  }
}
