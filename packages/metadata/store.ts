import type { PrismaClient } from '@prisma/client';
import type { Title, MediaType } from '../shared/types.js';

/** Bounded SQLite caches survive restarts. Expired upstream responses are never served as live data. */
export class MetadataStore {
  private writes = 0;
  private cleanup?: Promise<void>;
  constructor(private readonly db: PrismaClient) {}
  private async maintain() {
    if (++this.writes < 100) return;
    this.writes = 0;
    if (!this.cleanup) this.cleanup = this.prune().finally(() => { this.cleanup = undefined; });
    await this.cleanup;
  }
  async read(key: string): Promise<unknown | undefined> {
    const row = await this.db.externalCache.findUnique({ where: { key } });
    if (!row || row.expiresAt.getTime() <= Date.now()) return undefined;
    try { return JSON.parse(row.payload); } catch { return undefined; }
  }
  async write(key: string, value: unknown, ttl: number): Promise<void> {
    const payload = JSON.stringify(value);
    if (payload.length > 250_000) return;
    const data = { payload, expiresAt: new Date(Date.now() + ttl) };
    await this.db.externalCache.upsert({ where: { key }, create: { key, ...data }, update: data });
    await this.maintain();
  }
  async save(title: Title, region: string): Promise<void> {
    const key = `${region}:${title.type}:${title.id}`;
    const data = { imdbId: title.id, type: title.type, payload: JSON.stringify(title) };
    await this.db.movieMetadata.upsert({ where: { key }, create: { key, ...data }, update: data });
    await this.maintain();
  }
  async titles(ids: string[], region: string): Promise<Title[]> {
    if (!ids.length) return [];
    const rows = await this.db.movieMetadata.findMany({
      where: { imdbId: { in: ids }, key: { startsWith: region + ':' } },
      select: { key: true, payload: true },
    });
    const titles: Title[] = [];
    for (const row of rows) {
      try {
        const title = JSON.parse(row.payload) as Title;
        if (row.key === `${region}:${title.type}:${title.id}` && Array.isArray(title.genres)
          && Array.isArray(title.cast) && Array.isArray(title.directors) && Array.isArray(title.keywords)) {
          titles.push(title);
        }
      } catch { /* Skip a corrupt cached record independently of the rest. */ }
    }
    return titles;
  }
  async title(id: string, type?: MediaType, region = 'US'): Promise<Title | undefined> {
    const row = type
      ? await this.db.movieMetadata.findUnique({ where: { key: `${region}:${type}:${id}` } })
      : await this.db.movieMetadata.findFirst({ where: { imdbId: id, key: { startsWith: region + ':' } } });
    if (!row) return undefined;
    try { return JSON.parse(row.payload) as Title; } catch { return undefined; }
  }
  async prune(): Promise<void> {
    await this.db.externalCache.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    await this.pruneCache('tmdb:', 1200);
    await this.pruneCache('catalog:', 150);
    await this.pruneCache('home:', 200);
    await this.pruneCache('episodes:', 48);
    await this.pruneCache('movie:', 80);
    const titles = await this.db.movieMetadata.findMany({ select: { key: true }, orderBy: { updatedAt: 'desc' }, skip: 2000 });
    for (let i = 0; i < titles.length; i += 200) await this.db.movieMetadata.deleteMany({ where: { key: { in: titles.slice(i, i + 200).map(r => r.key) } } });
  }
  private async pruneCache(prefix: string, keep: number) {
    const expired = await this.db.externalCache.findMany({
      where: { key: { startsWith: prefix } },
      select: { key: true },
      orderBy: [{ updatedAt: 'desc' }, { key: 'asc' }],
      skip: keep,
    });
    for (let i = 0; i < expired.length; i += 200) {
      await this.db.externalCache.deleteMany({ where: { key: { in: expired.slice(i, i + 200).map(row => row.key) } } });
    }
  }

}
