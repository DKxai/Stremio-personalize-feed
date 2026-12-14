import { TranslationPanel } from './translation-panel';
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@aiostreams/ui/button';
import { useUserData } from '@/context/userData';
import { useMenu } from '@/context/menu';
import { useStatus } from '@/context/status';
import { useSession } from '@/context/session';
import {
  fetchManifest,
  personalProfile,
  pushLinkedAccount,
  setProgressiveStreams,
} from '@/lib/api';
import { linkedAccountsQuery } from '@/lib/queries';

type State = Awaited<ReturnType<typeof personalProfile>>;

export function PersonalCatalogs({
  manifestUrl,
  onNavigate,
  children,
}: {
  manifestUrl?: string;
  onNavigate?: () => void;
  children?: React.ReactNode;
}) {
  const { uuid, password, encryptedPassword } = useUserData();
  const { user, loading } = useSession();
  const { status } = useStatus();
  const { setPage } = useMenu();
  const navigate = (page: 'configuration' | 'stremio') => {
    onNavigate?.();
    setPage(page);
  };
  const { data: accounts, refetch } = useQuery(
    linkedAccountsQuery(uuid ? { uuid, password } : null)
  );
  const [busy, working] = React.useState(false);
  const [message, notify] = React.useState('');
  const [error, fail] = React.useState('');
  const [current, show] = React.useState<State>();
  const [movieRows, countMovies] = React.useState(0);
  const [checked, mark] = React.useState('');
  const generation = React.useRef(0);
  const direct =
    uuid && encryptedPassword
      ? /^[0-9a-f-]{36}$/i.test(uuid)
        ? '/stremio/' + uuid + '/' + encryptedPassword + '/manifest.json'
        : '/stremio/u/' + encodeURIComponent(uuid) + '/manifest.json'
      : '';
  const url = manifestUrl || direct;
  const identity = uuid + '|' + url;
  const admin = user?.isAdmin;
  const refresh = React.useCallback(
    async (enabled?: boolean, translate?: boolean) => {
      if (!uuid || !admin) return;
      const run = ++generation.current;
      working(true);
      fail('');
      notify('');
      mark('');
      try {
        const data = await personalProfile(
          { uuid, password },
          enabled,
          translate,
          enabled === undefined && translate === undefined
        );
        if (run !== generation.current) return;
        show(data);
        if (data.enabled) {
          // Verify the same URL as the install card, including aliases and variants.
          if (!url) throw Error('Chưa có đường dẫn cài đặt.');
          const manifest = await fetchManifest(url);
          if (run !== generation.current) return;
          countMovies(
            manifest.catalogs?.filter(
              (row: {
                type: string;
                id: string;
                extra?: { isRequired?: boolean }[];
              }) =>
                row.type === 'movie' &&
                row.id.startsWith('pf-movie-') &&
                !row.extra?.some((e) => e.isRequired)
            ).length ?? 0
          );
          if (
            !Array.isArray(manifest.catalogs) ||
            !data.catalogs.length ||
            !data.catalogs.every((c) =>
              manifest.catalogs.some(
                (entry: { id: string; type: string }) =>
                  entry.id === c.id && entry.type === c.type
              )
            )
          ) {
            fail(
              'Đường dẫn Studio chưa trả đủ catalog. Kiểm tra lại hồ sơ hoặc bí danh trước khi cài.'
            );
            return;
          }
        }
        mark(identity);
        if (enabled !== undefined)
          notify('Đã lưu. Đồng bộ lại tài khoản Stremio để cập nhật Home.');
      } catch {
        if (run === generation.current)
          fail(
            'Chưa xác minh được catalog. Kiểm tra đăng nhập quản trị và hồ sơ Studio rồi thử lại.'
          );
      } finally {
        if (run === generation.current) working(false);
      }
    },
    [uuid, password, admin, url, identity]
  );

  React.useEffect(() => {
    show(undefined);
    mark('');
    fail('');
    notify('');
    void refresh();
    return () => {
      generation.current++;
    };
  }, [refresh]);

  if (loading) return <p role="status">Đang kiểm tra phiên Studio…</p>;
  if (!admin)
    return (
      <>
        <p className="mb-3 text-sm text-amber-300">
          Đăng nhập quản trị để kiểm tra catalog cá nhân.
        </p>
        {children}
      </>
    );
  if (!uuid)
    return (
      <div className="rounded-xl border border-gray-700 p-4">
        <strong>Catalog cá nhân trong Studio</strong>
        <p className="my-2 text-sm">
          Mở hồ sơ đã lưu hoặc tạo cấu hình để nhận Dành cho bạn, Live Sport và
          Replay.
        </p>
        <Button intent="gray-outline" onClick={() => navigate('configuration')}>
          Mở Configuration
        </Button>
      </div>
    );

  const ready = checked === identity;
  const linked = (accounts ?? []).filter((a) => a.platform === 'stremio');
  async function sync(id: string, label: string) {
    if (
      !uuid ||
      !window.confirm(
        'Cập nhật add-on Studio trên tài khoản ' +
          label +
          ' bằng các cấu hình đã liên kết?'
      )
    )
      return;
    working(true);
    notify('');
    try {
      const result = await pushLinkedAccount({ uuid, password }, id);
      notify(
        result.outcomes.some((o) => o.status !== 'unchanged')
          ? 'Đã đồng bộ. Đóng rồi mở lại Stremio để tải Home.'
          : 'Không có mục được cập nhật. Kiểm tra add-on và tài khoản đã liên kết.'
      );
      void refetch();
    } catch {
      notify('Đồng bộ chưa thành công. Kiểm tra Linked accounts bên dưới.');
    } finally {
      working(false);
    }
  }
  return (
    <>
      <section className="mb-4 min-w-0 space-y-3 rounded-xl border border-gray-700 bg-gray-900/40 p-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="text-base">Catalog cá nhân trong Studio</strong>
          <span className="font-mono text-xs text-gray-400">
            Studio · {status?.commit?.slice(0, 7)}
          </span>
        </div>
        {busy && <p role="status">Đang kiểm tra và cập nhật…</p>}
        {error && (
          <p role="alert" className="text-amber-300">
            {error}
          </p>
        )}
        {current?.enabled && (
          <TranslationPanel key={uuid} credentials={{ uuid, password }} />
        )}
        {current &&
          ready &&
          (current.enabled ? (
            <>
              <p role="status" className="font-medium text-emerald-300">
                Đã xác minh {current.catalogs.length} catalog trong manifest
                Studio · {movieRows} hàng phim lẻ trên Home
              </p>
              <p>
                Bản gộp V10 trả nguồn và phụ đề đầu tiên ngay khi có. Chọn Nguồn ngay
                để xem danh sách được cập nhật liên tục. Nếu cần thêm các đợt ngay
                trong Stremio, dùng bộ tách và chọn All. Khi bật nhóm điều kiện,
                bản gộp vẫn tôn trọng thứ tự của nhóm.
              </p>
              <details>
                <summary className="cursor-pointer">
                  Xem danh sách catalog
                </summary>
                <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                  {current.catalogs.map((c) => (
                    <li key={c.type + ':' + c.id}>
                      {c.name} <span className="text-gray-400">· {c.type}</span>
                    </li>
                  ))}
                </ul>
              </details>
              <div className="flex flex-wrap gap-2">
                {linked
                  .filter((a) => !a.config.progressive)
                  .map((a) => (
                    <Button
                      key={a.id}
                      intent="gray-outline"
                      disabled={busy}
                      onClick={() => sync(a.id, a.label)}
                    >
                      Đồng bộ bản gộp · {a.label}
                    </Button>
                  ))}
                {!manifestUrl && (
                  <Button onClick={() => navigate('stremio')}>
                    Mở cài đặt Stremio
                  </Button>
                )}
              </div>
              {linked
                .filter((a) => a.config.manifestUrls.length === 1)
                .map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-700 pt-3"
                  >
                    <div>
                      <strong>
                        {a.label} ·{' '}
                        {a.config.progressive
                          ? 'Đang tải từng nguồn'
                          : 'Đang gộp nguồn'}
                      </strong>
                      <p className="text-gray-400">
                        Nhận đợt đầu ngay khi có kết quả. Các mục phụ đề mang
                        tên SubDL, SubSource, OpenSubtitles và AI.
                      </p>
                    </div>
                    <Button
                      disabled={busy}
                      onClick={async () => {
                        if (
                          !window.confirm(
                            'Đồng bộ bộ cài nhanh V10 (6 mục nguồn và tối đa 4 mục phụ đề) trên ' +
                              a.label +
                              '? Chế độ nhanh tải song song, bỏ qua nhóm điều kiện và tải trước. Gộp lại trong Linked accounts.'
                          )
                        )
                          return;
                        working(true);
                        fail('');
                        try {
                          await setProgressiveStreams(
                            { uuid, password },
                            a.id,
                            true
                          );
                          await refetch();
                          notify('Đã bật. Mở lại Stremio và chọn All.');
                        } catch {
                          fail(
                            'Không bật được tải từng nguồn. Kiểm tra Linked accounts.'
                          );
                        } finally {
                          working(false);
                        }
                      }}
                    >
                      {a.config.progressive
                        ? 'Cập nhật bộ nhanh V10'
                        : 'Bật tải từng nguồn · V10'}
                    </Button>
                  </div>
                ))}
              <details>
                <summary className="cursor-pointer text-gray-300">
                  Quản lý hồ sơ
                </summary>
                <Button
                  disabled={busy}
                  intent="gray-outline"
                  onClick={() => refresh(false)}
                >
                  Tắt catalog cá nhân
                </Button>
              </details>
            </>
          ) : (
            <>
              <p>
                {current.otherProfile
                  ? 'Catalog đang gắn với hồ sơ khác. Chuyển sang hồ sơ này sẽ ngắt quyền của hồ sơ cũ.'
                  : 'Hồ sơ này chưa có catalog cá nhân. Chỉ bật nếu đây là hồ sơ riêng của bạn.'}
              </p>
              <Button disabled={busy} onClick={() => refresh(true)}>
                Dùng hồ sơ này cho catalog cá nhân
              </Button>
            </>
          ))}
        {message && <p role="status">{message}</p>}
        <button
          type="button"
          disabled={busy}
          className="text-blue-300 underline"
          onClick={() => refresh()}
        >
          Kiểm tra lại manifest
        </button>
      </section>
      {ready && children}
      {error && children && (
        <details>
          <summary className="cursor-pointer text-sm">
            Tiếp tục cài khi chưa xác minh catalog
          </summary>
          {children}
        </details>
      )}
    </>
  );
}
