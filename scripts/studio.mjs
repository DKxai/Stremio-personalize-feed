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
  studio.locals.isAggregatedSport = config.isAggregatedSport;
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
  // Keep a single owner binding. Never infer ownership from a Stremio
  // manifest request. A public install link alone cannot claim the library.
  const where = {userId_kind:{userId:owner.id,kind:'embedded-profile'}};
  const signature = uuid => createHmac('sha256',token).update('studio:'+uuid).digest('hex');
  let selected = (await db.hubConnection.findUnique({where}))?.ciphertext;
  studio.locals.hasPersonal = uuid => Boolean(uuid && signature(uuid) === selected);
  const aiWhere = {userId_kind:{userId:owner.id,kind:'embedded-translation'}};
  let translator=(await db.hubConnection.findUnique({where:aiWhere}))?.ciphertext;
  const provider = studio.locals.translationProvider();
  // Consent is tied to both the owner and destination. Switching providers
  // requires an explicit opt-in even if the previous one was enabled.
  const consent = uuid => signature('ai:' + provider + ':' + uuid);
  studio.locals.hasTranslation = uuid => Boolean(provider && studio.locals.hasPersonal(uuid) && translator === consent(uuid));
  const disabled='disabled';
  const storeChoice=(target,ciphertext)=>db.hubConnection.upsert({
    where:target,create:{...target.userId_kind,ciphertext},update:{ciphertext}
  });
  let queue=Promise.resolve();
  studio.locals.selectPersonal=(uuid,enabled,translate,initialise=false)=>{
    const update=queue.then(async()=>{
      const ciphertext=signature(uuid);
      if(enabled===true || (initialise && enabled===undefined && !selected)) {
        await storeChoice(where,ciphertext);
        selected=ciphertext;
      } else if(enabled===false && selected===ciphertext) {
        // Persist the opt-out so a restart or reopening Studio cannot undo it.
        await storeChoice(where,disabled);
        selected=disabled;
      }
      if(translate===true && studio.locals.hasPersonal(uuid) && provider) {
        await storeChoice(aiWhere,consent(uuid));
        translator=consent(uuid);
      } else if ((enabled===false || translate===false) && (translator===consent(uuid) || translator===ciphertext)) {
        await db.hubConnection.deleteMany({where:{...aiWhere.userId_kind,ciphertext:translator}});
        translator=undefined;
      }
      return {enabled:studio.locals.hasPersonal(uuid),translate:studio.locals.hasTranslation(uuid),
        aiReady:Boolean(provider),aiProvider:provider,otherProfile:Boolean(selected && selected!==disabled && selected!==ciphertext)};
    });
    queue=update.catch(()=>{});
    return update;
  };
  // Older Studio installations can already have an authenticated administrator
  // profile. Migrate only an unambiguous saved profile, never a random UUID.
  studio.locals.restorePersonal=async (users,profiles,decrypt)=>{
    if(selected || await users.getUserCount()!==1)return;
    const admin=process.env.STUDIO_ADMIN_AUTH.split(':')[0];
    const saved=await profiles.list(admin);
    if(saved.length!==1 || saved[0].needsRelink)return;
    const secret=await profiles.openSecret(admin,saved[0].id);
    if(!secret || secret.uuid!==saved[0].uuid)return;
    const password=decrypt(secret.encryptedPassword);
    if(!password.success)return;
    await users.verifyUser(secret.uuid,password.data);
    await studio.locals.selectPersonal(secret.uuid,undefined,undefined,true);
  };
  studio.locals.personalResource = async path => {
    const response=await feed.inject({method:'GET',url:'/'+token+path});
    return {status:response.statusCode,body:response.statusCode===200 ? response.json() : {}};
  };
  studio.locals.onConfigSaved = () => config.invalidateStudio?.();
  return start(
    (req, res) => {
      if (req.url === '/' || /^\/(?:[\w-]{43}\/)?configure\/?(?:\?|$)/.test(req.url)) {
        res
          .writeHead(302, {
            Location: '/stremio/configure',
            'Referrer-Policy': 'no-referrer',
          })
          .end();
        return true;
      }
      if (req.url.split('?')[0] === '/manifest.json') {
        res.writeHead(302, {Location:'/stremio/manifest.json','Cache-Control':'no-store'}).end();
        return true;
      }
      if (!feedRoute(req.url)) return false;
      feed.server.emit('request', req, res);
      return true;
    },
    () => feed.close(),
  );
}
