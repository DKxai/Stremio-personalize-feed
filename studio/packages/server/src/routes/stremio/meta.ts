import { Router, Request, Response, NextFunction } from 'express';
import {
  AIOStreams,
  MetaResponse,
  createLogger,
  StremioTransformer,
} from '@aiostreams/core';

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
    res: Response<MetaResponse | ReturnType<typeof createResponse>>,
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

      const aiostreams = new AIOStreams(req.userData);
      await aiostreams.initialise('meta');

      const meta = await aiostreams.getMeta(type, id);
      const streamContext = aiostreams.getStreamContext();

      const transformed = await transformer.transformMeta(
        meta,
        streamContext?.toFormatterContext(),
        {
          provideStreamData: true,
        }
      );
      if (!transformed && req.app.locals.hasPersonal?.(req.userData.uuid) &&
          ['movie','series'].includes(type) && /^tt[0-9]{7,10}$/.test(id)) {
        const result=await req.app.locals.personalResource('/meta/'+type+'/'+id+'.json');
        res.status(result.status).json(result.body);
        return;
      }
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
