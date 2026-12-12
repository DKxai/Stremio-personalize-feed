// The first address replaces the original add-on. Only it advertises catalogs,
// metadata, subtitles and activity events. All others are stream-only.
import type { Manifest } from '../db/schemas.js';

export const batches = {
  uhd: '4K',
  uhd2: '4K +',
  fhd: 'FHD',
  fhd2: 'FHD +',
  hd: 'HD',
  more: 'Thêm nguồn',
} as const;
export type Batch = keyof typeof batches;
export const batchIds = Object.keys(batches) as Batch[];

export function batchUrl(input: string, batch: Batch) {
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

export function batchManifest(base: Manifest, batch: Batch): Manifest {
  const resources = base.resources.filter((r) =>
    typeof r === 'string'
      ? r === 'stream'
      : r.name === 'stream' && !r.idPrefixes?.includes('pf-tv-')
  );
  const types = [
    ...new Set(
      resources.flatMap((r) => (typeof r === 'string' ? base.types : r.types))
    ),
  ];
  const name = base.name + ' · ' + batches[batch];
  if (batch === 'uhd') return { ...base, name };
  return {
    id: base.id + '.batch.' + batch,
    name,
    version: base.version,
    logo: base.logo,
    description: 'Nguồn phát theo nhóm chất lượng · Personal Hub Studio',
    resources,
    types,
    catalogs: [],
  };
}
