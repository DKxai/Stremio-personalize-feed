import { request } from 'node:https';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import type { PrismaClient } from '@prisma/client';
import { key, open, seal } from './connections.js';
import { httpUrl, type Channel } from './stream.js';
import { checkedGroups, parseSportsSources, type SportsSource } from './sports.js';
import type { Config } from '../config.js';

// Web-configured add-ons are untrusted. Pin the validated IPv4 to the TLS
// connection (including playlist and segment requests), never follow redirects.
const blocked = new BlockList();
for (const [ip, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  blocked.addSubnet(ip, prefix);
function publicURL(input: string) {
  if (typeof input !== 'string' || input.length > 8192) throw Error();
  const url = httpUrl(input);
  if (
    url.port ||
    !url.hostname.includes('.') ||
    url.hostname.endsWith('.') ||
    /\.(local|localhost|internal|arpa)$/i.test(url.hostname) ||
    (isIP(url.hostname) && blocked.check(url.hostname))
  )
    throw Error();
  return url;
}
export const publicSportsFetch: typeof fetch = async (input, init) => {
  const url = publicURL(String(input));
  const { address } = await lookup(url.hostname, { family: 4 });
  if (blocked.check(address)) throw Error('Private host');
  return new Promise<Response>((resolve, reject) => {
    const req = request(
      url,
      {
        agent: false,
        family: 4,
        signal: init?.signal ?? undefined,
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        lookup: (_name, _opts, done) => done(null, address, 4),
      },
      (res) => {
        if (res.statusCode !== 200 && res.statusCode !== 206) {
          res.destroy();
          reject(Error('Unavailable'));
          return;
        }
        resolve(
          new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
            status: res.statusCode,
            headers: { 'Content-Type': res.headers['content-type'] ?? '' },
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
};

type Row = {
  id: string;
  name: string;
  enabled: boolean;
  url: string;
  group: 'addon' | 'f1' | 'football' | 'live';
  labels?: string[];
  links?: { slot?: number; value: string; label?: string }[];
  origins?: string[];
  includeGroups?: string[];
  live?: string;
  replay?: string;
  type?: string;
  poster?: string;
  backups?: string[];
};
type State = {
  publicReplays?: boolean;
  publicLive?: boolean;
  revision: number;
  primaryEnabled: boolean;
  primaryGroups?: string[];
  origins: string[];
  rows: Row[];
};
function origins(list: string[]) {
  if (!Array.isArray(list) || list.length > 15) throw Error();
  return [
    ...new Set(
      list.map((s) => {
        const url = publicURL(s);
        if (url.pathname !== '/' || url.search) throw Error();
        return url.origin;
      }),
    ),
  ];
}
function normalize(input: State, current: State): State {
  if (
    !Array.isArray(input.rows) ||
    input.rows.length > 108 ||
    typeof input.primaryEnabled !== 'boolean' ||
    (input.publicLive !== undefined && typeof input.publicLive !== 'boolean') ||
    (input.publicReplays !== undefined && typeof input.publicReplays !== 'boolean')
  )
    throw Error();
  const used = new Set<string>();
  const rows = input.rows.map((row): Row => {
    const { id, group, enabled } = row;
    if (
      typeof id !== 'string' ||
      !/^[a-z0-9-]{1,50}$/.test(id) ||
      used.has(id) ||
      typeof enabled !== 'boolean' ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      row.name.length > 120 ||
      !['addon', 'f1', 'football', 'live'].includes(group)
    )
      throw Error();
    used.add(id);
    const previous = current.rows.find(
      (r) => r.id === id && (r.group === 'addon') === (group === 'addon'),
    );
    const original = previous
      ? [previous.url, ...(previous.backups ?? [])]
      : [];
    if (
      !Array.isArray(row.links) ||
      !row.links.length ||
      row.links.length > (group === 'addon' ? 1 : 6)
    )
      throw Error();
    const links = row.links.map(({ slot, value }) => {
      if (
        value === '' &&
        typeof slot === 'number' &&
        Number.isInteger(slot) &&
        original[slot]
      )
        return original[slot]!;
      return publicURL(
        group === 'addon' ? value.replace(/^stremio:\/\//i, 'https://') : value,
      ).href;
    });
    if (new Set(links).size !== links.length) throw Error();
    const base = { id, group, enabled, name: row.name.trim(), url: links[0]! };
    if (group === 'addon')
      return {
        ...base,
        type: row.type,
        includeGroups: checkedGroups(row.includeGroups),
        live: row.live,
        replay: row.replay || undefined,
        origins: origins(row.origins ?? []),
      };
    const labels = row.links.map(({ label = '' }) => {
      if (
        typeof label !== 'string' ||
        label.length > 40 ||
        /[\r\n]/.test(label)
      )
        throw Error();
      return label.trim();
    });
    return {
      ...base,
      poster: previous?.poster,
      backups: links.slice(1),
      labels,
    };
  });
  if (rows.filter((r) => r.group !== 'addon').length > 100) throw Error();
  addons(rows);
  return {
    revision: current.revision + 1,
    publicLive: input.publicLive ?? current.publicLive,
    publicReplays: input.publicReplays ?? current.publicReplays,
    primaryEnabled: input.primaryEnabled,
    primaryGroups: checkedGroups(input.primaryGroups),
    origins: origins(input.origins),
    rows,
  };
}
function addons(rows: Row[]): SportsSource[] {
  return parseSportsSources(
    JSON.stringify(
      rows
        .filter((r) => r.group === 'addon')
        .map((r) => ({ ...r, manifest: r.url })),
    ),
  );
}
export function webSports(state: State) {
  const active = state.rows.filter((r) => r.enabled);
  const sources = addons(active);
  const host = 'stremverse1.alwaysdata.net';
  if ((state.publicLive || state.publicReplays) && !state.rows.some(row => row.group === 'addon' && new URL(row.url).hostname === host)) {
    sources.push({ name: state.publicLive ? 'StremVerse' : 'StremVerse Replay', manifest: 'https://' + host + '/manifest.json',
      type: 'tv', live: state.publicLive ? 'stremverse_live_events' : 'off',
      replay: state.publicReplays ? 'auto' : undefined, origins: [] });
  }
  const channels: Channel[] = active
    .filter((r) => r.group !== 'addon')
    .map((r) => ({
      id: 'pf-tv-' + r.id,
      name: r.name,
      group: r.group as Channel['group'],
      poster: r.poster,
      url: r.url,
      backups: r.backups,
      labels: r.labels,
    }));
  return {
    channels,
    primaryEnabled: state.primaryEnabled,
    primaryGroups: state.primaryGroups,
    origins: state.origins,
    sources,
  };
}

// One encrypted owner document. The editor receives labels and counts only.
// A blank URL retains the existing URLs for that row, never another row's.
export async function sportsEditor(
  db: PrismaClient,
  config: Config,
  token: string,
  apply: (value: ReturnType<typeof webSports>) => void,
) {
  const kind = 'sports-editor',
    userId = config.hubProfileId!;
  const secret = key(token, userId, kind);
  const where = { userId_kind: { userId, kind } };
  const saved = await db.hubConnection.findUnique({ where });
  let state: State = {
    revision: 0,
    origins: config.sportsOrigins ?? [],
    primaryEnabled: true,
    rows: [
      ...(config.channels ?? []).map((c) => ({
        ...c,
        id: c.id.slice(6),
        enabled: true,
      })),
      ...(config.sportsSources ?? []).map((s, i) => ({
        id: 'source-' + i,
        group: 'addon' as const,
        name: s.name,
        url: s.manifest,
        enabled: true,
        live: s.live,
        replay: s.replay,
        origins: s.origins,
        type: s.type,
        includeGroups:s.includeGroups,
      })),
    ],
  };
  if (saved) state = JSON.parse(open(saved.ciphertext, secret));
  state.publicReplays ??= process.env.STUDIO_PUBLIC_REPLAYS !== 'false';
  state.publicLive ??= process.env.STUDIO_PUBLIC_LIVE === undefined
    ? state.publicReplays : process.env.STUDIO_PUBLIC_LIVE === 'true';
  apply(webSports(state));
  const view = () => ({
    ...state,
    rows: state.rows.map(({ url, backups, poster, labels, ...row }) => ({
      ...row,
      links: [url, ...(backups ?? [])].map((_, slot) => ({
        slot,
        value: '',
        label: labels?.[slot] ?? '',
      })),
    })),
  });
  let pending = false;
  return async (input?: State) => {
    if (!input) return view();
    if (pending || input.revision !== state.revision)
      throw Object.assign(Error(), { statusCode: 409 });
    pending = true;
    try {
      const next = normalize(input, state);
      const active = webSports(next);
      const ciphertext = seal(JSON.stringify(next), secret);
      await db.hubConnection.upsert({
        where,
        create: { userId, kind, ciphertext },
        update: { ciphertext },
      });
      state = next;
      apply(active);
      return view();
    } finally {
      pending = false;
    }
  };
}
