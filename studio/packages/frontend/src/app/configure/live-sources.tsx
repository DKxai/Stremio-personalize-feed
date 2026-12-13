import React, { useEffect, useRef, useState } from 'react';

type Film = { id: string; name: string; type: string };
type Row = { title: string; detail: string; resolution?: string; url?: string };
type Track = {
  source?: string;
  provider?: string;
  name?: string;
  lang: string;
  url: string;
};
type Snapshot = {
  subtitles?: Track[];
  streams?: Row[];
  ms: number;
  done?: boolean;
  failed?: boolean;
  timeout?: boolean;
};
type Episode = { id: string; season: number; episode: number; title?: string };

const pill =
  'inline-flex items-center rounded-xl border border-white/15 px-3 py-2 text-sm hover:bg-white/10';
const primary =
  'inline-flex items-center rounded-xl bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-500';

async function readStream(
  response: Response,
  update: (event: Snapshot) => void
) {
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get('content-type')?.startsWith('application/x-ndjson')
  )
    throw Error();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let part = '';
  for (;;) {
    const { value, done } = await reader.read();
    part += decoder.decode(value, { stream: !done });
    const lines = part.split('\n');
    part = lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      const event: Snapshot = JSON.parse(line);
      update(event);
      if (event.done || event.failed || event.timeout) return;
    }
    if (done) throw Error();
  }
}

function Tracks({ path }: { path: string }) {
  const [tracks, set] = useState<Track[]>();
  const [error, fail] = useState('');
  const [stage, report] = useState('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    abort.current = ac;
    let received = false;
    void fetch(path, {
      headers: { accept: 'application/x-ndjson' },
      signal: ac.signal,
      cache: 'no-store',
      redirect: 'error',
    })
      .then(async (res) => {
        if (
          res.headers.get('content-type')?.startsWith('application/x-ndjson')
        ) {
          await readStream(res, (event) => {
            if (ac.signal.aborted) return;
            if (event.subtitles) {
              received = true;
              set(event.subtitles.filter((t) => t.provider));
            }
            if (!received && event.done) set([]);
            if (event.failed || event.timeout)
              fail('Một nguồn phụ đề chưa phản hồi.');
          });
          return;
        }
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.subtitles)) throw Error();
        if (!ac.signal.aborted)
          set(data.subtitles.filter((t: Track) => t.provider));
      })
      .catch(() => {
        if (!ac.signal.aborted) fail('Không tải được phụ đề.');
      });
    return () => ac.abort();
  }, [path]);
  if (!tracks)
    return (
      <p className="text-xs text-gray-400">{error || 'Đang tìm phụ đề…'}</p>
    );
  const labels = new Map<string, number>();
  for (const t of tracks)
    if (t.source !== 'ai') {
      const label = t.provider + ' · ' + t.lang;
      labels.set(label, (labels.get(label) || 0) + 1);
    }
  const ticket = tracks.find(
    (t) =>
      t.source === 'ai' &&
      t.url.startsWith(location.origin + '/stremio/ai-sub/') &&
      /^\/stremio\/ai-sub\/[a-f0-9]{48}\.srt$/.test(
        t.url.slice(location.origin.length)
      )
  );
  async function prepare(url: string) {
    const signal = abort.current?.signal;
    report('waiting');
    try {
      const res = await fetch(url, {
        signal,
        cache: 'no-store',
        redirect: 'error',
      });
      if (signal?.aborted) return;
      if (!res.ok) {
        report(
          res.status === 429
            ? 'Hết hạn mức hoặc đang có bản dịch khác. Thử lại sau.'
            : res.status === 404
              ? 'Liên kết hết hạn hoặc cấu hình đã đổi. Mở lại nguồn.'
              : 'Dịch chưa xong. Xem lý do tại Phụ đề AI → Cập nhật trạng thái.'
        );
        return;
      }
      const srt = await res.text();
      if (!srt.includes(' --> ')) throw Error();
      if (!signal?.aborted) report('ready');
    } catch {
      if (!signal?.aborted)
        report('Kết nối bị ngắt. Kiểm tra lại trạng thái dịch trong Studio.');
    }
  }
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap gap-1.5 text-xs text-gray-200">
        {Array.from(labels, ([label, n]) => (
          <span key={label} className="rounded-lg bg-white/10 px-2 py-1">
            {label} ×{n}
          </span>
        ))}
        {!labels.size && <span>Chưa tìm thấy phụ đề nguồn.</span>}
      </div>
      {tracks.some(
        (t) => t.source !== 'ai' && t.url?.startsWith('https://')
      ) && (
        <details className="rounded-xl border border-white/10 px-3 py-2 text-xs">
          <summary className="cursor-pointer">
            Xem và tải phụ đề gốc theo nguồn
          </summary>
          {tracks
            .filter((t) => t.source !== 'ai' && t.url?.startsWith('https://'))
            .map((t, i) => (
              <a
                key={i}
                href={t.url}
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                target="_blank"
                className="block break-words py-2 text-violet-200 underline"
              >
                {t.lang} · {t.name || t.provider}
              </a>
            ))}
        </details>
      )}
      {ticket ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-violet-200">
          {stage === 'ready' ? (
            <a download="tieng-viet.srt" className={pill} href={ticket.url}>
              Tải SRT tiếng Việt
            </a>
          ) : (
            <button
              className={pill}
              type="button"
              disabled={stage === 'waiting'}
              onClick={() => prepare(ticket.url)}
            >
              Chuẩn bị phụ đề AI
            </button>
          )}
          <span role="status">
            {stage === 'ready'
              ? 'Đã dịch xong · Giữ mốc thời gian gốc'
              : stage === 'waiting'
                ? 'Đang dịch… Bạn có thể mở nguồn trong lúc chờ.'
                : stage ||
                  ticket.name + ' · Gửi lời thoại và dùng hạn mức khi nhấn'}
          </span>
        </div>
      ) : (
        <p className="text-xs text-gray-400">
          Để dịch, bật model của bạn và thêm phụ đề tiếng Anh. Xem chẩn đoán
          trong Phụ đề AI.
        </p>
      )}
    </section>
  );
}

function Results({
  item,
  root,
  video,
}: {
  item: Film;
  root: string;
  video: string;
}) {
  const [rows, set] = useState<Row[]>([]);
  const [first, mark] = useState<number>();
  const [status, show] = useState('Đang tìm nguồn…');
  const path = '/' + item.type + '/' + encodeURIComponent(video) + '.json';
  useEffect(() => {
    const ac = new AbortController();
    const start = performance.now();
    let found = false;
    void fetch(root + '/stream' + path, {
      headers: { accept: 'application/x-ndjson' },
      signal: ac.signal,
      cache: 'no-store',
      redirect: 'error',
    })
      .then((response) =>
        readStream(response, (event) => {
          if (ac.signal.aborted) return;
          if (event.streams?.length) {
            if (!found) mark(Math.round(performance.now() - start));
            found = true;
            set(event.streams);
            show('Đang tìm thêm…');
          }
          if (event.done)
            show(
              found ? 'Đã tải xong' : 'Không tìm thấy nguồn phù hợp với bộ lọc.'
            );
          if (event.failed)
            show('Có nguồn gặp lỗi. Kiểm tra addon và dịch vụ phát.');
          if (event.timeout) show('Đã đạt giới hạn chờ 30 giây.');
        })
      )
      .catch(() => {
        if (!ac.signal.aborted)
          show('Không kết nối được. Kiểm tra phiên Studio và bản máy chủ.');
      });
    return () => ac.abort();
  }, [path, root]);
  const stremio =
    'stremio:///detail/' +
    item.type +
    '/' +
    encodeURIComponent(item.id) +
    '/' +
    encodeURIComponent(video);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div role="status">
          {first !== undefined && (
            <p className="mb-1 font-semibold text-emerald-300">
              {rows.length} nguồn · Nguồn đầu sau {first} ms
            </p>
          )}
          <span className="text-gray-300">{status}</span>
        </div>
        <a className={pill} href={stremio}>
          Mở Stremio
        </a>
      </div>
      <Tracks path={root + '/subtitles' + path} />
      <ol className="space-y-2">
        {rows.map((r, i) => (
          <li
            key={r.url || r.title + r.detail + i}
            className="space-y-2 rounded-2xl border border-white/10 bg-white/5 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="min-w-0 whitespace-pre-line break-words text-sm">
                {r.title}
              </strong>
              {r.url?.startsWith('https://') ? (
                <a
                  className={primary}
                  href={r.url}
                  rel="noopener noreferrer"
                  target="_blank"
                  referrerPolicy="no-referrer"
                >
                  Mở video
                </a>
              ) : (
                <span className="text-xs text-gray-400">Phát qua Stremio</span>
              )}
            </div>
            <p className="whitespace-pre-line break-words text-xs leading-relaxed text-gray-300">
              {r.detail}
            </p>
          </li>
        ))}
      </ol>
    </>
  );
}

export function LiveSources({
  item,
  root,
  token,
  close,
  directVideo,
}: {
  item: Film;
  root: string;
  token: string;
  directVideo?: string;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [episodes, list] = useState<Episode[]>();
  const [video, choose] = useState(
    directVideo || (item.type === 'movie' ? item.id : '')
  );
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const ac = new AbortController();
    if (!directVideo && root && item.type === 'series')
      void fetch(
        '/' +
          encodeURIComponent(token) +
          '/meta/series/' +
          encodeURIComponent(item.id) +
          '.json',
        { signal: ac.signal, redirect: 'error' }
      )
        .then((res) => res.json())
        .then((data) => {
          const videos: Episode[] = data.meta?.videos ?? [];
          if (!ac.signal.aborted)
            list(
              videos.filter(
                (v) =>
                  v.id?.startsWith(item.id + ':') && Number.isInteger(v.episode)
              )
            );
        })
        .catch(() => {
          if (!ac.signal.aborted) list([]);
        });
    return () => {
      ac.abort();
      el.close();
    };
  }, [item.id, item.type, token, root, directVideo]);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="live-title"
      onCancel={close}
      className="m-auto max-h-[90dvh] w-[94vw] max-w-xl overflow-y-auto rounded-3xl border border-white/10 bg-[#141421] p-0 text-white shadow-xl backdrop:bg-black/75"
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-white/10 bg-[#141421] p-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-widest text-violet-300">
            Nguồn ngay
          </p>
          <h2 id="live-title" className="truncate font-semibold">
            {item.name}
          </h2>
        </div>
        <button type="button" className={pill} onClick={close}>
          Đóng
        </button>
      </header>
      <div className="space-y-4 p-4">
        {!root ? (
          <p>Mở hồ sơ đã lưu trong Studio để xem nguồn.</p>
        ) : (
          <>
            {!directVideo &&
              item.type === 'series' &&
              (episodes === undefined ? (
                <p>Đang tìm tập…</p>
              ) : episodes.length ? (
                <select
                  className="block w-full rounded-xl bg-gray-800 p-3"
                  aria-label="Chọn tập"
                  value={video}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">Chọn tập</option>
                  {episodes.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      Mùa {ep.season} · Tập {ep.episode} {ep.title}
                    </option>
                  ))}
                </select>
              ) : (
                <p>
                  Chưa lấy được danh sách tập.{' '}
                  <a
                    className="underline"
                    href={
                      'stremio:///detail/series/' + encodeURIComponent(item.id)
                    }
                  >
                    Mở Stremio
                  </a>
                </p>
              ))}
            {video && (
              <Results
                key={root + video}
                root={root}
                video={video}
                item={item}
              />
            )}
            <p className="text-xs leading-relaxed text-gray-400">
              Chế độ nhanh hỏi song song các addon đã bật, bỏ qua thứ tự nhóm và
              không tải trước tập kế tiếp.
            </p>
          </>
        )}
      </div>
    </dialog>
  );
}
