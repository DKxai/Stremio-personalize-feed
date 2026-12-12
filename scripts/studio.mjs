// Personal Hub, 2026-12-12. One HTTP listener, two SQLite databases.
import { createHash, createHmac } from 'node:crypto';
import { dirname, join, delimiter } from 'node:path';
import { existsSync } from 'node:fs';

export function studioEnvironment(config, databasePath, env = process.env) {
  const key = env.STUDIO_SECRET_KEY;
  const account = env.STUDIO_ADMIN_AUTH;
  if (!key || !/^[0-9a-f]{64}$/i.test(key))
    throw Error(
      'Set STUDIO_SECRET_KEY to a persistent random 64-character hex value',
    );
  if (!account || !/^[^:,\s]+:[^,\r\n]+$/.test(account))
    throw Error('Set STUDIO_ADMIN_AUTH to username:password');
  const db = join(dirname(databasePath), 'hub-studio.sqlite');
  if (db === databasePath)
    throw Error('Use separate SQLite files for Feed and Studio');
  return {
    PATH: join(process.cwd(), 'studio/bin') + delimiter + env.PATH,
    PERSONAL_HUB_EMBEDDED: 'true',
    NODE_ENV: 'production',
    PORT: String(config.port),
    BASE_URL: config.publicBaseUrl,
    INTERNAL_URL: 'http://127.0.0.1:' + config.port,
    SECRET_KEY: key,
    DATABASE_URI: 'sqlite://' + db,
    AIOSTREAMS_AUTH: account,
    AIOSTREAMS_AUTH_REQUIRED: 'true',
    ADDON_NAME: 'Personal Hub Studio',
    ADDON_ID: 'community.dkxai.studio',
    USER_ANALYTICS_ENABLED: env.USER_ANALYTICS_ENABLED || 'true',
    TMDB_ACCESS_TOKEN:
      env.TMDB_READ_ACCESS_TOKEN || env.TMDB_ACCESS_TOKEN || '',
    ALLOW_PRIVATE_URLS: 'false',
    SETTINGS_REFRESH_INTERVAL: '0',
  };
}

export function feedRoute(url) {
  const path = url.split('?')[0];
  return (
    /^\/[\w-]{43}\//.test(path) ||
    /^\/api\/(?!v\d+\/)/.test(path) ||
    [
      '/health',
      '/configure',
      '/manifest.json',
      '/assets/configure.js',
      '/assets/style.css',
    ].includes(path)
  );
}

export async function standalone(databasePath) {
  if (Number(process.versions.node.split('.')[0]) < 24)
    throw Error('Studio requires Node.js 24');
  if (!existsSync('studio/packages/frontend/dist/index.html'))
    throw Error('Run npm run build:studio first');
  const { loadConfig } = await import('../dist/apps/api/config.js');
  const config = loadConfig();
  Object.assign(process.env, studioEnvironment(config, databasePath));
  const { start } = await import('../studio/packages/server/dist/server.js');
  const { buildServer } = await import('../dist/apps/api/server.js');
  const { PrismaClient } = await import('@prisma/client');
  const db = new PrismaClient();
  await db.$connect();
  await db.$queryRawUnsafe('PRAGMA journal_mode=WAL');
  await db.$queryRawUnsafe('PRAGMA busy_timeout=5000');
  // A dedicated capability scoped to the Studio owner. Reproducible on restart,
  // never stored in clear text or passed to the browser via a URL redirect.
  const token = createHmac('sha256', Buffer.from(process.env.SECRET_KEY, 'hex'))
    .update('personal-hub/feed-owner/v1')
    .digest('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const owner = await db.user.upsert({
    where: { tokenHash },
    update: {},
    create: {
      tokenHash,
      preferences: {
        create: { genres: '[]', feed: JSON.stringify({ region: 'VN' }) },
      },
    },
    select: { id: true },
  });
  config.hubProfileId = owner.id;
  const { default: studio } =
    await import('../studio/packages/server/dist/app.js');
  studio.locals.personalFeedToken = token;
  const feed = await buildServer(db, config, undefined, undefined, token);
  studio.locals.editSports = config.editSports;
  feed.addHook('onClose', async () => db.$disconnect());
  await feed.ready();
  studio.locals.personalOrigin = config.publicBaseUrl;
  studio.locals.personalManifest = async () => {
    const result = await feed.inject({
      method: 'GET',
      url: '/' + token + '/manifest.json',
    });
    if (result.statusCode !== 200) throw Error('Personal Feed unavailable');
    return result.json();
  };
  studio.locals.onConfigSaved = () => config.invalidateStudio?.();
  return start(
    (req, res) => {
      if (req.url === '/' || req.url === '/configure') {
        res
          .writeHead(302, {
            Location: '/stremio/configure',
            'Referrer-Policy': 'no-referrer',
          })
          .end();
        return true;
      }
      if (!feedRoute(req.url)) return false;
      feed.server.emit('request', req, res);
      return true;
    },
    () => feed.close(),
  );
}
