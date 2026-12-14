import { Router, Request, Response, NextFunction } from 'express';
import {
  AIOStreams,
  MetaResponse,
  createLogger,
  StremioTransformer,
} from '@aiostreams/core';

import { warmMovie } from './merged.js';
import { trackResource } from '../../middlewares/analytics.js';
import { createResponse } from '../../utils/responses.js';

const logger = createLogger('server');
const router: Router = Router();

router.use(trackResource('meta'));

interface MetaParams {
  type: string;
  id: string;
}

router.get(
  '/:type/:id.json',
  async (
    req: Request<MetaParams>,
    res: Response<
      | MetaResponse
      | { meta: null; cacheMaxAge: 0 }
      | ReturnType<typeof createResponse>
    >,
    next: NextFunction
  ) => {
    if (!req.userData) {
      res.status(200).json({
        meta: StremioTransformer.createErrorMeta({
          errorDescription: 'Please configure the addon first',
        }),
      });
      return;
    }
    const transformer = new StremioTransformer(req.userData);
    try {
      const { type, id } = req.params;
      logger.debug('Meta request received', {
        type,
        id,
      });

      if (id.startsWith('aiostreamserror.')) {
        res.status(200).json({
          meta: StremioTransformer.createErrorMeta(
            JSON.parse(decodeURIComponent(id.split('.').slice(1).join('.')))
          ),
        });
        return;
      }

      const user = req.userData;
      const personal =
        req.app.locals.hasPersonal?.(user.uuid) &&
        ['movie', 'series'].includes(type) &&
        /^tt[0-9]{7,10}$/.test(id);
      if (personal && type === 'movie' && !res.locals.batch)
        warmMovie(user, id);

      const configured = async () => {
        const engine = await new AIOStreams(user).initialise('meta');
        const result = await engine.getMeta(type, id);
        return transformer.transformMeta(
          result,
          engine.getStreamContext()?.toFormatterContext(),
          { provideStreamData: true }
        );
      };
      // Give the user's preferred metadata provider a head start. An unavailable
      // provider must not hold the personal fallback behind its entire timeout.
      const primary = configured();
      if (personal) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const fallback = async () => {
          const result = await req.app.locals.personalResource(
            '/meta/' + type + '/' + id + '.json'
          );
          if (
            result.status !== 200 ||
            result.body?.meta?.id !== id ||
            result.body.meta.type !== type
          )
            throw Error('Missing personal metadata');
          return result.body as MetaResponse;
        };
        const delay = Promise.withResolvers<void>();
        timer = setTimeout(delay.resolve, 300);
        const preferred = primary
          .then((value) => {
            if (
              !value?.meta ||
              value.meta.id !== id ||
              value.meta.type !== type
            )
              throw Error('Missing provider metadata');
            return value;
          })
          .catch((error) => {
            delay.resolve();
            throw error;
          });
        try {
          const result = await Promise.any([
            preferred,
            delay.promise.then(fallback),
          ]);
          res.status(200).json(result);
        } catch {
          res.status(200).json({ meta: null, cacheMaxAge: 0 });
        } finally {
          clearTimeout(timer);
        }
        return;
      }
      const transformed = await primary;
      if (!transformed) {
        res.status(404).json(
          createResponse({
            success: false,
            error: {
              code: 'NOT_FOUND',
              message: 'no addon to handle meta resource',
            },
          })
        );
      } else {
        res.status(200).json(transformed);
      }
    } catch (error) {
      next(error);
    }
  }
);

export default router;
