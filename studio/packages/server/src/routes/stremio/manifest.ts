import { Router, Request, Response, NextFunction } from 'express';
import {
  AIOStreams,
  APIError,
  config as appConfig,
  constants,
  UserData,
  userScopeIdSuffix,
  batchManifest,
} from '@aiostreams/core';
import { Manifest } from '@aiostreams/core';
import { createLogger } from '@aiostreams/core';

const logger = createLogger('server');
const router: Router = Router();

export default router;

const manifest = async (
  config?: UserData,
  exclude?: Parameters<AIOStreams['getCatalogs']>[0]
): Promise<Manifest> => {
  let addonId = appConfig.branding.addonId;
  if (config) {
    addonId = addonId += `.${userScopeIdSuffix(config)}`;
  }
  let catalogs: Manifest['catalogs'] = [];
  let resources: Manifest['resources'] = [];
  let addonCatalogs: Manifest['addonCatalogs'] = [];
  let epgProvider = false;
  let catchupDays = 0;
  if (config) {
    const aiostreams = new AIOStreams(config, { skipFailedAddons: true });

    await aiostreams.initialise();

    catalogs = aiostreams.getCatalogs(exclude);
    resources = aiostreams.getResources();
    addonCatalogs = aiostreams.getAddonCatalogs();
    epgProvider = aiostreams.isEpgProvider();
    catchupDays = aiostreams.catchupDays();
  }
  return {
    name: config?.addonName || appConfig.branding.addonName,
    id: addonId,
    version:
      appConfig.bootstrap.version === 'unknown'
        ? '0.0.0'
        : appConfig.bootstrap.version,
    description: config?.addonDescription || appConfig.bootstrap.description,
    catalogs,
    resources,
    types: resources.reduce((types, resource) => {
      const resourceTypes =
        typeof resource === 'string' ? [resource] : resource.types;
      return [...new Set([...types, ...resourceTypes])];
    }, [] as string[]),
    logo:
      config?.addonLogo ||
      `${appConfig.bootstrap.baseUrl}/logo${
        appConfig.branding.alternateDesign ? '_alt' : ''
      }.png`,
    background: config?.addonBackground,
    behaviorHints: {
      configurable: true,
      configurationRequired: config ? false : true,
      ...(epgProvider && { epgProvider }),
      ...(catchupDays && { catchupDays }),
    },
    addonCatalogs,
    stremioAddonsConfig:
      appConfig.api.stremioAddonsConfigIssuer &&
      appConfig.api.stremioAddonsConfigSignature
        ? {
            issuer: appConfig.api.stremioAddonsConfigIssuer,
            signature: appConfig.api.stremioAddonsConfigSignature,
          }
        : undefined,
  };
};

router.get(
  '/',
  async (req: Request, res: Response<Manifest>, next: NextFunction) => {
    logger.info({ uuid: req.userData?.uuid }, 'received request for manifest');
    try {
      const base = await manifest(
        req.userData,
        req.app.locals.hasPersonal?.(req.userData?.uuid)
          ? req.app.locals.isAggregatedSport
          : undefined
      );
      if (req.userData && req.app.locals.hasPersonal?.(req.userData.uuid)) {
        const personal: Manifest = await req.app.locals.personalManifest();
        base.types = [...new Set([...base.types, ...personal.types])];
        base.catalogs = [
          ...personal.catalogs,
          ...base.catalogs.filter((c) => !c.id.startsWith('pf-')),
        ];
        // One unrestricted catalog capability covers both Studio and the
        // embedded rows. Some clients only consider the first resource by name.
        base.resources = base.resources.filter(
          (r) => (typeof r === 'string' ? r : r.name) !== 'catalog'
        );
        base.resources.unshift('catalog');
        for (const resource of personal.resources) {
          // The feed advertises an optional movie bridge. Ignore it to avoid
          // registering a second movie playback path or a recursive lookup.
          if (typeof resource !== 'string' && resource.name === 'stream') {
            base.resources.push({
              name: 'stream',
              types: ['tv'],
              idPrefixes: ['pf-tv-'],
            });
          } else if (typeof resource !== 'string' && resource.name === 'meta') {
            base.resources.push({
              name: 'meta',
              types: ['tv'],
              idPrefixes: ['pf-tv-'],
            });
            for (const type of ['movie', 'series']) {
              if (
                !base.resources.some((r) =>
                  typeof r === 'string'
                    ? r === 'meta'
                    : r.name === 'meta' && r.types.includes(type)
                )
              )
                base.resources.push({
                  name: 'meta',
                  types: [type],
                  idPrefixes: ['tt'],
                });
            }
          } else if (resource !== 'catalog') base.resources.push(resource);
        }
      }
      res
        .set('Cache-Control', 'private, no-store')
        .status(200)
        .json(res.locals.batch ? batchManifest(base, res.locals.batch) : base);
    } catch (error) {
      logger.error(`Failed to generate manifest: ${error}`);
      next(new APIError(constants.ErrorCode.INTERNAL_SERVER_ERROR));
    }
  }
);
