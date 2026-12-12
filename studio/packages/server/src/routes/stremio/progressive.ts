import { createHash } from 'node:crypto';
import {
  AIOStreams,
  StremioTransformer,
  batchIds,
  type AIOStreamResponse,
  type Batch,
  type ParsedStream,
  type UserData,
  type AIOStreamsError,
} from '@aiostreams/core';

type Page = ReturnType<typeof Promise.withResolvers<AIOStreamResponse>>;
type Job = { pages: Map<Batch, Page>; expires: number };
const jobs = new Map<string, Job>();

function tier(s: ParsedStream): Batch[] {
  const height = parseInt(s.parsedFile?.resolution ?? '', 10);
  if (height >= 2160) return ['uhd', 'uhd2'];
  if (height >= 1080) return ['fhd', 'fhd2'];
  return ['hd'];
}

function identity(s: ParsedStream) {
  const hash = s.torrent?.infoHash;
  if (hash)
    return JSON.stringify([
      s.type,
      s.service?.id,
      hash.toLowerCase(),
      s.torrent?.fileIdx ?? 0,
    ]);
  return JSON.stringify([
    s.type,
    s.url || s.nzbUrl || s.id,
    s.requestHeaders,
    s.responseHeaders,
  ]);
}

// Only completed, immutable Stremio responses live in the short replay cache.
// A client may start the six HTTP requests in any order, including after a hit.
export function progressivePage(
  user: UserData,
  type: string,
  id: string,
  provideStreamData: boolean,
  batch: Batch,
  allow: () => Promise<boolean>
) {
  const key = createHash('sha256')
    .update(JSON.stringify([user, type, id, provideStreamData]))
    .digest('hex');
  for (const [k, job] of jobs) if (job.expires <= Date.now()) jobs.delete(k);
  const existing = jobs.get(key);
  if (existing) return existing.pages.get(batch)!.promise;
  if (jobs.size >= 32) {
    const done = [...jobs.entries()].find(([, j]) =>
      Number.isFinite(j.expires)
    );
    if (!done) return Promise.resolve({ streams: [] });
    jobs.delete(done[0]);
  }

  const pages = new Map(
    batchIds.map((b) => [b, Promise.withResolvers<AIOStreamResponse>()])
  );
  const job = { pages, expires: Infinity };
  jobs.set(key, job);
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    for (const page of pages.values()) page.resolve({ streams: [] });
    job.expires = Date.now() + 15000;
    setTimeout(() => {
      if (jobs.get(key) === job) jobs.delete(key);
    }, 15000).unref();
  };
  const timer = setTimeout(finish, 30000);
  timer.unref();
  void allow()
    .then((ok) => {
      if (!ok) return;
      return collect(user, type, id, provideStreamData, (b, data) => {
        if (!closed) pages.get(b)!.resolve(data);
      });
    })
    .catch(() => {
      pages.get('more')!.resolve(
        StremioTransformer.createDynamicError('stream', {
          errorDescription: 'Không tải được nguồn. Hãy thử lại.',
        })
      );
    })
    .finally(() => {
      clearTimeout(timer);
      finish();
    });
  return pages.get(batch)!.promise;
}

async function collect(
  user: UserData,
  type: string,
  id: string,
  provideStreamData: boolean,
  publish: (b: Batch, result: AIOStreamResponse) => void
) {
  const base = new AIOStreams(user);
  const autoplay = base.shouldStopAutoPlay(type, id).catch(() => true);
  const transformer = new StremioTransformer(user);
  const providers = await base.streamProviders(type, id);
  const used = new Set<Batch>();
  const sent: ParsedStream[] = [];
  const keys = new Set<string>();
  const candidates = new Map<string, ParsedStream>();
  const errors: AIOStreamsError[] = [];
  const stats: { title: string; description: string; forced?: boolean }[] = [];
  let last: AIOStreams | undefined;

  async function emit(
    engine: AIOStreams,
    batch: Batch,
    streams: ParsedStream[]
  ) {
    const final = batch === 'more';
    const result = await transformer.transformStreams(
      {
        success: true,
        data: { streams, statistics: final ? stats : [] },
        errors: final ? errors : [],
      },
      engine.getStreamContext()!.toFormatterContext(streams),
      { provideStreamData, disableAutoplay: await autoplay }
    );
    used.add(batch);
    sent.push(...streams);
    streams.forEach((s) => keys.add(identity(s)));
    publish(batch, result);
  }

  // Run TorBox checks, filters, sort and failover independently. Only publication
  // is serialized so concurrent completions cannot claim the same slot twice.
  let queue = Promise.resolve();
  await Promise.all(
    providers.map(async (pending) => {
      try {
        const engine = await pending;
        if (!engine) return;
        const response = await engine.getStreams(id, type);
        queue = queue
          .then(async () => {
            last = engine;
            errors.push(...response.errors);
            stats.push(...response.data.statistics);
            const ready = response.data.streams.filter((s) => {
              const key = identity(s);
              if (candidates.has(key)) return false;
              candidates.set(key, s);
              return true;
            });
            const eligible = await base.limitStreams([...sent, ...ready]);
            const cap = user.resultLimits?.global || Infinity;
            let slots = cap - sent.length;
            const groups = new Map<Batch, ParsedStream[]>();
            for (const stream of eligible.slice(sent.length)) {
              if (['info', 'error', 'statistic'].includes(stream.type))
                continue;
              const slot = tier(stream).find((b) => !used.has(b));
              if (!slot) continue;
              const list = groups.get(slot) ?? [];
              // Leave space for a higher-quality release from a later provider.
              if (providers.length > 1 && list.length >= 2) continue;
              // A fast lower tier must not consume the final slot before 4K.
              if (
                providers.length > 1 &&
                slots <= 1 &&
                !slot.startsWith('uhd') &&
                !used.has('uhd')
              )
                continue;
              slots--;
              list.push(stream);
              groups.set(slot, list);
            }
            await Promise.all(
              [...groups].map(([slot, list]) => emit(engine, slot, list))
            );
          })
          .catch(() => {
            errors.push({ description: 'Không định dạng được nguồn.' });
          });
      } catch {
        errors.push({ description: 'Một nguồn không phản hồi.' });
      }
    })
  );
  await queue;
  if (!last) throw Error('No provider completed');
  const ranked = await last.rankStreams(
    [...candidates.values()].filter((s) => !keys.has(identity(s)))
  );
  const remaining = (await base.limitStreams([...sent, ...ranked])).slice(
    sent.length
  );
  await emit(last, 'more', remaining);
}
