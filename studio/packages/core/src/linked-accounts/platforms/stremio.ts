import { planFeedRefresh, type StremioAddon } from '../feed.js';
import { batchUrl, batchIds, subBatchIds, batchManifest, installIds } from '../progressive.js';
import type { Manifest } from '../../db/schemas.js';
import { isDeepStrictEqual } from 'node:util';
import { APIError, ErrorCode } from '../../utils/constants.js';
import { createLogger } from '../../logging/logger.js';
import { requestJson, unexpectedResponse } from '../http.js';
import { addonUrlKey, addonUrlOf, matchInstalled } from '../matching.js';
import type {
  ConnectResult,
  ResolvedManifest,
  LinkedAccountPlatform,
  ProbeResult,
  PushOutcome,
  PushResult,
} from '../types.js';

const logger = createLogger('linked-accounts');

const API = 'https://api.strem.io/api';

interface StremioError {
  message?: string;
  code?: number;
  /** Login: no account for that email. */
  wrongEmail?: boolean;
  wrongPass?: boolean;
  /** Register: the email is already taken. */
  existingUser?: boolean;
}

interface StremioEnvelope<T> {
  result?: T | null;
  error?: StremioError | string | null;
}

async function call<T>(
  type: string,
  payload: Record<string, unknown>
): Promise<{ result?: T | null; error: StremioError | null }> {
  const path = type.charAt(0).toLowerCase() + type.slice(1);
  const response = await requestJson<StremioEnvelope<T>>(`${API}/${path}`, {
    method: 'POST',
    body: { type, ...payload },
  });
  const { status, json } = response;

  if (response.redirected || json === null) {
    throw new APIError(
      ErrorCode.BAD_REQUEST,
      502,
      unexpectedResponse(`the Stremio API (${path})`, response)
    );
  }
  if (json.error) {
    return {
      error:
        typeof json.error === 'string' ? { message: json.error } : json.error,
    };
  }
  if (status === 401 || status === 403) {
    throw new APIError(
      ErrorCode.UNAUTHORIZED,
      401,
      'Your Stremio session has expired. Link the account again.'
    );
  }
  return { result: json.result, error: null };
}

function rejected(error: StremioError): APIError {
  return new APIError(
    ErrorCode.BAD_REQUEST,
    400,
    error.message ?? 'Stremio rejected the request.'
  );
}

async function readCollection(authKey: string): Promise<StremioAddon[]> {
  const get = async () => {
    const { result, error } = await call<{ addons: StremioAddon[] | null }>(
      'AddonCollectionGet',
      { authKey }
    );
    if (error) throw rejected(error);
    return result;
  };

  const first = await get();
  if (
    !Array.isArray(first?.addons) ||
    first.addons.some((entry) => !entry || !addonUrlOf(entry))
  ) {
    throw new APIError(
      ErrorCode.BAD_REQUEST,
      502,
      'Cannot read the complete Stremio collection. Nothing was changed.'
    );
  }
  return first.addons;
}

export async function refreshInstalledFeed(
  authKey: string,
  url: string,
  manifest: Record<string, unknown>
) {
  const current = await readCollection(authKey);
  let next;
  try {
    next = planFeedRefresh(current, url, manifest);
  } catch {
    throw new APIError(
      ErrorCode.BAD_REQUEST,
      409,
      'Cần đúng một Personal Feed của hồ sơ này đã cài trên Stremio.'
    );
  }
  if (!next) return { changed: false };
  await writeCollection(authKey, current, next);
  return { changed: true };
}

// Stremio replaces the entire list. Re-read immediately before writing to catch concurrent edits.
async function writeCollection(
  authKey: string,
  current: StremioAddon[],
  next: StremioAddon[]
) {
  if (!isDeepStrictEqual(current, await readCollection(authKey)))
    throw new APIError(
      ErrorCode.BAD_REQUEST,
      409,
      'Danh sách add-on vừa thay đổi. Hãy thử đồng bộ lại.'
    );
  const written = await call('AddonCollectionSet', { authKey, addons: next });
  if (written.error) throw rejected(written.error);
}

async function signIn(email: string, password: string): Promise<string> {
  const login = await call<{ authKey?: string }>('Login', {
    type: 'Auth',
    email,
    password,
  });
  if (login.error) throw rejected(login.error);
  if (!login.result?.authKey)
    throw new APIError(
      ErrorCode.BAD_REQUEST,
      400,
      'Stremio did not return a session.'
    );
  return login.result.authKey;
}

export const stremioPlatform: LinkedAccountPlatform = {
  id: 'stremio',
  name: 'Stremio',
  kind: 'client',
  logo: 'https://raw.githubusercontent.com/Stremio/stremio-brand/refs/heads/master/logos/PNG/stremio-logo-800px.png',
  description:
    'Installs AIOStreams into your Stremio account and keeps it up to date on every device signed in to it.',
  authMethods: [
    {
      id: 'login',
      label: 'Email and password',
      note: 'Use your existing Stremio account.',
      fields: [
        { key: 'email', label: 'Email', type: 'email' },
        {
          key: 'password',
          label: 'Password',
          type: 'password',
          help: 'Used once to sign in. AIOStreams stores the auth key Stremio returns, which grants the same access to your account and does not expire.',
        },
      ],
    },
    {
      id: 'authKey',
      label: 'Auth key',
      fields: [
        {
          key: 'authKey',
          label: 'Auth key',
          type: 'password',
          help: 'Grants full access to your Stremio account and does not expire.',
        },
      ],
    },
  ],

  async probe(): Promise<ProbeResult> {
    return { ok: true };
  },

  async connect(input): Promise<ConnectResult> {
    const mode = String(input.mode ?? 'login');
    let authKey: string;

    if (mode === 'authKey') {
      authKey = String(input.authKey ?? '').trim();
      if (!authKey) {
        throw new APIError(
          ErrorCode.MISSING_REQUIRED_FIELDS,
          400,
          'An auth key is required.'
        );
      }
    } else {
      const email = String(input.email ?? '').trim();
      const password = String(input.password ?? '');
      if (!email || !password) {
        throw new APIError(
          ErrorCode.MISSING_REQUIRED_FIELDS,
          400,
          'An email and password are both required.'
        );
      }
      authKey = await signIn(email, password);
    }

    const { result: user, error } = await call<{ email?: string }>('GetUser', {
      authKey,
    });
    if (error) throw rejected(error);
    const identity = user?.email ?? 'Stremio account';

    return {
      credentials: { authKey },
      config: { mintedSession: mode !== 'authKey' },
      identity,
      label: `Stremio (${identity})`,
    };
  },

  async revoke(account): Promise<void> {
    if (!account.config.mintedSession) return;
    const { error } = await call('Logout', {
      authKey: account.credentials.authKey,
    });
    if (error) {
      logger.warn(
        { error: error.message },
        'could not sign out stremio session'
      );
      return;
    }
    logger.info('signed out the stremio session on unlink');
  },

  async push(account, manifests): Promise<PushResult> {
    const { authKey } = account.credentials;
    const current = await readCollection(authKey);

    const { next, outcomes, removed } = planStremioCollection(
      current,
      manifests,
      account.config.progressive,
      account.removeProgressive
    );
    if (!removed && outcomes.every((outcome) => outcome.status === 'unchanged')) {
      return { outcomes };
    }

    await writeCollection(authKey, current, next);
    logger.info(
      { count: next.length, pushed: outcomes.length, removed },
      'pushed manifest to stremio'
    );
    return { outcomes };
  },
};

/**
 * `AddonCollectionSet` replaces the whole collection, so a bad read would
 * silently wipe every addon the user has. Everything that was there has to
 * still be there, bar the entries we claimed as our own.
 */
function assertSafeReplacement(
  current: StremioAddon[],
  next: StremioAddon[],
  claimed: ReadonlySet<string>,
  removed: number
): void {
  if (next.length < current.length - removed) {
    throw new APIError(
      ErrorCode.INTERNAL_SERVER_ERROR,
      500,
      'Refusing to push: the update would have removed addons from your Stremio account.'
    );
  }
  const surviving = new Set(
    next.map((addon) => addonUrlKey(addonUrlOf(addon)))
  );
  for (const addon of current) {
    const key = addonUrlKey(addonUrlOf(addon));
    if (!surviving.has(key) && !claimed.has(key)) {
      throw new APIError(
        ErrorCode.INTERNAL_SERVER_ERROR,
        500,
        'Refusing to push: the update would have dropped an addon from your Stremio account.'
      );
    }
  }
}

export function planStremioCollection(
  current: StremioAddon[],
  manifests: ResolvedManifest[],
  progressive = false,
  removeProgressive = false
) {
  if (progressive) {
    const { url, manifest } = manifests[0];
    const base = manifest as Manifest;
    if (
      manifests.length !== 1 ||
      !base.resources.some(
        (r) => (typeof r === 'string' ? r : r.name) === 'stream'
      )
    )
      throw new APIError(
        ErrorCode.BAD_REQUEST,
        400,
        'Lưu một cấu hình có nguồn xem trước khi bật.'
      );
    manifests = installIds(base).map((b) => ({
      url: batchUrl(url, b),
      manifest: batchManifest(base, b),
    }));
  }
  const merged = current.slice();
  const outcomes: PushOutcome[] = [];
  // URL keys we rewrote or dropped on purpose, and the entries to drop.
  const claimed = new Set<string>();
  const dropped = new Set<number>();

  for (const { url, manifest } of manifests) {
    const { index, staleIndices } = matchInstalled(
      merged,
      {
        url,
        manifestId: typeof manifest.id === 'string' ? manifest.id : undefined,
      },
      (_entry, at) => !dropped.has(at)
    );

    if (index < 0) {
      merged.push({ transportUrl: url, manifest });
      outcomes.push({ url, status: 'installed' });
      continue;
    }

    const existing = merged[index];
    if (existing.flags?.protected) {
      outcomes.push({ url, status: 'unchanged' });
      continue;
    }

    // Stremio caches the manifest it was given, so the entry has to be
    // rewritten with the current one.
    claimed.add(addonUrlKey(addonUrlOf(existing)));
    merged[index] = { ...existing, transportUrl: url, manifest };
    outcomes.push({ url, status: 'refreshed' });

    // Earlier pushes of this same addon, left behind under a URL it has
    // since rotated away from. Keeping them shows the user two of it.
    for (const stale of staleIndices) {
      if (merged[stale].flags?.protected) continue;
      claimed.add(addonUrlKey(addonUrlOf(merged[stale])));
      dropped.add(stale);
    }
  }

  // Undo only our own companions, checking the exact credential-bearing URL
  // as well as the add-on id. Leave other installations and protected rows alone.
  if (removeProgressive && !progressive)
    for (const { url, manifest } of manifests) {
      for (const batch of [...batchIds.slice(1), ...subBatchIds]) {
        const expected = batchUrl(url, batch);
        merged.forEach((row, i) => {
          if (
            !row.flags?.protected &&
            addonUrlOf(row) === expected &&
            row.manifest?.id === manifest.id + '.batch.' + batch
          ) {
            dropped.add(i);
            claimed.add(addonUrlKey(expected));
          }
        });
      }
    }
  const next = merged.filter((_, index) => !dropped.has(index));
  if (progressive) {
    // Keep the original add-on's position, moving only these companions.
    const start = next.findIndex((row) => addonUrlOf(row) === manifests[0].url);
    if (
      start < 0 ||
      manifests.some(
        (m) =>
          !next.some(
            (row) => !row.flags?.protected && addonUrlOf(row) === m.url
          )
      )
    )
      throw new APIError(
        ErrorCode.BAD_REQUEST,
        409,
        'Không thể thay đổi add-on được bảo vệ.'
      );
    const companions = manifests
      .slice(1)
      .map((m) => next.find((row) => addonUrlOf(row) === m.url)!);
    for (const row of companions) next.splice(next.indexOf(row), 1);
    next.splice(
      next.findIndex((row) => addonUrlOf(row) === manifests[0].url) + 1,
      0,
      ...companions
    );
  }
  assertSafeReplacement(current, next, claimed, dropped.size);

  return { next, outcomes, removed: dropped.size };
}
