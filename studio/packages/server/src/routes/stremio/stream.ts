import { Router, Request, Response, NextFunction } from 'express';
import {
  AIOStreams,
  AIOStreamResponse,
  config as appConfig,
  createLogger,
  createRdStarter,
  StremioTransformer,
} from '@aiostreams/core';
import { trackResource } from '../../middlewares/analytics.js';

import { stremioStreamRateLimiter } from '../../middlewares/ratelimit.js';
import { subBatches } from '@aiostreams/core';
import { setImmediate } from 'node:timers/promises';
import { pipeSnapshots } from './snapshots.js';
import { warmSubtitles } from './subtitle.js';
import { progressivePage } from './progressive.js';
import { merged, mergedEnabled } from './merged.js';

const router: Router = Router();
const logger = createLogger('server');

router.use(trackResource('stream'));

interface StreamParams {
  [key: string]: string;
  type: string;
  id: string;
}

router.get(
  '/:type/:id.json',
  async (
    req: Request<StreamParams>,
    res: Response<AIOStreamResponse & { cacheMaxAge?: number }>,
    next: NextFunction
  ) => {
    // Check if we have user data (set by middleware in authenticated routes)
    if (!req.userData) {
      // Return a response indicating configuration is needed
      res.status(200).json(
        StremioTransformer.createDynamicError('stream', {
          errorDescription: 'Please configure the addon first',
        })
      );
      return;
    }
    const transformer = new StremioTransformer(req.userData);

    const provideSetting = appConfig.api.provideStreamData;
    const provideStreamData =
      provideSetting === null
        ? (req.headers['user-agent']?.startsWith('AIO') ?? false)
        : typeof provideSetting === 'boolean'
          ? provideSetting
          : provideSetting.includes(req.requestIp || '');

    try {
      const { type, id } = req.params;

      if (res.locals.batch) {
        if (Object.hasOwn(subBatches, res.locals.batch)) {
          res.status(404).end();
          return;
        }
        res
          .set('Cache-Control', 'private, no-store')
          .json(
            await progressivePage(
              req.userData,
              type,
              id,
              provideStreamData,
              res.locals.batch === 'uhd' ? 'now' : res.locals.batch,
              () => stremioStreamRateLimiter.tryConsume(req)
            )
          );
        return;
      }

      const user = req.userData;
      const interactive =
        req.accepts('application/json', 'application/x-ndjson') ===
        'application/x-ndjson';
      const instant =
        mergedEnabled(user) &&
        !provideStreamData &&
        ['movie', 'series', 'anime'].includes(type);
      if (interactive || instant) {
        const job = merged(user, type, id);
        if (user.rdQuickPlay) {
          void job
            .read((v) => v.rows.length > 0)
            .then((value) => {
              if (value?.deferred)
                createRdStarter(user, type, id)?.(value.deferred);
            })
            .catch(() => {});
        }
        if (interactive) {
          pipeSnapshots(res, job, ({ rows }) => ({ streams: rows }));
          return;
        }
        await job.read((value) => value.rows.length > 0);
        // Coalesce providers finishing this turn, without a network grace period.
        if (!job.end) await setImmediate();
        const streams = [...(job.latest?.result.streams ?? [])];
        const pending = !job.end;
        if (
          pending &&
          streams.length &&
          /^[a-z0-9_-]+(?::[a-z0-9_-]+){0,3}$/i.test(id)
        ) {
          const more = new URL(
            '/stremio/configure',
            appConfig.bootstrap.baseUrl
          );
          more.searchParams.set('watch', type + '/' + id);
          streams.push({
            name: 'Nguồn ngay · Xem thêm',
            description: 'Mở Studio để xem những nguồn và phụ đề đến sau.',
            externalUrl: more.href,
          });
        }
        res
          .vary('Accept')
          .set({
            'Cache-Control': 'private, no-store',
            'X-Studio-Results': pending
              ? 'partial'
              : job.end === 'done'
                ? 'complete'
                : job.end!,
          })
          .json({ streams, cacheMaxAge: 0 });
        if (streams.length && process.env.STUDIO_PREFETCH_SUBTITLES !== 'false')
          warmSubtitles(user, type, id);
        return;
      }

      const aiostreams = await new AIOStreams(req.userData).initialise(
        'stream'
      );

      const disableAutoplay = await aiostreams.shouldStopAutoPlay(type, id);

      const response = await aiostreams.getStreams(id, type);
      const streamContext = aiostreams.getStreamContext();

      if (!streamContext) {
        throw new Error('Stream context not available');
      }

      const result = await transformer.transformStreams(
        response,
        streamContext.toFormatterContext(response.data.streams),
        { provideStreamData, disableAutoplay }
      );
      res.status(200).json(result);
      if (!provideStreamData && result.streams.length)
        createRdStarter(user, type, id)?.(response.data.streams[0]);
    } catch (error) {
      let errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      let errors = [
        {
          description: errorMessage,
        },
      ];
      if (transformer.showError('stream', errors)) {
        logger.error(
          `Unexpected error during stream retrieval: ${errorMessage}`,
          error
        );
        res.status(200).json(
          StremioTransformer.createDynamicError('stream', {
            errorDescription: errorMessage,
          })
        );
        return;
      }
      next(error);
    }
  }
);

export default router;
