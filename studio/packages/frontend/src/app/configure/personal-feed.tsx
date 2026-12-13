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
type Playback = {
  revision: number;
  rules: { prefetch: boolean; quick: boolean; [key: string]: unknown };
};
type Sports = {
  sources: {
    name: string;
    candidates: number;
    replays: number;
    failed: boolean;
    replayFailed: boolean;
    setupRequired: boolean;
  }[];
  refreshing: boolean;
  live: Film[];
  replays: Film[];
  blockedHosts: string[];
  failed: boolean;
  setupRequired: boolean;
};
type Timings = {
  counters: Record<string, number>;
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
  signal?: AbortSignal,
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
        : 'Không thể thực hiện. Kiểm tra cấu hình và thử lại.',
    );
  return res.json();
}

export function PersonalFeedLink({ manifest }: { manifest: string }) {
  const [message, setMessage] = useState('');
  const [busy, start] = useState(false);
  const link = async () => {
    start(true);
    try {
      const url = new URL(manifest);
      if (url.origin !== location.origin) throw Error();
      const variants = url.searchParams.get('v');
      if (variants) {
        url.pathname = url.pathname.replace(
          /\/manifest\.json$/,
          '/v/' + variants + '/manifest.json',
        );
        url.search = '';
      }
      await api(await session(), '/api/hub/connection', 'PUT', {
        kind: 'studio',
        manifest: url.href,
      });
      setMessage('Đã liên kết. Cài Personal Feed từ mục Dành cho bạn.');
    } catch {
      setMessage(
        'Hãy lưu cấu hình trên Studio này và đăng nhập bằng tài khoản quản trị.',
      );
    } finally {
      start(false);
    }
  };
  return (
    <div className="space-y-2">
      <Button
        intent="gray-outline"
        disabled={!manifest}
        loading={busy}
        onClick={link}
      >
        Link to Personal Feed
      </Button>
      <p role="status" className="text-sm">
        {message}
      </p>
    </div>
  );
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
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  const [more, setMore] = useState(false);
  const [playback, setPlayback] = useState<Playback>();
  const [sports, setSports] = useState<Sports>();
  const [group, setGroup] = useState('');
  const [timings, setTimings] = useState<Timings>();
  const [connected, setConnected] = useState(false);
  const [link, setLink] = useState('');
  const [provider, setProvider] = useState('stremverse');
  const [savedLinks, setSavedLinks] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const ac = new AbortController();
    session()
      .then(async (key) => {
        if (ac.signal.aborted) return;
        // Fetch the first shelf alongside the profile and settings requests.
        setToken(key);
        const request = <T,>(url: string) =>
          api<T>(key, url, 'GET', undefined, ac.signal);
        const [lib, data, hub] = await Promise.all([
          request<Library>('/api/library'),
          request<{ profile: Profile }>('/api/profile'),
          request<
            Playback & {
              streamEnabled: boolean;
              sports?: object;
              connections?: string[];
            }
          >('/api/hub'),
        ]);
        if (ac.signal.aborted) return;
        if (hub.streamEnabled && hub.rules) {
          setPlayback({ revision: hub.revision, rules: hub.rules });
        }
        setProfile(data.profile);
        setGenre(data.profile.genres);
        setRegion(data.profile.region);
        setLibrary(lib);
        setConnected(Boolean(hub.sports));
        setSavedLinks(hub.connections ?? []);
      })
      .catch((e) => {
        if (!ac.signal.aborted) setError(message(e));
      });
    return () => ac.abort();
  }, []);
  const path =
    '/' +
    token +
    '/catalog/' +
    type +
    '/pf-' +
    (query ? 'search/search=' + encodeURIComponent(query) : row);
  const pages = useRef(0);
  const currentShelf = useRef('');
  const loadSports = view === 'sports' && connected;
  useEffect(() => {
    if (!token) return;
    const ac = new AbortController();
    setError('');
    setBusy(true);
    // Keep the current posters visible during refresh. A genuine navigation
    // clears them so they can never be mistaken for the new query.
    if (currentShelf.current !== path) {
      currentShelf.current = path;
      setFilms([]);
      setMore(false);
    }
    let refresh: ReturnType<typeof setTimeout> | undefined;
    async function load(attempt = 0) {
      const read = <T,>(url: string) =>
        api<T>(token, url, 'GET', undefined, ac.signal);
      if (view === 'feed') {
        const data = await read<{ metas: Film[] }>(path + '.json');
        if (!ac.signal.aborted) {
          offset.current = data.metas.length;
          setFilms(data.metas);
          pages.current = 1;
          setMore(data.metas.length > 0);
        }
      } else if (view === 'monitor')
        setTimings(await read<Timings>('/api/performance'));
      else if (loadSports) {
        const result = await read<Sports>('/api/hub/sports');
        if (ac.signal.aborted) return;
        setSports(result);
        if (result.refreshing && attempt < 3) {
          refresh = setTimeout(() => {
            load(attempt + 1).catch((e) => {
              if (!ac.signal.aborted) setError(message(e));
            });
          }, 1500);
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
      ac.abort();
    };
  }, [token, path, view, revision, loadSports]);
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
        { mediaId: film.id, kind },
      );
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
        { genres: genre, region, favorites: profile?.favorites },
      );
      setProfile(data.profile);
      reload((v) => v + 1);
    });
  const next = () =>
    perform(async () => {
      const data = await api<{ metas: Film[] }>(
        token,
        path + (query ? '&' : '/') + 'skip=' + offset.current + '.json',
      );
      const ids = new Set(films.map((f) => f.id));
      const extra = data.metas.filter((f) => !ids.has(f.id));
      offset.current += data.metas.length;
      pages.current++;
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
      pages.current >= 4 ||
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
      { rootMargin: '500px 0px' },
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
          {view === 'sports' ? 'Đang tải danh mục thể thao…' : 'Đang tải…'}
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
                  if (t === 'movie' && seriesOnly.includes(row))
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
                    (type === 'series' || !seriesOnly.includes(c.id)),
                )
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <a
              className={style(false)}
              href={
                'stremio://' + location.host + '/' + token + '/manifest.json'
              }
            >
              Cài Personal Feed
            </a>
          </div>
          {playback && (
            <div className="space-y-1.5 text-sm">
              <div className="flex flex-wrap gap-2">
                {(['prefetch', 'quick'] as const).map((key) => (
                  <button
                    key={key}
                    className={style(playback.rules[key])}
                    disabled={busy}
                    aria-pressed={playback.rules[key]}
                    onClick={() =>
                      perform(async () => {
                        const rules = {
                          ...playback.rules,
                          [key]: !playback.rules[key],
                        };
                        const { revision } = await api<{ revision: number }>(
                          token,
                          '/api/hub/rules',
                          'PUT',
                          { revision: playback.revision, rules },
                        );
                        setPlayback({ revision, rules });
                      })
                    }
                  >
                    {key === 'prefetch' ? 'Tìm nguồn trước' : 'Trả nguồn nhanh'}
                    {playback.rules[key] ? ' · Bật' : ' · Tắt'}
                  </button>
                ))}
              </div>
              <p className="text-[--muted]">
                Tìm trước có thể tốn thêm lượt tra cứu khi mở chi tiết. Tắt trả
                nhanh để chờ đủ nguồn.
              </p>
            </div>
          )}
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
                        : [...genre, g],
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
              <a className={style(false)} href="/configure?page=preferences">
                Tùy chọn khác
              </a>
            </div>
          </details>
          {library.source === 'fixtures' && (
            <p className="text-sm text-[--muted]">Đang xem dữ liệu mẫu.</p>
          )}
          {!busy && !error && !films.length && <p>Chưa có phim phù hợp.</p>}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {busy &&
              !films.length &&
              Array.from({ length: 6 }, (_, i) => (
                <div
                  key={i}
                  aria-hidden="true"
                  className="aspect-[2/3] rounded-xl bg-gray-900 motion-safe:animate-pulse"
                />
              ))}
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
                        profile.likes.includes(item.id) ? 'unlike' : 'like',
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
                          : 'watched',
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
                        profile.saved.includes(item.id) ? 'unsave' : 'save',
                      )
                    }
                  >
                    <BiBookmark size={20} />
                  </button>
                </div>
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
          <details
            className={panel}
            open={
              !connected ||
              !sports?.sources.some((s) => s.candidates || s.replays)
            }
          >
            <summary className="cursor-pointer">Nguồn Live & Replay</summary>
            <p className="my-3 text-sm text-[--muted]">
              Studio tự đọc các catalog thể thao từ cấu hình đã liên kết. Bạn
              cũng có thể thêm riêng từng nguồn.
            </p>
            <div className="flex flex-wrap gap-2">
              {Object.entries({
                stremverse: 'StremVerse',
                sports: 'Sports Streams',
                formulio: 'Formulio · F1',
              }).map(([id, name]) => (
                <button
                  key={id}
                  className={style(provider === id)}
                  aria-pressed={provider === id}
                  onClick={() => {
                    setProvider(id);
                    setLink('');
                    setNotice('');
                  }}
                >
                  {name}
                  {savedLinks.includes(id) ? ' ✓' : ''}
                </button>
              ))}
            </div>
            <a
              className="my-3 block text-sm underline"
              target="_blank"
              rel="noreferrer"
              href={
                provider === 'formulio'
                  ? 'https://formulio.hayd.uk/'
                  : provider === 'sports'
                    ? 'https://sports.highfly.to/configure'
                    : 'https://stremverse1.alwaysdata.net/'
              }
            >
              {provider === 'formulio'
                ? 'Tạo manifest Formulio với Real-Debrid để xem lại từng phiên đua'
                : provider === 'sports'
                  ? 'Tạo manifest cá nhân có Live Now và Recaps nếu gói hỗ trợ'
                  : 'Tùy chỉnh StremVerse hoặc để trống để dùng bản công khai'}
            </a>
            <input
              autoComplete="off"
              type="password"
              aria-label="Manifest thể thao"
              value={link}
              maxLength={8192}
              className="mb-3 w-full rounded-xl bg-gray-900 p-3"
              placeholder={
                provider === 'stremverse'
                  ? 'Manifest riêng (tùy chọn)'
                  : 'https://…/manifest.json'
              }
              onChange={(e) => setLink(e.target.value)}
            />
            <Button
              rounded
              disabled={busy || (provider !== 'stremverse' && !link.trim())}
              onClick={() =>
                perform(async () => {
                  await api(token, '/api/hub/connection', 'PUT', {
                    kind: provider,
                    manifest:
                      link.trim() ||
                      'https://stremverse1.alwaysdata.net/manifest.json',
                  });
                  setLink('');
                  setSavedLinks((prev) => [...new Set([...prev, provider])]);
                  setSports(undefined);
                  setConnected(true);
                  setNotice(
                    'Đã lưu. Cài lại Personal Feed nếu Stremio chưa có các hàng thể thao.',
                  );
                  reload((v) => v + 1);
                })
              }
            >
              {provider === 'stremverse' && !link.trim()
                ? 'Dùng StremVerse công khai'
                : 'Lưu kết nối'}
            </Button>
            <a href="/configure?page=live" className="ml-3 text-sm underline">
              Quản lý kết nối
            </a>
          </details>
          {notice && <p role="status">{notice}</p>}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {sports?.sources.map((s) => (
              <span key={s.name} className="rounded-lg bg-gray-900 px-3 py-2">
                {s.name} · {s.candidates} live · {s.replays} xem lại
                {s.failed || s.replayFailed ? ' · Lỗi tải' : ''}
                {s.setupRequired
                  ? s.name === 'Sports Streams'
                    ? ' · Cần manifest cá nhân có quyền xem'
                    : ' · Kiểm tra manifest và quyền truy cập'
                  : ''}
              </span>
            ))}
            {sports?.refreshing && <span role="status">Đang tải thêm…</span>}
          </div>
          <p className="text-sm text-[--muted]">
            Lịch live lấy từ add-on. Các nguồn HTTPS ngoài danh sách CDN được mở
            trực tiếp trên thiết bị.
          </p>
          <div className="flex flex-wrap gap-2">
            {['', 'F1', 'Bóng đá', 'Khác'].map((g) => (
              <button
                key={g}
                className={style(group === g)}
                onClick={() => setGroup(g)}
              >
                {g || 'Tất cả'}
              </button>
            ))}
          </div>
          {sports && (
            <>
              {sports.blockedHosts.length > 0 && (
                <p className="break-all">
                  CDN chưa được máy chủ kiểm tra ·{' '}
                  {sports.blockedHosts.join(', ')}
                </p>
              )}
              {(['live', 'replays'] as const).map((k) => {
                const selected = sports[k].filter(
                  (i) => !group || i.description?.endsWith(' · ' + group),
                );
                return (
                  <section key={k} className={panel}>
                    <h2 className="font-semibold">
                      {k === 'live' ? 'Live theo nguồn' : 'Xem lại'}
                    </h2>
                    {selected.map((i) => (
                      <a
                        key={i.id}
                        href={detail(i)}
                        className="block border-t border-[--border] pt-3"
                      >
                        <span className="block break-words">{i.name}</span>
                        <span className="text-sm text-[--muted]">
                          {i.description}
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
          <p className="text-sm text-[--muted]">
            Không có nguồn sau lọc ·{' '}
            {timings.counters['stream.filtered_out'] || 0} lượt. Chỉ nhận thông
            báo · {timings.counters['stream.diagnostics_only'] || 0} lượt. Không
            có kết quả cuối · {timings.counters['lookup.empty'] || 0} lượt.
          </p>
          <a className="block underline" href="/configure?page=performance">
            Xem từng nguồn
          </a>
        </section>
      )}
    </main>
  );
}
