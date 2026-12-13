import { createHash } from 'node:crypto';
import type { PlaybackTarget } from '@aiostreams/core';

// A seek can reopen the original Studio URL, including after a fallback won.
// Use the exact redirect for that click so byte offsets refer to the same file.
export function replayKey(
  target: PlaybackTarget,
  fallback: string | undefined,
  ip: string | undefined
) {
  if (!ip) return undefined;
  return createHash('sha256')
    .update(
      JSON.stringify([
        target.encryptedStoreAuth,
        fallback,
        target.fileInfoRaw,
        target.metadataId,
        target.filename,
        ip,
      ])
    )
    .digest('hex');
}

export class ReplayLinks {
  private readonly links = new Map<string, { url: string; until: number }>();
  constructor(private readonly limit = 128) {}

  read(key: string | undefined, now = Date.now()) {
    if (!key) return;
    const hit = this.links.get(key);
    if (!hit) return;
    if (now >= hit.until) {
      this.links.delete(key);
      return;
    }
    return hit.url;
  }

  remember(
    key: string | undefined,
    url: string,
    ttlSeconds: number,
    now = Date.now()
  ) {
    if (
      !key ||
      !(ttlSeconds > 0) ||
      !url.startsWith('https://') ||
      url.length > 8192
    )
      return;
    if (!this.links.has(key) && this.links.size >= this.limit) {
      const oldest = this.links.keys().next().value;
      if (oldest !== undefined) this.links.delete(oldest);
    }
    this.links.set(key, { url, until: now + Math.min(ttlSeconds, 300) * 1000 });
  }
}

// Keep only the selected attempt number beyond the redirect lifetime. The
// chain digest includes the exact playback targets, including the episode.
export class RangePins {
  private readonly pins = new Map<string, { index: number; until: number }>();
  remember(key: string, index: number, ttlSeconds: number, now = Date.now()) {
    if (index < 0 || !(ttlSeconds > 0)) return;
    if (this.pins.size >= 256 && !this.pins.has(key)) {
      const oldest = this.pins.keys().next().value;
      if (oldest !== undefined) this.pins.delete(oldest);
    }
    this.pins.set(key, {
      index,
      until: now + Math.min(14400, ttlSeconds) * 1000,
    });
  }
  read(key: string | undefined, range: string | undefined, now = Date.now()) {
    if (!key || !range || !/^bytes=(?:[1-9]\d*-|-\d+)/i.test(range)) return;
    const pin = this.pins.get(key);
    if (!pin) return;
    if (now < pin.until) return pin.index;
    this.pins.delete(key);
  }
}
