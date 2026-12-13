import { Router, Request, Response, NextFunction } from 'express';
import {
  APIError,
  constants,
  createLogger,
  createProxy,
  DebridError,
  decodeFallbackKey,
  decodeFileInfo,
  describeChainItem,
  getPlayChain,
  parsePlaybackUrl,
  resolvePlaybackTarget,
  decodeStoreAuth,
  config as appConfig,
  resolveExternalTarget,
  runPlayChain,
  getSimpleTextHash,
  DistributedLock,
  type FailoverAttempt,
  type FailoverContentType,
  type PlayChainItem,
  type PlaybackTarget,
  maskSensitiveInfo,
  onPlay,
  FeatureControl,
  testQbittorrent,
  isEncrypted,
} from '@aiostreams/core';
import { z, ZodError } from 'zod';
import {
  StaticFiles,
  mapDebridErrorToStaticFile,
} from '../../utils/static-errors.js';
import { corsMiddleware } from '../../middlewares/cors.js';
import { requireAdmin } from '../../middlewares/auth.js';
import { checkDebridAccount } from './debrid-account.js';
import { loginRateLimiter } from '../../middlewares/ratelimit.js';
import { createResponse } from '../../utils/responses.js';
import { RangePins, ReplayLinks, replayKey } from './rd-replay.js';
const replays = new ReplayLinks();
const pins = new RangePins();
const router: Router = Router();
const logger = createLogger('server');

// Owner-only Studio action, before the public playback CORS middleware.
router.post(
  '/account/check',
  requireAdmin,
  loginRateLimiter,
  async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const origin = req.app.locals.personalOrigin;
    if (
      !origin ||
      req.get('origin') !== origin ||
      !req.is('application/json')
    ) {
      res.status(403).json({ status: 'forbidden' });
      return;
    }
    const input = z
      .object({
        service: z.enum(['realdebrid', 'torbox']),
        key: z.string().trim().min(8).max(512),
      })
      .strict()
      .safeParse(req.body);
    if (!input.success || isEncrypted(input.data.key)) {
      res.status(400).json({ status: 'format' });
      return;
    }
    if (FeatureControl.disabledServices.has(input.data.service)) {
      res.status(403).json({ status: 'disabled' });
      return;
    }
    res.json({
      status: await checkDebridAccount(input.data.service, input.data.key),
    });
  }
);

router.use(corsMiddleware);

// HEAD is read-only. A known redirect may be reused, but a probe must never add a download.
router.use((req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'HEAD' && !req.path.startsWith('/playback/')) {
    res.status(405).send('Method not allowed');
  } else {
    next();
  }
});

interface PlaybackParams {
  encryptedStoreAuth: string;
  fallbackKey?: string;
  fileInfo: string;
  metadataId: string;
  filename: string;
}

router.get(
  [
    '/playback/:encryptedStoreAuth/:fallbackKey/:fileInfo/:metadataId/:filename',
    // Legacy
    '/playback/:encryptedStoreAuth/:fileInfo/:metadataId/:filename',
  ],
  async (req: Request<PlaybackParams>, res: Response, next: NextFunction) => {
    try {
      const {
        encryptedStoreAuth,
        fallbackKey,
        fileInfo: fileInfoRaw,
        metadataId,
        filename,
      } = req.params;

      const started = performance.now();
      const target = { encryptedStoreAuth, fileInfoRaw, metadataId, filename };
      const direct =
        !req.query[constants.INTERNAL_PROXY_MARKER] &&
        req.query[constants.PLAY_PATH_MARKER] !== 'jellyfin';
      const key = direct
        ? replayKey(target, fallbackKey, req.userIp)
        : undefined;
      const range = !!req.headers.range;
      const timing = (
        stage: 'reuse' | 'resolve' | 'backup' | 'unavailable'
      ) => {
        const ms = Math.round(performance.now() - started);
        res.setHeader(
          'Server-Timing',
          'studio;dur=' + ms + ';desc="' + stage + '"'
        );
        res.setHeader('Cache-Control', 'private, no-store');
        logger.info({ ms, stage, range }, 'Studio playback');
      };
      const reuse = replays.read(key);
      if (reuse) {
        timing('reuse');
        res.redirect(307, reuse);
        return;
      }
      if (req.method === 'HEAD') {
        res.status(405).end();
        return;
      }
      // Validate the clicked item decodes (preserves the 400 contract) and tells
      // us which kind it is for cross-type filtering.
      const fileInfo = await decodeFileInfo(fileInfoRaw);
      if (!fileInfo) {
        next(
          new APIError(
            constants.ErrorCode.BAD_REQUEST,
            undefined,
            'Failed to parse file info and not found in store.'
          )
        );
        return;
      }
      const clickedType: FailoverContentType =
        fileInfo.type === 'usenet' ? 'usenet' : 'debrid';

      const decodedFbk = decodeFallbackKey(fallbackKey);
      const chain = decodedFbk
        ? await getPlayChain(decodedFbk, clickedType)
        : undefined;
      const fallbacks = chain?.fallbacks ?? [];
      const hasFailover = fallbacks.length > 0;

      if (!hasFailover && !decodedFbk) {
        logger.debug(
          { clickedType, hasFallbackKey: !!fallbackKey },
          'clicked item has no failover chain reference'
        );
      }

      const clientIp = req.userIp;

      const arrivedViaOurProxy = !!req.query[constants.INTERNAL_PROXY_MARKER];
      const playPath =
        req.query[constants.PLAY_PATH_MARKER] === 'jellyfin'
          ? 'jellyfin'
          : 'stremio';
      const proxyConfig = chain?.proxyConfig;

      // Wrap a resolved (CDN) URL in a proxy URL when the source item should be
      // proxied and we didn't arrive via our proxy. Fail-open to the raw URL.
      const maybeProxy = async (
        resolvedUrl: string | undefined,
        itemProxied: boolean | undefined
      ): Promise<string | undefined> => {
        if (!resolvedUrl) return resolvedUrl; // still downloading
        if (arrivedViaOurProxy || !itemProxied || !proxyConfig?.enabled) {
          return resolvedUrl;
        }
        if (resolvedUrl.includes(constants.BUILTIN_PROXY_PATH_PREFIX)) {
          return resolvedUrl;
        }
        try {
          const out = await createProxy(proxyConfig).generateUrls([
            { url: resolvedUrl, filename, type: 'stream' },
          ]);
          if (Array.isArray(out) && out[0]) return out[0];
          logger.warn(
            { err: out && 'error' in out ? out.error : 'no url returned' },
            'failed to proxy failover-resolved url; serving raw url'
          );
        } catch (err: any) {
          logger.warn(
            { err: err?.message ?? String(err) },
            'error proxying failover-resolved url; serving raw url'
          );
        }
        return resolvedUrl; // fail-open
      };

      // Served URL -> what it resolved from, for the media info probe.
      const resolvedFrom = new Map<
        string,
        { target: PlaybackTarget; url: string; index: number }
      >();
      const resolveOwned = async (
        target: PlaybackTarget,
        proxied: boolean | undefined,
        signal?: AbortSignal,
        index = 0
      ): Promise<string | undefined> => {
        const url = await resolvePlaybackTarget(target, { clientIp }, signal);
        const served = await maybeProxy(url, proxied);
        if (url && served) resolvedFrom.set(served, { target, url, index });
        return served;
      };

      // Resolve a chain item (or variant), branching on owned vs external, then
      // proxying the result when configured.
      const resolveTarget =
        (item: PlayChainItem, index: number) =>
        async (signal?: AbortSignal): Promise<string | undefined> => {
          if (item.kind === 'external') {
            return resolveExternalTarget(item.url, { clientIp }, signal).then(
              (url) => maybeProxy(url, item.proxied)
            );
          }
          const target = parsePlaybackUrl(item.url);
          return target
            ? resolveOwned(target, item.proxied, signal, index)
            : Promise.reject(new Error('unparseable fallback url'));
        };

      const attempts: FailoverAttempt[] = [
        {
          label: chain?.clicked
            ? describeChainItem(chain.clicked, 'clicked')
            : describeChainItem({ type: clickedType, filename }, 'clicked'),
          rank: 0,
          resolve: (signal) =>
            resolveOwned(
              { encryptedStoreAuth, fileInfoRaw, metadataId, filename },
              chain?.clickedProxied,
              signal
            ),
        },
        ...fallbacks.map((f, i): FailoverAttempt => ({
          label: describeChainItem(f),
          rank: f.rank,
          resolve: resolveTarget(f, i + 1),
        })),
      ];

      const runCfg = {
        parallel: chain?.parallel ?? 1,
        staggerMs: chain?.staggerMs ?? 0,
        preferredGraceMs: chain?.preferredGraceMs ?? 0,
        maxWaitMs: chain?.maxWaitMs ?? 60_000,
        duplicateStaggerMs: chain?.duplicateStaggerMs ?? 0,
      };

      if (hasFailover) {
        logger.info(
          {
            attempts: attempts.length,
            parallel: runCfg.parallel,
            clickedType,
            chain: attempts.map((a, i) => {
              const label = a.label ?? 'unknown';
              // Index 0 is the clicked item, the fallbacks follow in order.
              // Variants are indented under the release they belong to.
              return i > 0 && fallbacks[i - 1]?.isVariant
                ? `  ↳ ${label}`
                : label;
            }),
          },
          'resolving failover chain'
        );
      } else {
        logger.debug(
          { clickedType, attempt: attempts[0].label },
          'no failover targets; resolving the clicked item only'
        );
      }

      const pinned = hasFailover
        ? pins.read(key, req.headers.range)
        : undefined;
      const selected = pinned !== undefined ? attempts[pinned] : undefined;
      const run = async () => {
        if (!selected) return runPlayChain(attempts, runCfg);
        const hit = await runPlayChain([selected], { ...runCfg, parallel: 1 });
        return { ...hit, failedOver: pinned !== 0 };
      };

      // Share one running chain across concurrent requests for the same click.
      const result = hasFailover
        ? (
            await DistributedLock.getInstance().withLock(
              `failover:${getSimpleTextHash(
                JSON.stringify([
                  encryptedStoreAuth,
                  fileInfoRaw,
                  metadataId,
                  filename,
                  fallbackKey,
                  pinned,
                ])
              )}:${clientIp ?? '-'}`,
              run,
              {
                timeout: Math.max(runCfg.maxWaitMs, 180_000),
                ttl: Math.max(runCfg.maxWaitMs, 185_000),
              }
            )
          ).result
        : await run();

      if (!result.url || result.error) timing('unavailable');
      if (result.error) {
        const err = result.error;
        if (err instanceof DebridError) {
          // A malformed clicked item with no chain to fall back to is a 400,
          // not a static video.
          if (err.code === 'BAD_REQUEST' && !hasFailover) {
            next(
              new APIError(
                constants.ErrorCode.BAD_REQUEST,
                undefined,
                err.message
              )
            );
            return;
          }
          logger.error({ err }, `error during debrid resolve: ${err.message}`);
          res.redirect(307, `/static/${mapDebridErrorToStaticFile(err.code)}`);
          return;
        }
        logger.error(
          { err },
          `got unknown error during debrid resolve: ${err.message}`
        );
        res.redirect(307, `/static/${StaticFiles.INTERNAL_SERVER_ERROR}`);
        return;
      }

      if (!result.url) {
        res.redirect(307, `/static/${StaticFiles.DOWNLOADING}`);
        return;
      }

      logger.debug(
        {
          url: maskSensitiveInfo(result.url),
          label: result.label,
          failedOver: result.failedOver,
        },
        'Debrid resolve succeeded, redirecting'
      );

      const played = resolvedFrom.get(result.url);
      if (
        key &&
        played &&
        !chain?.proxyConfig?.enabled &&
        clickedType === 'debrid' &&
        fileInfo.type === 'torrent' &&
        !fileInfo.private &&
        !fileInfo.autoRemoveDownloads &&
        !fileInfo.cacheAndPlay &&
        decodeStoreAuth(target)?.id === 'realdebrid' &&
        decodeStoreAuth(played.target)?.id === 'realdebrid'
      ) {
        const winner = result.failedOver
          ? await decodeFileInfo(played.target.fileInfoRaw)
          : fileInfo;
        if (
          winner?.type === 'torrent' &&
          !winner.private &&
          !winner.autoRemoveDownloads &&
          !winner.cacheAndPlay
        ) {
          if (hasFailover)
            pins.remember(
              key,
              played.index,
              appConfig.builtins.debrid.playbackLinkValidity
            );
          replays.remember(
            key,
            result.url,
            Math.min(
              appConfig.builtins.debrid.playbackLinkCacheTtl,
              appConfig.builtins.debrid.playbackLinkValidity
            )
          );
        }
      }
      timing(result.failedOver ? 'backup' : 'resolve');
      res.redirect(307, result.url);

      if (played) {
        void onPlay({
          path: playPath,
          target: played.target,
          resolvedUrl: played.url,
          viaProxy:
            arrivedViaOurProxy ||
            result.url.includes(constants.BUILTIN_PROXY_PATH_PREFIX),
        });
      }
    } catch (error: any) {
      if (error instanceof APIError || error instanceof ZodError) {
        next(error);
      } else {
        logger.error(
          { err: error },
          `got unexpected error during debrid resolve: ${error.message}`
        );
        next(
          new APIError(
            constants.ErrorCode.INTERNAL_SERVER_ERROR,
            undefined,
            error.message
          )
        );
      }
    }
  }
);

const QbittorrentTestSchema = z.object({
  url: z.url(),
  username: z.string().min(1),
  password: z.string(),
});

router.post(
  '/qbittorrent/test',
  loginRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const disabled = FeatureControl.disabledServices.get(
        constants.QBITTORRENT_SERVICE
      );
      if (disabled) {
        throw new APIError(constants.ErrorCode.BAD_REQUEST, 403, disabled);
      }
      const input = QbittorrentTestSchema.parse(req.body);
      res
        .status(200)
        .json(
          createResponse({ success: true, data: await testQbittorrent(input) })
        );
    } catch (error) {
      next(error);
    }
  }
);

export default router;
