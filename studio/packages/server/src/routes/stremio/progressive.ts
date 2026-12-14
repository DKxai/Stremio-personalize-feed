import { createHash } from 'node:crypto';
import {
  AIOStreams,
  createRdStarter,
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

// Share the same in-flight job and replay the completed pages briefly.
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

export type LiveRow = {
  title: string;
  detail: string;
  resolution?: string;
  url?: string;
};
export async function collect(
  user: UserData,
  type: string,
  id: string,
  provideStreamData: boolean,
  publish: (b: Batch, result: AIOStreamResponse) => void,
  preview?: (rows: LiveRow[], result: AIOStreamResponse, best: ParsedStream) => void
) {
  const base = new AIOStreams(user);
  const prepareRD = createRdStarter(user, type, id);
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
  let published = false;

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
    if (batch === 'now' && result.streams.length) prepareRD?.(streams[0]);
  }

  // Run provider checks, filters, sort and failover independently. Only publication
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
            if (!ready.length) return;
            if (preview) {
              // The Studio client can replace the list as better releases arrive.
              const ranked = await engine.rankStreams([...candidates.values()]);
              const best = (await base.limitStreams(ranked)).filter(
                (s) => !['info', 'statistic', 'error'].includes(s.type)
              );
              if (best.length) {
                const result = await transformer.transformStreams(
                  {
                    success: true,
                    data: { streams: best, statistics: [] },
                    errors: [],
                  },
                  engine.getStreamContext()!.toFormatterContext(best),
                  { provideStreamData: false, disableAutoplay: await autoplay }
                );
                if (!result.streams.length) return;
                preview(
                  result.streams.slice(0, 80).map((stream, i) => ({
                    title: stream.name || 'Nguồn phát',
                    detail:
                      stream.description ||
                      stream.behaviorHints?.filename ||
                      '',
                    resolution: best[i]?.parsedFile?.resolution,
                    url:
                      stream.url?.startsWith('https://') &&
                      !stream.behaviorHints?.proxyHeaders
                        ? stream.url
                        : undefined,
                  })),
                  result,
                  best[0]!
                );
                if (!published) prepareRD?.(best[0]);
                published = true;
              }
              return;
            }
            // Stremio responses cannot be rewritten. Always release the first
            // playable provider on the primary URL, even if it only has HD.
            const eligible = (await base.limitStreams([...sent, ...ready]))
              .slice(sent.length)
              .filter((s) => !['info', 'error', 'statistic'].includes(s.type));
            if (!eligible.length) return;
            const high = (s: ParsedStream) =>
              parseInt(s.parsedFile?.resolution ?? '', 10) >= 2160;
            const slot: Batch | undefined = !used.has('now')
              ? 'now'
              : !used.has('uhd2') && eligible.some(high)
                ? 'uhd2'
                : (['fhd', 'fhd2', 'hd'] as Batch[]).find((b) => !used.has(b));
            if (!slot) return;
            const cap = user.resultLimits?.global || Infinity;
            const reserve =
              providers.length > 1 &&
              !sent.some(high) &&
              !eligible.some(high) &&
              cap > 1
                ? 1
                : 0;
            const count = Math.max(0, cap - sent.length - reserve);
            const page = (
              slot === 'uhd2' ? eligible.filter(high) : eligible
            ).slice(0, count);
            if (page.length) await emit(engine, slot, page);
            if (slot === 'uhd2') {
              const next = (['fhd', 'fhd2', 'hd'] as Batch[]).find(
                (b) => !used.has(b)
              );
              const others = eligible
                .filter((s) => !high(s))
                .slice(0, count - page.length);
              if (next && others.length) await emit(engine, next, others);
            }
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
  if (preview) {
    if (errors.length && !published)
      throw Error('No provider returned sources');
    return;
  }
  const ranked = await last.rankStreams(
    [...candidates.values()].filter((s) => !keys.has(identity(s)))
  );
  const remaining = (await base.limitStreams([...sent, ...ranked])).slice(
    sent.length
  );
  await emit(last, 'more', remaining);
}
