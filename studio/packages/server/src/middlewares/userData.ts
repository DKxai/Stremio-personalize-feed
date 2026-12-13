import { createHash } from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import {
  createLogger,
  catalogPosters,
  APIError,
  constants,
  decryptString,
  validateConfig,
  Resource,
  StremioTransformer,
  UserRepository,
  Env,
  isConfigUuid,
  resolveConfigAlias,
  activateVariants,
  recordClientAgent,
  resolveVariantSelector,
  logVariantNotes,
  VARIANT_QUERY_PARAM,
  VARIANT_PATH_PARAM,
} from '@aiostreams/core';
import { syncUserDataUrls } from '../utils/syncUserData.js';
import { buildVariantRequestContext } from '../utils/variant-context.js';

const logger = createLogger('server');

// Companion requests have already authenticated and resolved variants. Share
// only in-flight work for identical effective configs, including client IP.
type Config = Parameters<typeof syncUserDataUrls>[0];
const validating = new Map<string, Promise<Config>>();
async function readConfig(config: Config, resource: string, batch: boolean) {
  const run = async () => validateConfig(await syncUserDataUrls(config), {
    skipVariantValidation: true,
    resourceRead: ['stream', 'subtitles', 'meta', 'catalog', 'manifest.json'].includes(resource),
    skipErrorsFromAddonsOrProxies: true,
    decryptValues: true,
  });
  if (!batch || resource !== 'stream') return run();
  const key = createHash('sha256').update(JSON.stringify(config)).digest('hex');
  let pending = validating.get(key);
  if (!pending) {
    if (validating.size >= 64) return run();
    pending = run().finally(() => validating.delete(key));
    validating.set(key, pending);
  }
  return structuredClone(await pending);
}

// Valid resources that require authentication
const VALID_RESOURCES = [
  ...constants.RESOURCES,
  'manifest.json',
  'configure',
  'manifest',
  'streams',
  'library',
  'player',
];

const RESOURCE_REGEX = new RegExp(`/(${VALID_RESOURCES.join('|')})`);

interface UserDataParams {
  uuid?: string;
  encryptedPassword?: string;
  // match Express.Request<ParamsDictionary> to keep middleware flexible
  [key: string]: string | string[] | undefined;
}

export const userDataMiddleware = async (
  req: Request<UserDataParams>,
  res: Response,
  next: NextFunction
) => {
  const { uuid: uuidOrAlias, encryptedPassword } = req.params;

  // Both uuid and encryptedPassword should be present since we mounted the router on this path
  if (!uuidOrAlias || !encryptedPassword) {
    next(new APIError(constants.ErrorCode.USER_INVALID_DETAILS));
    return;
  }
  // First check - validate path has two components followed by valid resource
  const resourceMatch = req.path.match(RESOURCE_REGEX);
  if (!resourceMatch) {
    next();
    return;
  }

  // Second check - validate UUID format (simpler regex that just checks UUID format)
  let uuid: string | undefined;
  if (!isConfigUuid(uuidOrAlias)) {
    const alias = await resolveConfigAlias(uuidOrAlias);
    if (alias) {
      uuid = alias.uuid;
    } else {
      next(new APIError(constants.ErrorCode.USER_INVALID_DETAILS));
      return;
    }
  } else {
    uuid = uuidOrAlias;
  }

  const resource = resourceMatch[1];

  try {
    // Check if user exists
    const userExists = await UserRepository.checkUserExists(uuid);
    if (!userExists) {
      if (constants.RESOURCES.includes(resource as Resource)) {
        res.status(200).json(
          StremioTransformer.createDynamicError(resource as Resource, {
            errorDescription: 'User not found',
          })
        );
        return;
      }
      next(new APIError(constants.ErrorCode.USER_INVALID_DETAILS));
      return;
    }

    let password = undefined;

    // decrypt the encrypted password
    const { success: successfulDecryption, data: decryptedPassword } =
      decryptString(encryptedPassword);
    if (!successfulDecryption) {
      if (constants.RESOURCES.includes(resource as Resource)) {
        res.status(200).json(
          StremioTransformer.createDynamicError(resource as Resource, {
            errorDescription: 'Invalid password',
          })
        );
        return;
      }
      next(new APIError(constants.ErrorCode.ENCRYPTION_ERROR));
      return;
    }

    // Get and validate user data
    let userData = await UserRepository.getUser(uuid, decryptedPassword);

    if (!userData) {
      if (constants.RESOURCES.includes(resource as Resource)) {
        res.status(200).json(
          StremioTransformer.createDynamicError(resource as Resource, {
            errorDescription: 'Invalid password',
          })
        );
        return;
      }
      next(new APIError(constants.ErrorCode.USER_INVALID_DETAILS));
      return;
    }

    userData.encryptedPassword = encryptedPassword;
    userData.uuid = uuid;
    userData.ip = req.userIp;

    if (resource !== 'configure') {
      // Before syncUserDataUrls, since a variant may add a synced URL, and
      // before validateConfig, which is what makes the patch safe.
      try {
        const { ids: selected, location } = resolveVariantSelector(
          req.params[VARIANT_PATH_PARAM],
          req.query[VARIANT_QUERY_PARAM]
        );
        const context = buildVariantRequestContext(req, resource);
        void recordClientAgent(uuid, context.userAgent, resource);
        const result = await activateVariants(userData, selected, context);
        userData = result.userData;
        if (selected.length) {
          userData.variantSelectorLocation = location;
        }
        if (result.applied.length) {
          // Per request, so it is visible whether a client carries the
          // selector beyond the manifest.
          logger.info(
            {
              uuid,
              resource,
              variants: userData.activeVariants,
              auto: result.auto,
              location: selected.length ? location : undefined,
            },
            'serving request with config variants'
          );
          logVariantNotes(uuid, result);
        }
      } catch (error: any) {
        if (constants.RESOURCES.includes(resource as Resource)) {
          res.status(200).json(
            StremioTransformer.createDynamicError(resource as Resource, {
              errorDescription: error.message,
            })
          );
          return;
        }
        logger.warn(`Invalid variant selection for ${uuid}: ${error.message}`);
        next(
          new APIError(
            constants.ErrorCode.USER_INVALID_CONFIG,
            undefined,
            error.message
          )
        );
        return;
      }

      // Embedded Home rows only consume the authenticated owner binding.
      // No provider URLs or secrets are needed by the in-process feed.
      if ((!res.locals.batch || ['uhd','now'].includes(res.locals.batch)) &&
          /^\/catalog\/(movie|series|tv)\/pf-[a-z0-9-]+(?:\/[^/]+)?\.json$/.test(req.path) &&
          req.app.locals.hasPersonal?.(uuid)) {
        const result = await req.app.locals.personalResource(req.path);
        const [, , type, row] = req.path.split('/');
        let body = result.body;
        if (result.status === 200 && (type === 'movie' || type === 'series') && Array.isArray(body?.metas)) {
          const id = row.replace(/\.json$/, '');
          const enabled = userData.catalogModifications?.find(m => m.type === type &&
            (m.id === id || m.id === id.replace(/^pf-movie-/, 'pf-')))?.usePosterService !== false;
          body = { ...body, metas: await catalogPosters(userData, body.metas, type, enabled) };
        }
        res.set({'Cache-Control': 'private, no-store', 'X-Studio-Catalog': 'personal'}).status(result.status).json(body);
        return;
      }

      try {
        userData = await readConfig(userData, resource, Boolean(res.locals.batch));
      } catch (error: any) {
        if (constants.RESOURCES.includes(resource as Resource)) {
          res.status(200).json(
            StremioTransformer.createDynamicError(resource as Resource, {
              errorDescription: error.message,
            })
          );
          return;
        }
        logger.error(`Invalid config for ${uuid}: ${error.message}`);
        next(
          new APIError(
            constants.ErrorCode.USER_INVALID_CONFIG,
            undefined,
            error.message
          )
        );
        return;
      }
    }

    // Attach validated data to request
    req.userData = userData;
    req.uuid = uuid;
    next();
  } catch (error: any) {
    logger.error(error.message);
    if (error instanceof APIError) {
      next(error);
    } else {
      next(new APIError(constants.ErrorCode.INTERNAL_SERVER_ERROR));
    }
  }
};
