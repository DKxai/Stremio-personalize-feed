import { httpUrl, parseChannels, type Channel } from './services/stream.js';

import { parseSources, type Source } from './services/sources.js';

export interface Config {
  sources?: Source[];
  sportsManifest?: string;
  sportsOrigins?: string[];
  sportsSources?: string[];
  port: number;
  host: string;
  publicBaseUrl: string;
  storageMode: 'persistent' | 'ephemeral';
  registrationKey: string;
  logLevel: string;
  tmdbToken: string;
  tmdbApiKey: string;
  tvdbKey?: string;
  tvdbPin?: string;
  demoMode: boolean;
  homeWarm?: boolean;
  hubProfileId?: string;
  studio?: boolean;
  streamManifest?: string;
  streamConfigure?: string;
  streamTimeoutMs?: number;
  channels?: Channel[];
}

export function loadConfig(env = process.env): Config {
  const port = Number(env.SERVER_PORT || env.PORT || 7000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SERVER_PORT / PORT');
  const url = new URL(env.PUBLIC_BASE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${port}`);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('PUBLIC_BASE_URL must be an HTTP(S) origin');
  }
  if (env.NODE_ENV === 'production' && url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('Public production origins must use HTTPS');
  }
  const storageMode = env.STORAGE_MODE ?? 'persistent';
  if (!['persistent', 'ephemeral'].includes(storageMode)) throw new Error('Invalid STORAGE_MODE');
  const streamTimeoutMs = Number(env.STREAM_TIMEOUT_MS || 12000);
  if (!Number.isInteger(streamTimeoutMs) || streamTimeoutMs < 1000 || streamTimeoutMs > 30000) throw new Error('Invalid STREAM_TIMEOUT_MS');
  const sportsSources:unknown=JSON.parse(env.SPORTS_SOURCES_JSON || '[]');
  if (!Array.isArray(sportsSources) || sportsSources.length>5 || !sportsSources.every(value=>{
    if (typeof value!=='string' || value.length>8192) return false;
    const source=httpUrl(value);
    return source.pathname.endsWith('/manifest.json') && !source.search;
  })) throw Error('Invalid SPORTS_SOURCES_JSON');
  return {
    sportsSources,
    homeWarm: env.HOME_WARM !== 'false',
    hubProfileId: env.HUB_PROFILE_ID?.trim() || undefined,
    sources: parseSources(env.STREAM_SOURCES_JSON,streamTimeoutMs),
    sportsManifest: env.SPORTS_MANIFEST_URL || undefined,
    sportsOrigins: env.SPORTS_HLS_ORIGINS?.split(',').map(x=>x.trim()).filter(Boolean),
    studio:env.STUDIO_ENABLED==='true',
    streamManifest:env.STUDIO_ENABLED==='true' ? undefined : env.AIOSTREAMS_MANIFEST_URL || undefined,
    streamConfigure: env.STUDIO_ENABLED==='true' ? url.origin+'/stremio/configure' : env.AIOSTREAMS_CONFIGURE_URL ? httpUrl(env.AIOSTREAMS_CONFIGURE_URL).href : undefined,
    streamTimeoutMs, channels: parseChannels(env.LIVE_CHANNELS_JSON || '[]'),
    tvdbKey: env.TVDB_API_KEY, tvdbPin: env.TVDB_PIN,
    tmdbToken: env.TMDB_READ_ACCESS_TOKEN || '', tmdbApiKey: env.TMDB_API_KEY || '', demoMode: env.DEMO_MODE === 'true',
    port, host: env.HOST || '0.0.0.0', publicBaseUrl: url.origin,
    storageMode: storageMode as Config['storageMode'],
    registrationKey: env.REGISTRATION_KEY || '', logLevel: env.LOG_LEVEL || 'info',
  };
}
