import type { UserData } from '@aiostreams/core';

// Use the engine's existing, post-filter dynamic strategy. Both checkpoints
// require an actual cached RD result. No cut-off for empty or uncached lists.
// Debrid Starter's only exclusion targets anime. Preserve that rule and
// disable early return for the affected requests after anime ID resolution.
const starterExclusion =
  "queryType == 'anime.series' ? resolution(streams, '2160p') : []";
const ready = 'count(cached(service(totalStreams, "realdebrid")))';
const condition =
  `(totalTimeTaken >= 650 and ${ready} >= 2) or ` +
  `(totalTimeTaken >= 1800 and ${ready} >= 1)`;

export function forStreamRequest(
  data: UserData,
  type: string,
  id: string,
  quick: boolean
): UserData {
  const exclusions =
    data.excludedStreamExpressions?.filter((rule) => rule.enabled) ?? [];
  if (
    !quick ||
    !['movie', 'series'].includes(type) ||
    !/^tt\d{7,10}(:\d+:\d+)?$/.test(id) ||
    !data.services?.some((s) => s.id === 'realdebrid' && s.enabled !== false) ||
    data.dynamicAddonFetching?.enabled ||
    (data.groups?.enabled !== false && data.groups?.groupings?.length) ||
    data.serviceWrap?.enabled ||
    data.requiredStreamExpressions?.some((rule) => rule.enabled) ||
    exclusions.some((rule) => rule.expression !== starterExclusion)
  )
    return data;

  const exit = exclusions.length
    ? `queryType != 'anime.series' and (${condition})`
    : condition;
  return { ...data, dynamicAddonFetching: { enabled: true, condition: exit } };
}
