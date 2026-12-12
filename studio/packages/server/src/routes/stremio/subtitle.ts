import { createHash } from 'node:crypto';
import { offerTranslation } from './translation.js';
import { Router, Request, Response, NextFunction } from 'express';
import {
  config,
  subBatches,
  type UserData,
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

// Native source entries may be requested concurrently or sequentially. Share
// discovery but never cache AI tickets or consent with the provider payload.
type Found = ReturnType<AIOStreams['progressiveSubtitles']>;
const lookups = new Map<string, Found>();
function lookup(
  user: UserData,
  type: string,
  id: string,
  extras: string | undefined,
  complete: boolean
) {
  const key = createHash('sha256')
    .update(JSON.stringify([user, type, id, extras, complete]))
    .digest('hex');
  const existing = lookups.get(key);
  if (existing) return existing;
  const task = new AIOStreams(user).progressiveSubtitles(
    type,
    id,
    extras,
    complete
  );
  if (lookups.size < 48) {
    lookups.set(key, task);
    const clear = () => {
      if (lookups.get(key) === task) lookups.delete(key);
    };
    void task.then((result) => {
      if (!result.data.length) clear();
      else setTimeout(clear, 12000).unref();
    }, clear);
  }
  return task;
}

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

      const batch = res.locals.batch;
      const uuid = req.userData.uuid;
      const ai = uuid && req.app.locals.hasTranslation?.(uuid);
      if (
        batch &&
        !['now', 'uhd'].includes(batch) &&
        !Object.hasOwn(subBatches, batch)
      ) {
        res.status(404).end();
        return;
      }
      if (batch === 'ai' && !ai) {
        res.json({ subtitles: [] });
        return;
      }
      const split = !!batch && batch !== 'uhd';
      const found = await lookup(req.userData, type, id, extras, split || !!ai);
      const result = transformer.transformSubtitles({
        ...found,
        data: [...found.data],
        errors: split ? [] : found.errors,
      });
      if (uuid && ai && (!split || batch === 'ai'))
        offerTranslation(
          result,
          uuid,
          config.bootstrap.baseUrl,
          req.app.locals.translationAccount(uuid)
        );
      if (split)
        result.subtitles = result.subtitles.filter(
          (s) => s.source === (batch === 'now' ? 'other' : batch)
        );
      res.set('Cache-Control', 'private, no-store');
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
