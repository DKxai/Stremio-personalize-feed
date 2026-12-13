import { snapshotPool, pipeSnapshots } from './snapshots.js';
import { offerTranslation, canTranslate } from './translation.js';
import { Router, Request, Response, NextFunction } from 'express';
import {
  config,
  subtitleLanguage,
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
type Found = Awaited<ReturnType<AIOStreams['progressiveSubtitles']>>;
const lookups = snapshotPool<Found>(
  48,
  6500,
  90000,
  (value) => value.data.length > 0
);
function lookup(user: UserData, type: string, id: string, extras?: string) {
  return lookups([user, type, id, extras], async (publish) => {
    let emitted = false;
    const result = await new AIOStreams(user).progressiveSubtitles(
      type,
      id,
      extras,
      true,
      (found) => {
        emitted = true;
        publish(found);
      }
    );
    if (!emitted && result.errors.length) publish(result);
  });
}

// Only discover tracks here. AI tickets are issued after a consent check in the subtitle route.
export function warmSubtitles(user: UserData, type: string, id: string) {
  lookup(user, type, id);
}

// Some native players render the addon name and group solely by lang. Keep
// the original ISO tracks for auto-selection and offer named groups as well.
function namedTracks(tracks: SubtitleResponse['subtitles']) {
  return tracks.flatMap((track) => {
    const lang = subtitleLanguage(track.lang);
    if (
      !['vietnamese', 'english'].includes(lang) ||
      !track.provider ||
      track.source === 'other'
    )
      return [];
    const label =
      (lang === 'vietnamese' ? 'Tiếng Việt' : 'English') +
      ' · ' +
      track.provider;
    return [{ ...track, id: 'named-' + track.id, lang: label, label }];
  });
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
    res: Response<SubtitleResponse & { cacheMaxAge?: number }>,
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
      const embedded = process.env.PERSONAL_HUB_EMBEDDED === 'true';
      const instant =
        embedded && !batch && process.env.STUDIO_MERGED_MODE !== 'complete';
      const interactive =
        !batch &&
        req.accepts('application/json', 'application/x-ndjson') ===
          'application/x-ndjson';
      const job = lookup(req.userData, type, id, extras);
      const format = (found: Found): SubtitleResponse => {
        const result = transformer.transformSubtitles({
          ...found,
          data: [...found.data],
          errors: split ? [] : found.errors,
        });
        if (
          uuid &&
          ai &&
          (!split || batch === 'ai') &&
          req.app.locals.hasTranslation?.(uuid)
        )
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
        return result;
      };
      if (interactive) {
        pipeSnapshots(res, job, format);
        return;
      }
      const found = await job.read((value) =>
        instant
          ? value.data.length > 0
          : split
            ? value.data.some((s) =>
                batch === 'ai'
                  ? canTranslate(s)
                  : s.source === (batch === 'now' ? 'other' : batch)
              )
            : batch === 'uhd' &&
              value.data.some((s) => subtitleLanguage(s.lang) === 'vietnamese')
      );
      const result = found ? format(found) : { subtitles: [] };
      if (embedded && !batch && process.env.STUDIO_SUBTITLE_LABELS !== 'iso')
        result.subtitles.push(...namedTracks(result.subtitles));
      res
        .vary('Accept')
        .set({
          'Cache-Control': 'private, no-store',
          'X-Studio-Results': !job.end
            ? 'partial'
            : job.end === 'done'
              ? 'complete'
              : job.end,
        })
        .status(200)
        .json({ ...result, cacheMaxAge: 0 });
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
