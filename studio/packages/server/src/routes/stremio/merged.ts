import type {
  AIOStreamResponse,
  ParsedStream,
  UserData,
} from '@aiostreams/core';
import { collect, type LiveRow } from './progressive.js';
import { snapshotPool } from './snapshots.js';

export function mergedEnabled(user: UserData) {
  return (
    process.env.PERSONAL_HUB_EMBEDDED === 'true' &&
    process.env.STUDIO_MERGED_MODE !== 'complete' &&
    (user.dynamicAddonFetching?.enabled ||
      user.groups?.enabled === false ||
      !user.groups?.groupings?.length)
  );
}

// A detail request and the subsequent player query share a job only when
// account, variant, IP, media type and ID all match. Empty searches can retry.
export function createMergedSearch(run = collect) {
  const searches = snapshotPool<{
    rows: LiveRow[];
    result: AIOStreamResponse;
    deferred?: ParsedStream;
  }>(32, 30000, 90000, (v) => v.rows.length > 0);
  const merged = (user: UserData, type: string, id: string, ahead = false) =>
    searches([user, type, id], (publish) =>
      run(
        // Never prepare a playback link from a detail request.
        ahead ? { ...user, rdQuickPlay: false } : user,
        type,
        id,
        false,
        () => {},
        (rows, result, first) =>
          publish({ rows, result, deferred: ahead ? first : undefined })
      )
    );

  let nextWarm = 0;
  function warmMovie(user: UserData, id: string) {
    if (
      !user.rdSearchAhead ||
      !mergedEnabled(user) ||
      Date.now() < nextWarm ||
      !/^tt\d{7,10}$/.test(id) ||
      !user.services?.some((s) => s.id === 'realdebrid' && s.enabled)
    )
      return;
    nextWarm = Date.now() + 10000;
    merged(user, 'movie', id, true);
  }
  return { warmMovie, merged };
}

export const { warmMovie, merged } = createMergedSearch();
