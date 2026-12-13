import type { Manifest } from '../db/schemas.js';

// URLs and companion IDs stay stable across a V4 upgrade. "now" replaces the
// primary URL so older installations still receive merged subtitles on "uhd".
export const batches = {
  now: 'Nguồn đầu tiên',
  uhd2: '4K tiếp theo',
  fhd: 'Nguồn tiếp theo 1',
  fhd2: 'Nguồn tiếp theo 2',
  hd: 'Nguồn tiếp theo 3',
  more: 'Thêm nguồn',
} as const;
export const subBatches = {
  subdl: 'SubDL',
  subsource: 'SubSource',
  opensubs: 'OpenSubtitles',
  ai: 'AI · Tiếng Việt',
} as const;
export type Batch = keyof typeof batches;
export type SubBatch = keyof typeof subBatches;
export type InstallBatch = Batch | SubBatch;
export const batchIds = Object.keys(batches) as Batch[];
export const subBatchIds = Object.keys(subBatches) as SubBatch[];
export const installation = { ...batches, ...subBatches };
export function installIds(base: Pick<Manifest, 'resources'>): InstallBatch[] {
  return base.resources.some(
    (r) => (typeof r === 'string' ? r : r.name) === 'subtitles'
  )
    ? [...batchIds, ...subBatchIds]
    : batchIds;
}
export function batchUrl(input: string, batch: InstallBatch) {
  const url = new URL(input);
  const variants = url.searchParams.get('v');
  url.search = '';
  url.pathname = url.pathname.replace(
    /\/manifest\.json$/,
    (variants ? '/v/' + encodeURIComponent(variants) : '') +
      '/batch/' +
      batch +
      '/manifest.json'
  );
  return url.href;
}

export function batchManifest(
  base: Manifest,
  batch: InstallBatch | 'uhd'
): Manifest {
  if (batch === 'now' || batch === 'uhd')
    return { ...base, name: base.name + ' · Nhanh' };
  const subtitles = Object.hasOwn(subBatches, batch);
  const resources = base.resources
    .filter((r) =>
      subtitles
        ? (typeof r === 'string' ? r : r.name) === 'subtitles'
        : typeof r === 'string'
          ? r === 'stream'
          : r.name === 'stream' && r.types.some((t) => t !== 'tv')
    )
    .map((r) =>
      typeof r === 'string' || r.name !== 'stream'
        ? r
        : {
            ...r,
            types: r.types.filter((t) => t !== 'tv'),
            idPrefixes: r.idPrefixes?.filter((p) => p !== 'pf-tv-'),
          }
    );
  const types = [
    ...new Set(
      resources.flatMap((r) => (typeof r === 'string' ? base.types : r.types))
    ),
  ];
  const name = subtitles
    ? subBatches[batch as SubBatch]
    : base.name + ' · ' + installation[batch];
  return {
    id: base.id + '.batch.' + batch,
    name,
    version: base.version,
    logo: base.logo,
    description: subtitles
      ? 'Phụ đề · Personal Hub Studio'
      : 'Tải từng nguồn · Personal Hub Studio',
    resources,
    types,
    catalogs: [],
  };
}
