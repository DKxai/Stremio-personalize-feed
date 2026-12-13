import type { ParsedStream, UserData } from '../db/schemas.js';
import { config as appConfig } from '../config/index.js';
import { getSimpleTextHash } from '../utils/crypto.js';
import { PLAYBACK_PATH_PREFIX, parsePlaybackUrl } from '../debrid/utils.js';
import {
  decodeFileInfo,
  decodeStoreAuth,
  resolvePlaybackTarget,
} from './failover.js';

// Separate from player pings. Resolve only the best already-cached, locally
// wrapped RD link. Never follow it, play a video, or run a fallback chain.
const cooldowns = new Map<string, number>();
const running = new Set<string>();
export function createRdStarter(
  user: UserData,
  type: string,
  id: string,
  resolve = resolvePlaybackTarget
) {
  const account = user.services?.find(
    (s) => s.id === 'realdebrid' && s.enabled
  );
  const key = account?.credentials?.apiKey;
  if (
    !user.rdQuickPlay ||
    !user.uuid ||
    !user.ip ||
    user.proxy?.enabled ||
    user.autoRemoveDownloads ||
    account?.capabilities?.torrents === false ||
    !key ||
    typeof key !== 'string' ||
    !['movie', 'series', 'anime'].includes(type)
  )
    return;
  const ip = user.ip;
  const owner = getSimpleTextHash(JSON.stringify([key, ip]));

  let attempted = false;
  return (stream?: ParsedStream) => {
    if (
      attempted ||
      !stream?.url ||
      stream.type !== 'debrid' ||
      stream.service?.id !== 'realdebrid' ||
      stream.service.cached !== true ||
      !stream.addon?.serviceWrapped ||
      stream.torrent?.private ||
      !stream.torrent?.infoHash ||
      !stream.url.startsWith(appConfig.bootstrap.baseUrl + PLAYBACK_PATH_PREFIX)
    )
      return;
    const hash = stream.torrent.infoHash.toLowerCase();
    const slot = getSimpleTextHash(
      JSON.stringify([owner, type, id, hash, stream.torrent.fileIdx])
    );
    const now = Date.now();
    if (
      running.has(owner) ||
      running.size >= 3 ||
      (cooldowns.get(slot) ?? 0) > now
    )
      return;
    const url = stream.url;
    attempted = true;
    running.add(owner);
    // Do not block publication or request the CDN bytes. The normal resolver
    // handles account/IP-scoped links and coalesces a simultaneous player click.
    setImmediate(async () => {
      try {
        const target = parsePlaybackUrl(url);
        if (!target) return;
        const auth = decodeStoreAuth(target);
        if (auth?.id !== 'realdebrid' || auth.credential !== key) return;
        const file = await decodeFileInfo(target.fileInfoRaw);
        if (
          file?.type !== 'torrent' ||
          file.private ||
          file.downloadUrl ||
          file.autoRemoveDownloads ||
          file.cacheAndPlay ||
          file.hash?.toLowerCase() !== hash ||
          !/^[a-f0-9]{40}$/.test(hash)
        )
          return;
        for (const [k, t] of cooldowns)
          if (t <= Date.now()) cooldowns.delete(k);
        if (cooldowns.size >= 512) return;
        cooldowns.set(
          slot,
          Date.now() +
            Math.max(60, appConfig.resources.preload.minInterval) * 1000
        );
        if (!(await resolve(target, { clientIp: ip }))) cooldowns.delete(slot);
      } catch {
        cooldowns.delete(slot);
        // A failed warmup must never prevent a normal click.
      } finally {
        running.delete(owner);
      }
    });
  };
}
