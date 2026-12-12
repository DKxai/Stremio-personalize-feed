import { Router, Request, Response, NextFunction } from 'express';
import {
  AIOStreams,
  AIOStreamResponse,
  config as appConfig,
  createLogger,
  StremioTransformer,
} from '@aiostreams/core';
import { trackResource } from '../../middlewares/analytics.js';

import { stremioStreamRateLimiter } from '../../middlewares/ratelimit.js';
import { subBatches } from '@aiostreams/core';
import { collect, progressivePage } from './progressive.js';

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
    res: Response<AIOStreamResponse>,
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

      if (!res.locals.batch && req.get('accept') === 'application/x-ndjson') {
        res.set({
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'private, no-store, no-transform',
          'X-Accel-Buffering': 'no',
        });
        res.flushHeaders();
        const started = performance.now();
        const write = (event: object) => {
          if (!res.destroyed && !res.writableEnded)
            res.write(
              JSON.stringify({
                ...event,
                ms: Math.round(performance.now() - started),
              }) + '\n'
            );
        };
        const timer = setTimeout(() => {
          write({ timeout: true });
          res.end();
        }, 30000);
        try {
          await collect(
            req.userData,
            type,
            id,
            false,
            () => {},
            (streams) => write({ streams })
          );
          write({ done: true });
        } catch {
          write({ failed: true });
        } finally {
          clearTimeout(timer);
          if (!res.writableEnded) res.end();
        }
        return;
      }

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

      const aiostreams = await new AIOStreams(req.userData).initialise(
        'stream'
      );

      const disableAutoplay = await aiostreams.shouldStopAutoPlay(type, id);

      const response = await aiostreams.getStreams(id, type);
      const streamContext = aiostreams.getStreamContext();

      if (!streamContext) {
        throw new Error('Stream context not available');
      }

      res
        .status(200)
        .json(
          await transformer.transformStreams(
            response,
            streamContext.toFormatterContext(response.data.streams),
            { provideStreamData, disableAutoplay }
          )
        );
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
