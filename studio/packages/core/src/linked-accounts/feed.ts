import { isDeepStrictEqual } from 'node:util';
import { addonUrlOf } from './matching.js';

export interface StremioAddon {
  transportUrl?: string;
  transportName?: string;
  manifest?: { id?: string; [k: string]: unknown };
  flags?: { official?: boolean; protected?: boolean; [k: string]: unknown };
  [k: string]: unknown;
}

// A Feed token is case sensitive. Never use a manifest ID alone to claim another profile.
export function planFeedRefresh(
  current: StremioAddon[],
  url: string,
  manifest: Record<string, unknown>,
) {
  const key = (value: string) =>
    value
      .trim()
      .replace(/^stremio:\/\//i, 'https://')
      .replace(/\/manifest\.json$/, '')
      .replace(/\/$/, '');
  if (
    manifest.id !== 'community.dkxai.personalizedfeed' ||
    !Array.isArray(manifest.catalogs) ||
    !Array.isArray(manifest.resources) ||
    !current.every((entry) => entry && addonUrlOf(entry))
  )
    throw new Error('Invalid feed or collection');
  const matches = current.filter(
    (entry) => key(addonUrlOf(entry)) === key(url),
  );
  if (
    matches.length !== 1 ||
    matches[0].manifest?.id !== manifest.id ||
    matches[0].flags?.protected
  )
    throw new Error(
      'Cần đúng một Personal Feed của hồ sơ này đã cài trên Stremio.',
    );
  if (isDeepStrictEqual(matches[0].manifest, manifest)) return null;
  return current.map((entry) =>
    entry === matches[0] ? { ...entry, manifest } : entry,
  );
}
