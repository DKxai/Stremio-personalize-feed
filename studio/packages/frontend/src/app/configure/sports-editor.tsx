import { useUserData } from '@/context/userData';
import React, { useEffect, useState } from 'react';
import {
  BiChevronDown,
  BiChevronUp,
  BiTrash,
  BiPlus,
  BiPencil,
} from 'react-icons/bi';

export const sportNames = [
  'F1',
  'Bóng đá',
  'Bóng rổ',
  'Quần vợt',
  'Đua xe',
  'Võ thuật',
  'Bóng chày',
  'Khúc côn cầu',
  'Bóng bầu dục Mỹ',
  'Khác',
];
function SportFilter({
  value = [],
  onChange,
}: {
  value?: string[];
  onChange: (groups: string[]) => void;
}) {
  return (
    <fieldset className="space-y-2 py-2">
      <legend>Môn đưa vào catalog</legend>
      <div className="flex flex-wrap gap-2">
        {['', ...sportNames].map((name) => {
          const active = name ? value.includes(name) : !value.length;
          return (
            <button
              type="button"
              key={name}
              aria-pressed={active}
              className={
                'rounded-full px-3 py-2 text-sm ' +
                (active ? 'bg-blue-700 text-white' : 'bg-gray-800')
              }
              onClick={() =>
                onChange(
                  !name
                    ? []
                    : active
                      ? value.filter((v) => v !== name)
                      : [...value, name]
                )
              }
            >
              {name || 'Tất cả'}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
const groups = {
  f1: 'F1',
  football: 'Bóng đá',
  live: 'Môn khác',
  addon: 'Add-on sự kiện',
};
type Row = {
  id: string;
  group: keyof typeof groups;
  name: string;
  enabled: boolean;
  links: { slot?: number; value: string; label?: string }[];
  type?: string;
  live?: string;
  replay?: string;
  origins?: string[];
  includeGroups?: string[];
};
type Settings = {
  publicReplays?: boolean;
  publicLive?: boolean;
  revision: number;
  rows: Row[];
  primaryEnabled: boolean;
  primaryGroups?: string[];
  origins: string[];
};
const field =
  'block w-full min-w-0 rounded-xl border border-[--border] bg-gray-950 p-3 mt-1';
const button =
  'rounded-full bg-gray-800 px-3 py-2 text-sm disabled:opacity-40 inline-flex items-center gap-1';
function move<T>(items: T[], index: number, by: number) {
  const next = [...items];
  next.splice(index + by, 0, ...next.splice(index, 1));
  return next;
}
async function request(settings?: Settings): Promise<Settings> {
  const res = await fetch('/personal/sports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Personal-Hub': '1' },
    body: JSON.stringify({ action: settings ? 'save' : 'read', settings }),
  });
  if (!res.ok)
    throw Error(
      res.status === 409
        ? 'Có thay đổi từ tab khác. Tải lại cấu hình trước khi sửa.'
        : res.status === 403
          ? 'Hãy đăng nhập lại bằng tài khoản quản trị.'
          : res.status === 413
            ? 'Danh sách quá lớn. Hãy rút gọn các URL.'
            : 'Kiểm tra tên, URL HTTPS công khai, ID catalog và CDN. Không dùng nguồn trùng lặp.'
    );
  return res.json();
}
const trim = (v?: string[]) => v?.map((x) => x.trim()).filter(Boolean) ?? [];
export function SportsEditor({ onSaved }: { onSaved: () => void }) {
  const { userData } = useUserData();
  const imported = (userData.presets ?? []).filter(
    (p) =>
      p.enabled &&
      p.type === 'custom' &&
      typeof p.options.manifestUrl === 'string'
  );
  const [data, set] = useState<Settings>();
  const [search, filter] = useState('');
  const [collapsed, collapse] = useState(false);
  const [editing, edit] = useState('');
  const [busy, working] = useState(false);
  const [dirty, mark] = useState(false);
  const [error, fail] = useState('');
  const [message, say] = useState('');
  async function refresh(settings?: Settings) {
    working(true);
    fail('');
    say('');
    try {
      const next = await request(settings);
      set(next);
      mark(false);
      edit('');
      if (settings) {
        say('Đã cập nhật. Mở lại kênh trong Stremio để lấy luồng mới.');
        onSaved();
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      working(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  if (!data)
    return error ? (
      <button className={button} onClick={() => refresh()}>
        {error} Thử lại
      </button>
    ) : (
      <p>Đang đọc cấu hình…</p>
    );
  const { rows } = data;
  function patch(value: Partial<Settings>) {
    set({ ...data!, ...value });
    mark(true);
    fail('');
    say('');
  }
  function add(group: Row['group'], name = '', url = '', mode = 'both') {
    const id = crypto.randomUUID();
    patch({
      rows: [
        {
          id,
          group,
          enabled: true,
          name,
          links: [{ value: url }],
          ...(group === 'addon'
            ? {
                type: 'tv',
                live: mode === 'replay' ? 'off' : 'auto',
                replay: mode === 'live' ? '' : 'auto',
              }
            : {}),
        },
        ...rows,
      ],
    });
    edit(id);
    filter('');
    collapse(false);
  }
  const addons = rows.filter((r) => r.group === 'addon').length;
  function save() {
    const clean = rows.map((r) => ({
      ...r,
      name: r.name.trim(),
      origins: trim(r.origins),
      links: r.links.map((l) => ({ ...l, value: l.value.trim() })),
    }));
    for (const r of clean) {
      if (
        !r.name ||
        r.links.some((l) => !l.value && l.slot === undefined) ||
        (r.group === 'addon' && (!r.type || !r.live))
      ) {
        collapse(false);
        edit(r.id);
        fail('Nhập đủ tên, đường dẫn và thông tin nguồn.');
        return;
      }
    }
    void refresh({ ...data!, origins: trim(data!.origins), rows: clean });
  }
  return (
    <fieldset
      disabled={busy}
      className="min-w-0 space-y-3 rounded-2xl border border-[--border] p-4"
    >
      <button
        className="flex w-full items-center justify-between gap-2 text-left"
        onClick={() => collapse(!collapsed)}
        aria-expanded={!collapsed}
      >
        <span className="text-lg font-semibold">Nguồn thể thao</span>
        <span className="inline-flex items-center gap-1 text-sm text-gray-400">
          {rows.filter((r) => r.enabled).length}/{rows.length} bật{' '}
          {collapsed ? <BiChevronDown /> : <BiChevronUp />}
        </span>
      </button>
      {!collapsed && (
        <>
          <p className="text-sm text-gray-400">
            Live Sport gộp sự kiện và kênh riêng. Replay gộp các bản xem lại.
            Chọn mẫu rồi lưu nguồn bạn có quyền sử dụng. Chỉ nhập manifest,
            không dán khóa TorBox vào đây.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className={button}
              disabled={rows.length - addons >= 100}
              onClick={() => add('f1')}
            >
              <BiPlus />
              Thêm kênh
            </button>
            <button
              className={button}
              disabled={addons >= 8}
              onClick={() => add('addon')}
            >
              <BiPlus />
              Thêm add-on
            </button>
          </div>
          <details className="rounded-xl border border-gray-700 p-3">
            <summary className="cursor-pointer font-medium">
              Thêm từ mẫu hoặc add-on Studio
            </summary>
            <p className="my-2 text-sm text-gray-400">
              StremVerse và F1 Live có sẵn đường dẫn công khai. Các mẫu khác cần
              manifest của bạn. Khi thêm từ Studio, trang này lưu một bản cấu
              hình riêng.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                className={button}
                disabled={addons >= 8}
                onClick={() =>
                  add(
                    'addon',
                    'StremVerse',
                    'https://stremverse1.alwaysdata.net/manifest.json'
                  )
                }
              >
                + StremVerse · Live và Replay
              </button>
              <button
                className={button}
                disabled={addons >= 8}
                onClick={() => add('addon', 'Sports Replay', '', 'replay')}
              >
                + Sports Replay · TorBox
              </button>
              <button
                className={button}
                disabled={addons >= 8}
                onClick={() => add('addon', 'Formulio', '', 'replay')}
              >
                + Formulio · F1 / MotoGP
              </button>
              <button
                className={button}
                disabled={addons >= 8}
                onClick={() => add('addon', 'Motorsport Hub')}
              >
                + Motorsport Hub
              </button>
              <button
                className={button}
                disabled={addons >= 8}
                type="button"
                onClick={() =>
                  add(
                    'addon',
                    'F1 Live',
                    'https://f290f50675d2-f1live.baby-beamup.club/manifest.json',
                    'live'
                  )
                }
              >
                + F1 Live
              </button>
              {imported.map((p) => (
                <button
                  key={p.instanceId}
                  className={button}
                  disabled={addons >= 8}
                  onClick={() =>
                    add(
                      'addon',
                      String(p.options.name || 'Studio'),
                      String(p.options.manifestUrl)
                    )
                  }
                >
                  + Studio · {String(p.options.name || 'Custom')}
                </button>
              ))}
            </div>
          </details>
          {rows.length > 4 && (
            <input
              className={field}
              type="search"
              aria-label="Tìm nguồn"
              placeholder="Tìm theo tên, môn hoặc add-on"
              value={search}
              onChange={(e) => filter(e.target.value)}
            />
          )}
          {rows.map((r, i) => {
            if (
              rows.length > 4 &&
              editing !== r.id &&
              !(r.name + ' ' + groups[r.group])
                .toLowerCase()
                .includes(search.trim().toLowerCase())
            )
              return null;
            const update = (part: Partial<Row>) =>
              patch({
                rows: rows.map((row) =>
                  row.id === r.id ? { ...row, ...part } : row
                ),
              });
            const addon = r.group === 'addon';
            return (
              <div
                key={r.id}
                className="rounded-xl border border-[--border] p-3"
              >
                <div className="flex items-center gap-2">
                  <button
                    className="min-w-0 flex-1 text-left"
                    onClick={() => edit(editing === r.id ? '' : r.id)}
                    aria-expanded={editing === r.id}
                  >
                    <span className="block truncate font-medium">
                      {r.name || 'Nguồn mới'}
                    </span>
                    <span className="text-sm text-gray-400">
                      {groups[r.group]} ·{' '}
                      {addon ? r.type : r.links.length + ' luồng'}
                    </span>
                  </button>
                  <button
                    role="switch"
                    aria-checked={r.enabled}
                    aria-label={'Bật ' + r.name}
                    className={
                      'rounded-full px-3 py-2 text-sm ' +
                      (r.enabled ? 'bg-indigo-600' : 'bg-gray-800')
                    }
                    onClick={() => update({ enabled: !r.enabled })}
                  >
                    {r.enabled ? 'Bật' : 'Tắt'}
                  </button>
                  <button
                    aria-label={'Sửa ' + r.name}
                    className={button}
                    onClick={() => edit(editing === r.id ? '' : r.id)}
                  >
                    <BiPencil size={17} />
                  </button>
                </div>
                {editing === r.id && (
                  <div className="mt-4 space-y-3 text-sm">
                    <label className="block">
                      Tên nguồn
                      <input
                        className={field}
                        maxLength={addon ? 40 : 120}
                        value={r.name}
                        onChange={(e) => update({ name: e.target.value })}
                      />
                    </label>
                    {!addon && (
                      <label className="block">
                        Nhóm kênh
                        <select
                          className={field}
                          value={r.group}
                          onChange={(e) =>
                            update({ group: e.target.value as Row['group'] })
                          }
                        >
                          {(['f1', 'football', 'live'] as const).map((g) => (
                            <option key={g} value={g}>
                              {groups[g]}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {r.links.map((link, k) => (
                      <div key={k}>
                        <label className="block">
                          {addon
                            ? 'Manifest Stremio'
                            : k
                              ? 'Dự phòng ' + k
                              : 'Luồng chính'}
                          <input
                            type="password"
                            autoComplete="new-password"
                            className={field}
                            value={link.value}
                            placeholder={
                              link.slot !== undefined
                                ? 'Đã lưu · để trống để giữ'
                                : addon
                                  ? 'https://…/manifest.json'
                                  : 'https://…/live.m3u8'
                            }
                            onChange={(e) =>
                              update({
                                links: r.links.map((l, j) =>
                                  j === k ? { ...l, value: e.target.value } : l
                                ),
                              })
                            }
                          />
                        </label>
                        {!addon && (
                          <input
                            className={field}
                            aria-label={'Nhãn luồng ' + (k + 1)}
                            placeholder="Tên hiển thị · VD Tiếng Việt HD"
                            maxLength={40}
                            value={link.label ?? ''}
                            onChange={(e) =>
                              update({
                                links: r.links.map((l, j) =>
                                  j === k ? { ...l, label: e.target.value } : l
                                ),
                              })
                            }
                          />
                        )}
                        {r.links.length > 1 && (
                          <div className="mt-1 flex gap-3">
                            {k > 0 && (
                              <button
                                className="p-1 text-indigo-300"
                                onClick={() =>
                                  update({ links: move(r.links, k, -k) })
                                }
                              >
                                Đặt làm chính
                              </button>
                            )}
                            <button
                              className="p-1 text-red-300"
                              onClick={() =>
                                update({
                                  links: r.links.filter((_, j) => j !== k),
                                })
                              }
                            >
                              Bỏ luồng
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                    {addon ? (
                      <>
                        <p className="text-gray-400">
                          auto tự đọc catalog từ manifest. Nếu không nhận ra,
                          nhập type và ID chính xác. Dùng off để bỏ qua một mục.
                        </p>
                        {(['type', 'live', 'replay'] as const).map((k) => (
                          <label key={k} className="block">
                            {
                              {
                                type: 'Loại (type)',
                                live: 'ID catalog Live',
                                replay: 'ID Replay (nếu có)',
                              }[k]
                            }
                            <input
                              className={field}
                              value={r[k] ?? ''}
                              onChange={(e) =>
                                update({ [k]: e.target.value.trim() })
                              }
                            />
                          </label>
                        ))}
                        <SportFilter
                          value={r.includeGroups}
                          onChange={(includeGroups) =>
                            update({ includeGroups })
                          }
                        />
                        <label className="block">
                          Nội dung
                          <select
                            className={field}
                            value={
                              r.live === 'off'
                                ? 'replay'
                                : !r.replay || r.replay === 'off'
                                  ? 'live'
                                  : 'both'
                            }
                            onChange={(e) =>
                              update({
                                live:
                                  e.target.value === 'replay'
                                    ? 'off'
                                    : r.live === 'off'
                                      ? 'auto'
                                      : r.live,
                                replay:
                                  e.target.value === 'live'
                                    ? ''
                                    : !r.replay || r.replay === 'off'
                                      ? 'auto'
                                      : r.replay,
                              })
                            }
                          >
                            <option value="both">Live và Replay</option>
                            <option value="live">Chỉ Live</option>
                            <option value="replay">Chỉ Replay</option>
                          </select>
                        </label>
                      </>
                    ) : (
                      <button
                        className={button}
                        disabled={r.links.length >= 6}
                        onClick={() =>
                          update({ links: [...r.links, { value: '' }] })
                        }
                      >
                        + Thêm dự phòng
                      </button>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        className={button}
                        disabled={!i}
                        onClick={() => patch({ rows: move(rows, i, -1) })}
                      >
                        <BiChevronUp />
                        Lên
                      </button>
                      <button
                        className={button}
                        disabled={i === rows.length - 1}
                        onClick={() => patch({ rows: move(rows, i, 1) })}
                      >
                        <BiChevronDown />
                        Xuống
                      </button>
                      <button
                        className={button + ' text-red-300'}
                        onClick={() => {
                          patch({
                            rows: rows.filter((row) => row.id !== r.id),
                          });
                          edit('');
                        }}
                      >
                        <BiTrash />
                        Xóa
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <details className="text-sm">
            <summary className="cursor-pointer py-2">
              Nguồn tích hợp · Live và Replay
            </summary>
            <label className="mb-3 flex gap-2">
              <input
                type="checkbox"
                checked={!!data.publicLive}
                onChange={(e) => patch({ publicLive: e.target.checked })}
              />
              StremVerse Live · lấy lịch sự kiện công khai
            </label>
            <label className="mb-3 flex gap-2">
              <input
                type="checkbox"
                checked={data.publicReplays !== false}
                onChange={(e) => patch({ publicReplays: e.target.checked })}
              />
              StremVerse Replay · F1 và các môn khác. Chỉ gửi yêu cầu lấy danh
              sách và nguồn phát công khai.
            </label>
            <label className="mb-3 flex gap-2">
              <input
                type="checkbox"
                checked={data.primaryEnabled}
                onChange={(e) => patch({ primaryEnabled: e.target.checked })}
              />
              Dùng Sports Streams khi đã kết nối
            </label>
            <SportFilter
              value={data.primaryGroups}
              onChange={(primaryGroups) => patch({ primaryGroups })}
            />
          </details>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm text-green-300">
          {message}
        </p>
      )}
      {dirty && (
        <div className="sticky bottom-3 z-10 flex flex-wrap gap-2 rounded-xl bg-gray-950 p-2">
          <button
            className="rounded-full bg-indigo-600 px-4 py-2 font-medium"
            onClick={save}
          >
            {busy ? 'Đang lưu…' : 'Cập nhật nguồn'}
          </button>
          <button className={button} onClick={() => refresh()}>
            Hủy sửa
          </button>
        </div>
      )}
    </fieldset>
  );
}
