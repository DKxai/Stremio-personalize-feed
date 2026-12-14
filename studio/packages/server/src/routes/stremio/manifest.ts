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
        // Clients may only consult the first resource with a given name.
        // Keep existing movie providers reachable and route pf-tv- through the owner binding.
        for (const name of ['stream', 'meta'] as const) {
          const types = new Set<string>(
            name === 'meta' ? ['tv', 'movie', 'series'] : ['tv']
          );
          const prefixes = new Set<string>(
            name === 'meta' ? ['pf-tv-', 'tt'] : ['pf-tv-']
          );
          let unrestricted = false;
          base.resources = base.resources.filter((r) => {
            if ((typeof r === 'string' ? r : r.name) !== name) return true;
            for (const type of typeof r === 'string' ? base.types : r.types)
              types.add(type);
            if (typeof r === 'string' || !r.idPrefixes?.length)
              unrestricted = true;
            else for (const prefix of r.idPrefixes) prefixes.add(prefix);
            return false;
          });
          // Stremio must send an IMDb request before Studio can translate it
          // for a provider which only advertises TMDB identifiers.
          if (name === 'stream' && (prefixes.has('tmdb') || prefixes.has('tmdb:'))) {
            prefixes.add('tt');
          }
          base.resources.push({
            name,
            types: [...types],
            ...(!unrestricted ? { idPrefixes: [...prefixes] } : {}),
          });
        }
        for (const resource of personal.resources) {
          if (
            !['catalog', 'meta', 'stream'].includes(
              typeof resource === 'string' ? resource : resource.name
            )
          )
            base.resources.push(resource);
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
