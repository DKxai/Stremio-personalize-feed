import { LiveSources } from './live-sources';
import { useUserData } from '@/context/userData';
import { PersonalCatalogs } from '@/components/menu/personal-catalogs';
import { SportsEditor, sportNames } from './sports-editor';
import React, { useEffect, useState, useRef } from 'react';
import {
  BiChevronLeft,
  BiHeart,
  BiBookmark,
  BiHide,
  BiCheckCircle,
} from 'react-icons/bi';
import { Button } from '@aiostreams/ui/button';

type Film = {
  streamCount?: number;
  providers?: string[];
  id: string;
  type: string;
  name: string;
  poster?: string;
  description?: string;
};
type Profile = {
  genres: string[];
  favorites: string[];
  region: string;
  likes: string[];
  saved: string[];
  watched: string[];
};
type Library = {
  genres: string[];
  regions: string[];
  source: string;
  catalogs: { id: string; name: string }[];
};
type Sports = {
  sources: {
    name: string;
    candidates: number;
    verified: number;
    failed: boolean;
    setupRequired: boolean;
    replayCount: number;
    replayFailed: boolean;
  }[];
  live: Film[];
  replays: Film[];
  refreshing?: boolean;
  blockedHosts: string[];
  failed: boolean;
  setupRequired: boolean;
};
type Timings = {
  latency: Record<string, { p50: number; p95: number; count: number }>;
};

function Poster({ film, priority }: { film: Film; priority: boolean }) {
  const [failed, setFailed] = useState(false);
  const hue = (Number(film.id.slice(-3)) * 47) % 360;
  return (
    <div
      className="relative aspect-[2/3] overflow-hidden rounded-xl"
      style={{
        background:
          'linear-gradient(145deg,hsl(' + hue + ' 42% 33%),#10101b 95%)',
      }}
    >
      {film.poster && !failed ? (
        <img
          alt={film.name}
          fetchPriority={priority ? 'high' : 'auto'}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          src={film.poster}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          className="flex h-full flex-col justify-between p-4 text-white"
          aria-hidden="true"
        >
          <span className="text-xs font-medium uppercase tracking-widest text-white/70">
            {film.type === 'series' ? 'Phim bộ' : 'Phim lẻ'}
          </span>
          <span className="line-clamp-5 break-words text-xl font-semibold leading-tight">
            {film.name}
          </span>
        </div>
      )}
    </div>
  );
}

async function session(): Promise<string> {
  const res = await fetch('/personal/session', {
    method: 'POST',
    headers: { 'X-Personal-Hub': '1', Accept: 'application/json' },
  });
  if (!res.ok) throw Error('Cần đăng nhập bằng tài khoản quản trị Studio.');
  return (await res.json()).token;
}
async function api<T>(
  token: string,
  path: string,
  method = 'GET',
  payload?: unknown,
  signal?: AbortSignal
): Promise<T> {
  const res = await fetch(path, {
    method,
    signal,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(payload ? { 'Content-Type': 'application/json' } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (!res.ok)
    throw Error(
      res.status === 503
        ? 'Chưa tải được dữ liệu. Kiểm tra cấu hình TMDB.'
        : 'Không thể thực hiện. Kiểm tra cấu hình và thử lại.'
    );
  return res.json();
}

const seriesOnly = ['tv-shows', 'gameshow'];
const chip = 'rounded-full border px-3 py-1.5 text-sm ';
const style = (active: boolean) =>
  chip +
  (active
    ? 'border-purple-400 bg-purple-500/20 text-purple-200'
    : 'border-[--border] text-gray-300');
const panel = 'space-y-4 rounded-2xl border border-[--border] p-4';
const message = (e: unknown) =>
  e instanceof Error ? e.message : 'Có lỗi khi tải dữ liệu.';
const detail = (item: Film) =>
  'stremio:///detail/' + item.type + '/' + encodeURIComponent(item.id);

export function PersonalFeed({
  view,
  back,
}: {
  view: string;
  back: () => void;
}) {
  const { uuid, encryptedPassword } = useUserData();
  const [watch, setWatch] = useState<Film>();
  const liveRoot =
    uuid && encryptedPassword
      ? /^[0-9a-f-]{36}$/i.test(uuid)
        ? '/stremio/' + uuid + '/' + encryptedPassword
        : '/stremio/u/' + encodeURIComponent(uuid)
      : '';
  const [token, setToken] = useState('');
  const [profile, setProfile] = useState<Profile>();
  const [library, setLibrary] = useState<Library>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [films, setFilms] = useState<Film[]>([]);
  const [type, setType] = useState('movie');
  const [row, setRow] = useState('recommended');
  const [genre, setGenre] = useState<string[]>([]);
  const [region, setRegion] = useState('VN');
  const [revision, reload] = useState(0);
  const nextPage = useRef<HTMLDivElement>(null);
  const offset = useRef(0);
  const firstPages = useRef(
    new Map<string, { until: number; films: Film[] }>()
  );
  const generation = useRef(0);
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  const [more, setMore] = useState(false);
  const [sports, setSports] = useState<Sports>();
  const [group, setGroup] = useState('');
  const [timings, setTimings] = useState<Timings>();
  const [provider, setProvider] = useState('');
  const [sportTerm, setSportTerm] = useState('');
  const [connected, setConnected] = useState(false);
  const [link, setLink] = useState('');
  useEffect(() => {
    const ac = new AbortController();
    session()
      .then(async (key) => {
        if (ac.signal.aborted) return;
        setToken(key);
        const request = <T,>(url: string) =>
          api<T>(key, url, 'GET', undefined, ac.signal);
        if (view === 'sports') {
          const hub = await request<{ sports?: object; channelCount?: number }>(
            '/api/hub'
          );
          if (!ac.signal.aborted)
            setConnected(Boolean(hub.sports || hub.channelCount));
        } else if (view === 'feed') {
          await Promise.all([
            request<Library>('/api/library').then((lib) => {
              if (!ac.signal.aborted) setLibrary(lib);
            }),
            request<{ profile: Profile }>('/api/profile').then(
              ({ profile }) => {
                if (ac.signal.aborted) return;
                setProfile(profile);
                setGenre(profile.genres);
                setRegion(profile.region);
              }
            ),
          ]);
        }
      })
      .catch((e) => {
        if (!ac.signal.aborted) setError(message(e));
      });
    return () => {
      ac.abort();
      firstPages.current.clear();
      setToken('');
      setProfile(undefined);
      setConnected(false);
    };
  }, [view]);
  const path =
    '/' +
    token +
    '/catalog/' +
    type +
    '/pf-' +
    (query ? 'search/search=' + encodeURIComponent(query) : row);
  const catalogPage = async (url: string, signal?: AbortSignal) => {
    if (liveRoot) {
      try {
        const res = await fetch(liveRoot + url.slice(token.length + 1), {
          signal,
          cache: 'no-store',
          redirect: 'error',
        });
        if (res.ok && res.headers.get('x-studio-catalog') === 'personal')
          return (await res.json()) as { metas: Film[] };
      } catch (e) {
        if (signal?.aborted) throw e;
      }
    }
    return api<{ metas: Film[] }>(token, url, 'GET', undefined, signal);
  };
  const previousPage = useRef('');
  const pageSize = !query && ['saved', 'watched'].includes(row) ? 100 : 30;
  useEffect(() => {
    if (!token) return;
    const ac = new AbortController();
    setError('');
    generation.current++;
    setBusy(true);
    if (previousPage.current !== path) {
      previousPage.current = path;
      setFilms([]);
      setMore(false);
    }
    let refresh: ReturnType<typeof setTimeout> | undefined;
    async function load(attempt = 0) {
      const read = <T,>(url: string) =>
        api<T>(token, url, 'GET', undefined, ac.signal);
      if (view === 'feed') {
        const pages = firstPages.current;
        const cached = pages.get(liveRoot + '|' + path);
        const data =
          cached && cached.until > Date.now()
            ? { metas: cached.films }
            : await catalogPage(path + '.json', ac.signal);
        if (!ac.signal.aborted) {
          if (!query && data.metas.length && cached?.films !== data.metas) {
            if (pages.size >= 8) pages.delete(pages.keys().next().value!);
            pages.set(liveRoot + '|' + path, {
              until: Date.now() + 30000,
              films: data.metas,
            });
          }
          offset.current = data.metas.length;
          setFilms(data.metas);
          // Home can return just 8 posters with a valid continuation.
          setMore(
            data.metas.length > 0 &&
              (pageSize === 30 || data.metas.length === pageSize)
          );
        }
      } else if (view === 'monitor')
        setTimings(await read<Timings>('/api/performance'));
      else if (connected) {
        const data = await read<Sports>('/api/hub/sports');
        if (ac.signal.aborted) return;
        setSports(data);
        if (data.refreshing && attempt < 4) {
          refresh = setTimeout(() => {
            load(attempt + 1).catch((err) => {
              if (!ac.signal.aborted) setError(message(err));
            });
          }, 1400);
        }
      }
    }
    load()
      .catch((e) => {
        if (!ac.signal.aborted) setError(message(e));
      })
      .finally(() => {
        if (!ac.signal.aborted) setBusy(false);
      });
    return () => {
      clearTimeout(refresh);
      generation.current++;
      ac.abort();
    };
  }, [token, path, view, revision, connected, query, pageSize, liveRoot]);
  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const change = (film: Film, kind: string) =>
    perform(async () => {
      const data = await api<{ profile: Profile }>(
        token,
        '/api/interactions',
        'POST',
        { mediaId: film.id, kind }
      );
      firstPages.current.clear();
      setProfile(data.profile);
      const updated = data.profile;
      const inLibrary = [
        ...updated.likes,
        ...updated.saved,
        ...updated.favorites,
      ].includes(film.id);
      if (
        kind === 'dislike' ||
        (!query &&
          ((row === 'saved' && !inLibrary) ||
            (row === 'watched' && kind === 'unwatched')))
      ) {
        setFilms((current) => current.filter((item) => item.id !== film.id));
        if (!query && ['saved', 'watched'].includes(row))
          offset.current = Math.max(0, offset.current - 1);
      }
    });
  const save = () =>
    perform(async () => {
      const data = await api<{ profile: Profile }>(
        token,
        '/api/profile',
        'PUT',
        { genres: genre, region, favorites: profile?.favorites }
      );
      firstPages.current.clear();
      setProfile(data.profile);
      reload((v) => v + 1);
    });
  const next = () =>
    perform(async () => {
      const current = generation.current;
      const data = await catalogPage(
        path + (query ? '&' : '/') + 'skip=' + offset.current + '.json'
      );
      if (generation.current !== current) return;
      const ids = new Set(films.map((f) => f.id));
      const extra = data.metas.filter((f) => !ids.has(f.id));
      offset.current += data.metas.length;
      setMore(extra.length > 0 && offset.current <= 10000);
      setFilms([...films, ...extra]);
    });
  useEffect(() => {
    const el = nextPage.current;
    if (
      !el ||
      !more ||
      busy ||
      error ||
      offset.current >= pageSize * 4 ||
      !('IntersectionObserver' in window)
    )
      return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          observer.disconnect();
          void next();
        }
      },
      { rootMargin: '500px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [films, more, busy, error, path]);
  const title =
    view === 'feed'
      ? 'Dành cho bạn'
      : view === 'sports'
        ? 'Live & Replay'
        : 'Performance';
  return (
    <main className="mx-auto max-w-6xl space-y-5 px-4 pb-16 sm:px-8">
      {watch && token && (
        <LiveSources
          item={watch}
          token={token}
          root={liveRoot}
          close={() => setWatch(undefined)}
        />
      )}
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[--border] bg-gray-950/95 py-4">
        <button aria-label="Back" onClick={back}>
          <BiChevronLeft size={30} />
        </button>
        <h1 className="flex-1 text-xl font-semibold">{title}</h1>
        <button
          disabled={busy}
          className={style(false)}
          onClick={() => reload((v) => v + 1)}
        >
          Làm mới
        </button>
      </header>
      {view === 'feed' && <PersonalCatalogs onNavigate={back} />}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {(busy || (!token && !error)) && (
        <p
          role="status"
          className="fixed bottom-6 left-1/2 z-30 -translate-x-1/2 rounded-full bg-gray-800 px-4 py-2 text-sm"
        >
          {view === 'sports' ? 'Đang kiểm tra nguồn phát…' : 'Đang tải…'}
        </p>
      )}
      {view === 'feed' && profile && library && (
        <>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) setQuery(term.trim());
            }}
          >
            <input
              type="search"
              maxLength={80}
              placeholder="Tìm tên phim…"
              aria-label="Tìm tên phim"
              className="min-w-0 flex-1 rounded-xl border border-[--border] bg-gray-900 px-3"
              value={term}
              onChange={(e) => setTerm(e.target.value)}
            />
            <button disabled={busy} className={style(Boolean(query))}>
              Tìm
            </button>
            {query && (
              <button
                type="button"
                disabled={busy}
                className={style(false)}
                onClick={() => {
                  setQuery('');
                  setTerm('');
                }}
              >
                Xóa
              </button>
            )}
          </form>
          <div className="flex flex-wrap items-center gap-2">
            {['movie', 'series'].map((t) => (
              <button
                key={t}
                disabled={busy}
                className={style(type === t)}
                onClick={() => {
                  if (
                    (t === 'movie' && seriesOnly.includes(row)) ||
                    (t === 'series' && row === 'cinema')
                  )
                    setRow('recommended');
                  setType(t);
                }}
              >
                {t === 'movie' ? 'Phim lẻ' : 'Phim bộ'}
              </button>
            ))}
            <select
              aria-label="Catalog"
              className="max-w-full rounded-xl bg-gray-900 p-2"
              value={query ? 'search' : row}
              disabled={busy}
              onChange={(e) => {
                setQuery('');
                setTerm('');
                setRow(e.target.value);
              }}
            >
              {query && <option value="search">Kết quả · {query}</option>}
              {library.catalogs
                .filter(
                  (c) =>
                    !['languages', 'origins', 'library'].includes(c.id) &&
                    (type === 'series'
                      ? c.id !== 'cinema'
                      : !seriesOnly.includes(c.id))
                )
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
          <details className={panel} open={!profile.genres.length}>
            <summary className="cursor-pointer font-medium">
              Chọn gu phim · {genre.length}/12
            </summary>
            <div className="flex flex-wrap gap-2">
              {library.genres.map((g) => (
                <button
                  type="button"
                  key={g}
                  aria-pressed={genre.includes(g)}
                  disabled={!genre.includes(g) && genre.length >= 12}
                  className={style(genre.includes(g))}
                  onClick={() =>
                    setGenre(
                      genre.includes(g)
                        ? genre.filter((x) => x !== g)
                        : [...genre, g]
                    )
                  }
                >
                  {g}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-3">
              <select
                aria-label="Khu vực"
                className="rounded-xl bg-gray-900 px-3"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
              >
                {library.regions.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
              <Button rounded disabled={busy || !genre.length} onClick={save}>
                Lưu sở thích
              </Button>
            </div>
          </details>
          {!query && row === 'cinema' && (
            <p className="text-sm text-gray-300">
              Phim khởi chiếu tại {profile.region} trong 6 tuần gần nhất theo
              TMDB. Lịch từng rạp có thể khác.
            </p>
          )}
          {library.source === 'fixtures' && (
            <p className="text-sm text-[--muted]">Đang xem dữ liệu mẫu.</p>
          )}
        </>
      )}
      {view === 'feed' && token && (
        <>
          {!busy && !error && !films.length && <p>Chưa có phim phù hợp.</p>}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {films.map((item, index) => (
              <article
                key={item.id}
                className="min-w-0"
                style={{
                  contentVisibility: 'auto',
                  containIntrinsicSize: 'auto 350px',
                }}
              >
                <a href={detail(item)}>
                  <Poster key={item.poster} film={item} priority={index < 4} />
                  <h2 className="mt-2 truncate text-sm font-semibold">
                    {item.name}
                  </h2>
                  <p className="line-clamp-2 text-xs text-[--muted]">
                    {item.description}
                  </p>
                </a>
                <button
                  type="button"
                  className="mt-3 w-full rounded-xl border border-violet-400/30 bg-violet-400/10 py-2 text-sm font-semibold text-violet-200 hover:bg-violet-500/25"
                  onClick={() => setWatch(item)}
                >
                  Nguồn ngay
                </button>
                {profile && (
                  <div className="flex justify-between py-2">
                    <button
                      aria-label={
                        profile.likes.includes(item.id) ? 'Bỏ thích' : 'Thích'
                      }
                      aria-pressed={profile.likes.includes(item.id)}
                      className="p-2 aria-pressed:text-pink-400"
                      disabled={busy}
                      onClick={() =>
                        change(
                          item,
                          profile.likes.includes(item.id) ? 'unlike' : 'like'
                        )
                      }
                    >
                      <BiHeart size={20} />
                    </button>
                    <button
                      aria-label={
                        profile.watched.includes(item.id)
                          ? 'Bỏ đánh dấu đã xem'
                          : 'Đã xem'
                      }
                      aria-pressed={profile.watched.includes(item.id)}
                      className="p-2 aria-pressed:text-emerald-400"
                      disabled={busy}
                      onClick={() =>
                        change(
                          item,
                          profile.watched.includes(item.id)
                            ? 'unwatched'
                            : 'watched'
                        )
                      }
                    >
                      <BiCheckCircle size={20} />
                    </button>
                    <button
                      aria-label="Ẩn"
                      className="p-2"
                      disabled={busy}
                      onClick={() => change(item, 'dislike')}
                    >
                      <BiHide size={20} />
                    </button>
                    <button
                      aria-label={
                        profile.saved.includes(item.id) ? 'Bỏ lưu' : 'Lưu phim'
                      }
                      aria-pressed={profile.saved.includes(item.id)}
                      className="p-2 aria-pressed:text-purple-400"
                      disabled={busy}
                      onClick={() =>
                        change(
                          item,
                          profile.saved.includes(item.id) ? 'unsave' : 'save'
                        )
                      }
                    >
                      <BiBookmark size={20} />
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
          {more && (
            <div ref={nextPage}>
              <Button rounded disabled={busy} onClick={next}>
                Xem thêm
              </Button>
            </div>
          )}
        </>
      )}
      {view === 'sports' && token && (
        <>
          <SportsEditor
            onSaved={() => {
              setSports(undefined);
              setProvider('');
              void api<{ sports?: object; channelCount?: number }>(
                token,
                '/api/hub'
              )
                .then((hub) => {
                  setConnected(Boolean(hub.sports || hub.channelCount));
                  reload((v) => v + 1);
                })
                .catch((e) => setError(message(e)));
            }}
          />
          <details className={panel} open={!connected}>
            <summary className="cursor-pointer">Sports Streams</summary>
            <input
              autoComplete="off"
              type="password"
              aria-label="Sports Streams manifest"
              value={link}
              className="w-full rounded-xl bg-gray-900 p-3"
              placeholder="https://…/manifest.json"
              onChange={(e) => setLink(e.target.value)}
            />
            <Button
              rounded
              disabled={busy || !link.trim()}
              onClick={() =>
                perform(async () => {
                  await api(token, '/api/hub/connection', 'PUT', {
                    kind: 'sports',
                    manifest: link.trim(),
                  });
                  setLink('');
                  setConnected(
                    Boolean(
                      (
                        await api<{ sports?: object; channelCount?: number }>(
                          token,
                          '/api/hub'
                        )
                      ).sports
                    )
                  );
                  reload((v) => v + 1);
                })
              }
            >
              Lưu Sports Streams
            </Button>
            <Button
              disabled={busy}
              intent="gray-outline"
              onClick={() =>
                perform(async () => {
                  await api(token, '/api/hub/connection', 'PUT', {
                    kind: 'sports',
                    manifest: null,
                  });
                  const status = await api<{
                    sports?: object;
                    channelCount?: number;
                  }>(token, '/api/hub');
                  setConnected(Boolean(status.sports || status.channelCount));
                  setSports(undefined);
                  reload((v) => v + 1);
                })
              }
            >
              Gỡ Sports Streams
            </Button>
          </details>
          <div className="flex flex-wrap gap-2">
            {['', ...sportNames].map((g) => (
              <button
                key={g}
                className={style(group === g)}
                onClick={() => setGroup(g)}
              >
                {g || 'Tất cả'}
              </button>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              aria-label="Tìm sự kiện"
              className="rounded-xl bg-gray-900 p-3"
              value={sportTerm}
              placeholder="Tìm giải, đội hoặc chặng đua"
              onChange={(e) => setSportTerm(e.target.value)}
            />
            <select
              aria-label="Lọc add-on"
              className="rounded-xl bg-gray-900 p-3"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
            >
              <option value="">Tất cả nguồn</option>
              {[
                ...new Set([
                  ...(sports?.sources.map((s) => s.name) ?? []),
                  'Kênh riêng',
                ]),
              ].map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </div>
          {sports && (
            <>
              <div className="flex flex-wrap gap-2">
                {sports.sources.map((source, i) => (
                  <span
                    key={i}
                    className={style(
                      source.candidates + source.replayCount > 0
                    )}
                  >
                    {source.name} ·{' '}
                    {source.failed
                      ? 'Lỗi Live'
                      : source.candidates + ' sự kiện'}{' '}
                    ·{' '}
                    {source.replayFailed
                      ? 'Lỗi Replay'
                      : source.replayCount + ' replay'}
                    {source.setupRequired ? ' · Kiểm tra manifest cá nhân' : ''}
                  </span>
                ))}
              </div>
              <p className="text-sm text-gray-400">
                Lịch Live do add-on cung cấp. Chọn sự kiện để tải nguồn phát.
                {sports.refreshing && ' Đang tải thêm…'}
              </p>
              {sports.failed && <p>Không tải được lịch live.</p>}
              {sports.setupRequired && (
                <p>
                  Có nguồn yêu cầu cấu hình. Kiểm tra manifest của add-on đó.
                </p>
              )}
              {sports.blockedHosts.length > 0 && (
                <p className="break-all">
                  CDN chưa duyệt · {sports.blockedHosts.join(', ')}
                </p>
              )}
              {(['live', 'replays'] as const).map((k) => {
                const selected = sports[k].filter(
                  (i) =>
                    (!group || i.description?.endsWith(' · ' + group)) &&
                    (!provider ||
                      (i.providers ?? ['Kênh riêng']).includes(provider)) &&
                    i.name
                      .toLocaleLowerCase()
                      .includes(sportTerm.trim().toLocaleLowerCase())
                );
                return (
                  <section key={k} className={panel}>
                    <h2 className="font-semibold">
                      {k === 'live' ? 'Live Sport' : 'Replay'}
                    </h2>
                    {selected.map((i) => (
                      <a
                        key={i.id}
                        href={detail(i)}
                        className="block border-t border-[--border] pt-3"
                      >
                        {i.name}
                        <span className="block text-xs text-gray-400">
                          {i.providers?.join(' · ') || 'Kênh riêng'}
                          {i.streamCount
                            ? ' · ' + i.streamCount + ' nguồn phát'
                            : ''}
                        </span>
                      </a>
                    ))}
                    {!selected.length && (
                      <p className="text-sm text-[--muted]">
                        Chưa có sự kiện phù hợp.
                      </p>
                    )}
                  </section>
                );
              })}
            </>
          )}
        </>
      )}
      {view === 'monitor' && timings && (
        <section className={panel}>
          <p className="text-sm text-[--muted]">
            Độ trễ máy chủ theo thao tác · trung vị và p95
          </p>
          {Object.entries(timings.latency).map(([key, t]) => (
            <div key={key} className="flex flex-wrap justify-between gap-3">
              <span>{key}</span>
              <span>
                {t.p50} / {t.p95} ms · {t.count} lượt
              </span>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
