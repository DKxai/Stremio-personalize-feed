import { offerTranslation } from './translation.js';
import { Router, Request, Response, NextFunction } from 'express';
import {
  config,
  AIOStreams,
  SubtitleResponse,
  createLogger,
  StremioTransformer,
} from '@aiostreams/core';
import { trackResource } from '../../middlewares/analytics.js';
import { rawExtras } from '../../utils/extras.js';

const logger = createLogger('server');
const router: Router = Router();

router.use(trackResource('subtitle'));

interface SubtitleParams {
  type: string;
  id: string;
  extras?: string; // optional
}

router.get(
  '/:type/:id{/:extras}.json',
  async (
    req: Request<SubtitleParams>,
    res: Response<SubtitleResponse>,
    next: NextFunction
  ) => {
    if (!req.userData) {
      res.status(200).json(
        StremioTransformer.createDynamicError('subtitles', {
          errorDescription: 'Please configure the addon first',
        })
      );
      return;
    }
    const transformer = new StremioTransformer(req.userData);
    try {
      const { type, id } = req.params;
      const extras = rawExtras(req);

      const engine = await new AIOStreams(req.userData).initialise('subtitles');
      const result = transformer.transformSubtitles(
        await engine.getSubtitles(type, id, extras)
      );
      const uuid = req.userData.uuid;
      if (uuid && req.app.locals.hasTranslation?.(uuid))
        offerTranslation(result, uuid, config.bootstrap.baseUrl);
      res.status(200).json(result);
    } catch (error) {
      let errorMessage =
        error instanceof Error ? error.message : 'Unknown error';
      let errors = [
        {
          description: errorMessage,
        },
      ];
      if (transformer.showError('subtitles', errors)) {
        logger.error(
          `Unexpected error during subtitle retrieval: ${errorMessage}`
        );
        res.status(200).json(
          StremioTransformer.createDynamicError('subtitles', {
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
