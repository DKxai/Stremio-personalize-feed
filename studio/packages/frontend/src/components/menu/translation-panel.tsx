import React from 'react';
import { Button } from '@aiostreams/ui/button';
import {
  translationSettings,
  type Credentials,
  type Translator,
} from '@/lib/api';

const field =
  'mt-1 block w-full min-w-0 rounded-xl border border-gray-700 bg-gray-950 px-3 py-2.5 text-sm text-white';
export function TranslationPanel({
  credentials,
}: {
  credentials: Credentials;
}) {
  const [state, set] = React.useState<Translator>();
  const [model, choose] = React.useState('');
  const [key, secret] = React.useState('');
  const [region, locate] = React.useState('');
  const [busy, wait] = React.useState(false);
  const [message, report] = React.useState('');
  const selected = state?.options.find((o) => o.model === model);
  const available = selected?.saved || selected?.environment || !!key.trim();
  const active = state?.enabled && model === state.model;
  function select(id: string, options = state?.options) {
    choose(id);
    secret('');
    report('');
    locate(options?.find((o) => o.model === id)?.region ?? '');
  }
  async function run(
    action: Parameters<typeof translationSettings>[1]['action']
  ) {
    if (busy) return;
    if (
      action === 'remove' &&
      !window.confirm('Xóa khóa đã lưu cho ' + model + '?')
    )
      return;
    if (
      action === 'enable' &&
      !window.confirm(
        'Bật ' +
          model +
          '? Khi bạn hoặc trình phát chọn bản AI, Studio sẽ gửi lời thoại cho dịch vụ này. Dịch vụ có thể tính phí nếu tài khoản đã bật thanh toán.'
      )
    )
      return;
    wait(true);
    report('');
    try {
      const next = await translationSettings(credentials, {
        action,
        model: ['enable', 'remove'].includes(action) ? model : undefined,
        key: action === 'enable' ? key.trim() || undefined : undefined,
        region:
          action === 'enable' && selected?.provider === 'Azure'
            ? region.trim()
            : undefined,
      });
      set(next);
      select(
        next.options.some((o) => o.model === next.model)
          ? next.model
          : next.options[0].model,
        next.options
      );
      report(
        next.test?.message ??
          (action === 'enable'
            ? 'Đã bật dịch cho các phim và tập có phụ đề nguồn.'
            : action === 'disable'
              ? 'Đã tắt dịch AI.'
              : action === 'remove'
                ? 'Đã xóa khóa đã lưu.'
                : '')
      );
    } catch {
      report(
        'Không thực hiện được. Kiểm tra hồ sơ đang dùng, model, khóa và vùng dịch vụ.'
      );
    } finally {
      secret('');
      wait(false);
    }
  }
  return (
    <details
      className="rounded-xl border border-violet-400/30 bg-violet-400/5 p-3"
      onToggle={(e) => {
        if (e.currentTarget.open && !state) void run('read');
        if (!e.currentTarget.open) secret('');
      }}
    >
      <summary className="cursor-pointer font-semibold text-violet-200">
        Phụ đề AI · Model và khóa API
      </summary>
      {state && (
        <div className="mt-3 space-y-3">
          <p
            role="status"
            className={state.enabled ? 'text-emerald-300' : 'text-gray-400'}
          >
            {state.enabled
              ? 'Đang dịch sang tiếng Việt · ' + state.model
              : 'Dịch AI đang tắt'}
          </p>
          <label className="block">
            Model dịch
            <select
              className={field}
              disabled={busy}
              value={model}
              onChange={(e) => select(e.target.value)}
            >
              {state.options.map((o) => (
                <option key={o.model} value={o.model}>
                  {o.model}
                  {o.saved
                    ? ' · Đã lưu khóa'
                    : o.environment
                      ? ' · Khóa máy chủ'
                      : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            Khóa API riêng cho {model}
            <input
              className={field}
              autoComplete="new-password"
              type="password"
              spellCheck={false}
              disabled={busy}
              value={key}
              placeholder={
                selected?.saved
                  ? 'Đã lưu · Nhập để thay khóa'
                  : selected?.environment
                    ? 'Đang dùng khóa máy chủ'
                    : 'Dán khóa API'
              }
              onChange={(e) => secret(e.target.value)}
            />
          </label>
          {selected?.provider === 'Azure' && (
            <label className="block">
              Vùng Azure nếu cần
              <input
                className={field}
                value={region}
                disabled={busy}
                placeholder="eastasia"
                onChange={(e) => locate(e.target.value)}
              />
            </label>
          )}
          <p className="text-xs leading-relaxed text-gray-300">
            {selected?.provider === 'Gemini'
              ? 'Dùng dự án Free Tier chưa bật thanh toán. Google có thể dùng lời thoại để cải thiện sản phẩm.'
              : selected?.provider === 'Azure'
                ? 'Chọn tài nguyên Translator F0 nếu dùng gói miễn phí.'
                : 'OpenAI API có thể tính phí riêng.'}{' '}
            Khóa được mã hóa trên máy chủ. Không tự chuyển model khi hết hạn
            mức.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !available} onClick={() => run('enable')}>
              Lưu và bật dịch
            </Button>
            {active && !key && (
              <Button
                intent="gray-outline"
                disabled={busy}
                onClick={() => run('test')}
              >
                Thử dịch một câu
              </Button>
            )}
            {state.enabled && (
              <Button
                intent="gray-outline"
                disabled={busy}
                onClick={() => run('disable')}
              >
                Tắt dịch
              </Button>
            )}
            {selected?.saved && (
              <Button
                intent="gray-outline"
                disabled={busy}
                onClick={() => run('remove')}
              >
                Xóa khóa
              </Button>
            )}
          </div>
          <p className="text-xs text-gray-400">
            Thử dịch gửi một câu mẫu và dùng hạn mức của model. Hãy bật tiếng
            Anh cùng tiếng Việt trong addon phụ đề để có bản nguồn.
          </p>
          {state.status && (
            <p className="text-xs text-gray-300">
              {new Date(state.status.at).toLocaleString('vi-VN')} ·{' '}
              {state.status.message}
            </p>
          )}
        </div>
      )}
      {busy && (
        <p role="status" className="mt-2">
          Đang xử lý…
        </p>
      )}
      {message && (
        <p role="status" className="mt-2 text-violet-200">
          {message}
        </p>
      )}
      <button
        type="button"
        className="mt-3 text-xs text-blue-300 underline"
        disabled={busy}
        onClick={() => run('read')}
      >
        Cập nhật trạng thái
      </button>
    </details>
  );
}
