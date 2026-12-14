import React, { useEffect, useState } from 'react';
import { useUserData } from '@/context/userData';
import { useStatus } from '@/context/status';
import { useMenu } from '@/context/menu';
import { useSave } from '@/context/save';
import { Switch } from '@aiostreams/ui/switch';
import { FiExternalLink, FiCheckCircle } from 'react-icons/fi';
import type { UserData } from '@aiostreams/core';
import {
  personalServices,
  selectDebrid,
  type PersonalService,
} from '../../../../../../core/src/utils/debrid-profile';

const details = {
  realdebrid: {
    title: 'Real-Debrid',
    short: 'RD',
    url: 'https://real-debrid.com/apitoken',
    keyName: 'API token',
  },
  torbox: {
    title: 'TorBox',
    short: 'TB',
    url: 'https://torbox.app/settings',
    keyName: 'API key',
  },
};
const statusText: Record<string, string> = {
  free: 'Khóa hợp lệ · Tài khoản miễn phí. Một số nguồn có thể bị giới hạn.',
  premium: 'Khóa hợp lệ · Gói trả phí',
  invalid: 'Khóa không được chấp nhận. Hãy sao chép lại khóa.',
  denied: 'Dịch vụ từ chối truy cập. Kiểm tra tài khoản và IP máy chủ.',
  forbidden: 'Mở lại Studio bằng tài khoản quản trị để kiểm tra.',
  format: 'Dán riêng khóa API, không kèm URL hay tiền tố Bearer.',
  disabled: 'Dịch vụ đã bị tắt trên máy chủ.',
  limited: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.',
  unavailable: 'Chưa liên hệ được dịch vụ. Khóa của bạn vẫn được giữ nguyên.',
};
const action =
  'rounded-xl border border-white/15 px-3 py-2 text-sm font-medium transition hover:bg-white/10 disabled:opacity-45';

export function activeDebrid(data: UserData) {
  return personalServices.filter((id) =>
    data.services?.some((s) => s.id === id && s.enabled)
  );
}

function Account({
  id,
  locked,
  unavailable,
  onToggle,
}: {
  id: PersonalService;
  locked: boolean;
  unavailable?: string;
  onToggle: (value: boolean) => void;
}) {
  const { userData, setUserData } = useUserData();
  const meta = details[id];
  const row = userData.services?.find((s) => s.id === id);
  const enabled = !!row?.enabled && !unavailable;
  const key =
    typeof row?.credentials?.apiKey === 'string' ? row.credentials.apiKey : '';
  const [result, setResult] = useState('');
  const [checking, check] = useState(false);
  const request = React.useRef<AbortController | null>(null);
  useEffect(() => {
    setResult('');
    check(false);
    return () => request.current?.abort();
  }, [key, enabled]);
  function changeKey(value: string) {
    setUserData((prev) => {
      const services = [...(prev.services ?? [])];
      const index = services.findIndex((s) => s.id === id);
      const current = services[index] ?? {
        id,
        enabled: false,
        credentials: {},
      };
      const next = {
        ...current,
        credentials: { ...current.credentials, apiKey: value.trim() },
      };
      if (index >= 0) services[index] = next;
      else services.push(next);
      return { ...prev, services };
    });
  }
  async function test() {
    const ac = new AbortController();
    request.current?.abort();
    request.current = ac;
    check(true);
    setResult('');
    try {
      const res = await fetch('/api/v1/debrid/account/check', {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal: ac.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ service: id, key }),
      });
      const code =
        res.status === 429
          ? 'limited'
          : res.status === 401
            ? 'forbidden'
            : (await res.json()).status;
      if (!ac.signal.aborted)
        setResult(Object.hasOwn(statusText, code) ? code : 'unavailable');
    } catch {
      if (!ac.signal.aborted) setResult('unavailable');
    } finally {
      if (!ac.signal.aborted) check(false);
    }
  }
  const valid = result === 'premium' || result === 'free';
  return (
    <section
      className={
        'min-w-0 space-y-3 rounded-2xl border p-4 ' +
        (enabled ? 'border-violet-400/50 bg-violet-500/5' : 'border-[--border]')
      }
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-semibold ' +
            (id === 'realdebrid'
              ? 'bg-emerald-400/10 text-emerald-300'
              : 'bg-sky-400/10 text-sky-300')
          }
        >
          {meta.short}
        </span>
        <div className="min-w-0 flex-1">
          <h4 className="text-base font-semibold">{meta.title}</h4>
          <p
            className={
              'text-xs ' + (enabled ? 'text-emerald-300' : 'text-[--muted]')
            }
          >
            {enabled
              ? key || locked
                ? 'Đang bật'
                : 'Đang bật · Cần khóa'
              : key
                ? 'Đang tắt · Đã giữ khóa'
                : 'Đang tắt'}
          </p>
        </div>
        <Switch
          id={'quick-' + id}
          aria-label={meta.title}
          value={enabled}
          onValueChange={onToggle}
          disabled={locked || !!unavailable}
        />
      </div>
      {unavailable || locked ? (
        <p className="text-xs text-[--muted]">
          {unavailable || 'Khóa do máy chủ quản lý.'}
        </p>
      ) : (
        <>
          <label className="block text-xs font-medium" htmlFor={'key-' + id}>
            {meta.title} {meta.keyName}
          </label>
          <input
            id={'key-' + id}
            className="w-full min-w-0 rounded-xl border border-[--border] bg-black/25 px-3 py-2.5 text-base outline-none focus:border-violet-400"
            type="password"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            placeholder={'Dán ' + meta.keyName}
            value={key}
            onChange={(e) => changeKey(e.currentTarget.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <a
              className="inline-flex items-center gap-1 text-sm text-violet-300"
              href={meta.url}
              rel="noopener noreferrer"
              target="_blank"
            >
              Lấy khóa <FiExternalLink />
            </a>
            <button
              type="button"
              className={action}
              disabled={!key || checking}
              onClick={test}
            >
              {checking ? 'Đang kiểm tra…' : 'Kiểm tra khóa'}
            </button>
          </div>
          {result && (
            <p
              role="status"
              className={
                'text-xs leading-relaxed ' +
                (valid ? 'text-emerald-300' : 'text-amber-300')
              }
            >
              {valid && <FiCheckCircle className="mr-1 inline" />}
              {statusText[result]}
            </p>
          )}
          {enabled && row?.capabilities?.torrents === false && (
            <p className="text-xs text-amber-300">
              Torrents đang tắt trong cài đặt nâng cao của dịch vụ.
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function PersonalDebrid() {
  const { status } = useStatus();
  const { userData, setUserData, uuid, unsaved } = useUserData();
  const { handleSave, loading } = useSave();
  const { setPage } = useMenu();
  if (!status) return null;
  const flags = personalServices.map((id) => {
    const meta = status.settings.services[id];
    return {
      id,
      unavailable: meta ? meta.disabled : 'Không có trên máy chủ này',
      locked: !!meta?.credentials.some((c) => c.forced),
    };
  });
  const active = activeDebrid(userData);
  const backup = userData.failover;
  const fastBackup =
    backup?.enabled &&
    backup.parallel === 2 &&
    backup.staggerMs === 1500 &&
    backup.preferredGraceMs === 250 &&
    backup.contentTypes?.includes('debrid') &&
    !backup.onlySameReleaseFailover &&
    (backup.maxAttempts ?? 1) > 0;
  const pending = active.filter(
    (id) =>
      !flags.find((f) => f.id === id)?.locked &&
      !userData.services?.find((s) => s.id === id)?.credentials?.apiKey
  );
  return (
    <div className="mb-6 space-y-4" data-testid="personal-debrid">
      <div>
        <h3 className="text-lg font-semibold">Nguồn Debrid</h3>
        <p className="mt-1 text-sm text-[--muted]">
          Bật riêng từng dịch vụ hoặc dùng cả hai. Tắt dịch vụ sẽ giữ lại khóa
          trong hồ sơ.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {(['realdebrid', 'torbox', 'both'] as const).map((mode) => {
          const selected = mode === 'both' ? personalServices : [mode];
          const chosen =
            active.length === selected.length &&
            selected.every((id) => active.includes(id));
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={chosen}
              disabled={flags.some(
                (f) => f.locked || (f.unavailable && selected.includes(f.id))
              )}
              className={action + (chosen ? ' bg-violet-600 text-white' : '')}
              onClick={() =>
                setUserData((prev) => selectDebrid(prev, selected))
              }
            >
              {mode === 'both' ? 'Cả hai' : 'Chỉ ' + details[mode].title}
            </button>
          );
        })}
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        {flags.map((f) => (
          <Account
            key={(uuid || '') + f.id}
            {...f}
            onToggle={(on) =>
              setUserData((prev) =>
                selectDebrid(
                  prev,
                  personalServices.filter((id) =>
                    id === f.id ? on : activeDebrid(prev).includes(id)
                  )
                )
              )
            }
          />
        ))}
      </div>
      {active.includes('realdebrid') && (
        <div className="space-y-3 rounded-2xl border border-[--border] p-4">
          <h4 className="font-semibold">Tốc độ Real-Debrid</h4>
          <Switch
            label="Tìm nguồn nhanh"
            side="right"
            value={!!userData.rdSkipOwnership}
            onValueChange={(rdSkipOwnership) =>
              setUserData((prev) => ({ ...prev, rdSkipOwnership }))
            }
          />
          <p className="text-sm leading-relaxed text-gray-400">
            Service Wrap kiểm tra nguồn có sẵn mà không đợi danh sách sở hữu RD.
            Mục Library vẫn chạy riêng.
          </p>
          <Switch
            label="Tìm trước khi mở phim lẻ"
            side="right"
            value={!!userData.rdSearchAhead}
            onValueChange={(rdSearchAhead) =>
              setUserData((prev) => ({ ...prev, rdSearchAhead }))
            }
          />
          <p className="text-sm leading-relaxed text-gray-400">
            Bản gộp tìm nguồn khi mở chi tiết phim. Có thể tốn lượt tra cứu.
            Việc chuẩn bị liên kết RD chỉ bắt đầu khi mở danh sách nguồn.
          </p>
          <Switch
            label="Chuẩn bị nguồn đầu tiên"
            side="right"
            value={!!userData.rdQuickPlay}
            onValueChange={(rdQuickPlay) =>
              setUserData((prev) => ({ ...prev, rdQuickPlay }))
            }
          />
          <p className="text-sm leading-relaxed text-gray-400">
            Khi mở danh sách, Studio có thể thêm phim vào thư viện RD và tạo
            liên kết trước khi bạn bấm phát. Chỉ áp dụng cho nguồn đầu tiên đã
            có sẵn qua Service Wrap. Không tải video trước.
          </p>
          {(status.settings.limits.maxParallelAttempts ?? 2) >= 2 && (
            <div className="space-y-2 border-t border-[--border] pt-3">
              <Switch
                label="Dự phòng sau 1,5 giây"
                side="right"
                value={!!fastBackup}
                onValueChange={(on) =>
                  setUserData((prev) => ({
                    ...prev,
                    failover: on
                      ? {
                          ...prev.failover,
                          enabled: true,
                          contentTypes: ['debrid'],
                          maxAttempts: 1,
                          parallel: 2,
                          staggerMs: 1500,
                          duplicateStaggerMs: 1500,
                          preferredGraceMs: 250,
                          maxWaitMs: 12000,
                          allowCrossType: false,
                          includeExternalFailover: false,
                          onlySameReleaseFailover: false,
                        }
                      : { ...prev.failover, parallel: 1 },
                  }))
                }
              />
              <p className="text-sm leading-relaxed text-gray-400">
                Áp dụng cho các dịch vụ debrid trong hồ sơ. Nếu link chậm,
                Studio thử thêm một nguồn, ưu tiên nguồn đã chọn thêm 0,25 giây
                khi nguồn dự phòng sẵn sàng. Có thể phát bản khác và tạo thêm
                yêu cầu trên tài khoản. Tắt để thử lần lượt.
              </p>
            </div>
          )}
          {userData.rdQuickPlay &&
            (userData.proxy?.enabled ||
              userData.autoRemoveDownloads ||
              (userData.cacheAndPlay?.enabled &&
                userData.cacheAndPlay.streamTypes?.includes('torrent'))) && (
              <p className="text-sm text-amber-300">
                Tạm bỏ qua chuẩn bị trước khi dùng proxy, tự xóa hoặc Cache
                &amp; Play cho torrent.
              </p>
            )}
        </div>
      )}
      <div className="space-y-2 text-sm leading-relaxed text-gray-400">
        <p role="status" className="text-gray-200">
          {pending.length
            ? 'Cần nhập khóa ' +
              pending.map((id) => details[id].title).join(', ')
            : active.length
              ? 'Đã chọn ' +
                active.map((id) => details[id].title).join(' + ') +
                (unsaved ? '. Lưu để áp dụng.' : '.')
              : 'Cả hai đang tắt. Các nguồn độc lập vẫn hoạt động.'}
        </p>
        <p>
          Service Wrap, Library và Anime Tosho của mẫu 4K sẽ theo lựa chọn này.
          Với addon tự cài bằng URL có khóa riêng, hãy cập nhật trong Addons.
        </p>
        <p>
          Kiểm tra khóa chỉ gọi API tài khoản của dịch vụ đã chọn. Khi tìm và
          phát nguồn Real-Debrid, Studio có thể chuyển khóa cho StremThru hoặc
          addon bạn cấu hình. Chỉ dùng máy chủ và addon bạn tin cậy.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={action + ' bg-violet-600 text-white'}
            disabled={loading || pending.length > 0 || (!!uuid && !unsaved)}
            onClick={() => (uuid ? handleSave() : setPage('configuration'))}
          >
            {loading
              ? 'Đang lưu…'
              : !uuid
                ? 'Tạo cấu hình'
                : unsaved
                  ? 'Lưu thay đổi'
                  : 'Đã lưu'}
          </button>
          <button
            type="button"
            className={action}
            onClick={() => setPage('stremio')}
          >
            Mở mục Stremio
          </button>
        </div>
      </div>
    </div>
  );
}
