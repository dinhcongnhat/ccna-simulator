import { useId, useState } from 'react';
import { LLM_PROVIDERS, getProviderDefinition, type LlmProviderId, type LlmProviderProfile } from '@ccna-sim/ai-gateway';
import { useUiPrefs } from '../../i18n/locale';
import { useNori } from './store';

/** One's own provider: three fields and a button that tries them. The rest is under Advanced. */
export function NoriSettings() {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const t = (a: string, b: string) => (vi ? a : b);
  const { own, ownId, useOwn, sessionOnly, status, notice, pending, error, connect, models, chooseOwn, forget } = useNori();
  const [provider, setProvider] = useState<LlmProviderId>(ownId ?? 'deepinfra');
  const saved = own.find((p) => p.id === provider);
  const def = getProviderDefinition(provider);
  const [key, setKey] = useState(saved?.apiKey ?? '');
  const [model, setModel] = useState(saved?.model ?? def.defaultModel);
  const [url, setUrl] = useState(saved?.baseUrl ?? '');
  const [forgetful, setForgetful] = useState(sessionOnly);
  const [offered, setOffered] = useState(def.models.map((m) => m.id));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(error ? `${error.code}|${error.message}` : '');
  const id = useId();

  const pick = (next: LlmProviderId) => {
    const d = getProviderDefinition(next);
    const old = own.find((p) => p.id === next);
    setProvider(next);
    setKey(old?.apiKey ?? '');
    setModel(old?.model ?? d.defaultModel);
    setUrl(old?.baseUrl ?? '');
    setOffered(d.models.map((m) => m.id));
    setFailed('');
  };
  const profile = (): LlmProviderProfile => ({
    id: provider,
    label: def.shortName,
    providerId: provider,
    model: model.trim() || def.defaultModel,
    baseUrl: url.trim() || undefined,
    apiKey: key.trim(),
    transport: 'auto',
    temperature: 0.2,
    maxTokens: 3000,
  });
  const reason = (raw: string) => {
    const [code, message] = [raw.slice(0, raw.indexOf('|')), raw.slice(raw.indexOf('|') + 1)];
    const known: Record<string, string> = {
      AUTH_INVALID: t('API key không đúng hoặc đã hết hạn.', 'The API key is wrong or has expired.'),
      MISSING_API_KEY: t('Hãy nhập API key.', 'Enter an API key.'),
      MODEL_NOT_FOUND: t('Không có model này. Chọn model khác.', 'There is no such model. Pick another.'),
      RATE_LIMITED: t('Nhà cung cấp báo hết hạn mức hoặc quá nhanh.', 'The provider reports a quota or rate limit.'),
      INVALID_BASE_URL: t('Địa chỉ API không dùng được.', 'This API address cannot be used.'),
      NETWORK_ERROR: t('Không kết nối được.', 'No connection.'),
    };
    return known[code] ?? `${t('Chưa kết nối được', 'It did not work')}: ${message || code}`;
  };
  const said =
    notice === 'used-up'
      ? t(`Bạn đã dùng hết ${status?.limit ?? 10} lượt thử hôm nay. Nhập API key của bạn để tiếp tục.`, `You have used your ${status?.limit ?? 10} free turns today. Enter your API key to go on.`)
      : notice === 'site-used-up'
        ? t('Nori đã hết lượt chung hôm nay. Nhập API key của bạn để tiếp tục.', 'Nori has no shared turns left today. Enter your API key to go on.')
        : notice === 'unavailable'
          ? t('Lượt miễn phí đang tạm ngưng. Nhập API key của bạn để tiếp tục.', 'Free turns are paused. Enter your API key to go on.')
          : notice === 'sign-in'
            ? t(`Đăng nhập để có ${status?.limit ?? 10} lượt miễn phí mỗi ngày, hoặc dùng API key của bạn.`, `Sign in for ${status?.limit ?? 10} free turns a day, or use your own API key.`)
            : '';

  return (
    <form
      className="nori-setup"
      data-testid="nori-settings"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        setFailed('');
        void connect(profile(), forgetful).then((bad) => {
          setBusy(false);
          if (bad) setFailed(bad);
        });
      }}
    >
      {said && (
        <p className="nori-notice" role="alert" data-testid="nori-notice">
          {said}
          {notice === 'sign-in' && (
            <a className="btn-primary" href={`#/login?next=${encodeURIComponent(location.hash || '#/')}`}>
              {t('Đăng nhập', 'Sign in')}
            </a>
          )}
        </p>
      )}
      {!said && status?.signedIn && ownId && (
        <div className="nori-switch" role="group" aria-label={t('Nguồn trả lời', 'Answers from')}>
          <button type="button" aria-pressed={!useOwn} onClick={() => chooseOwn(false)}>
            {t('Lượt miễn phí', 'Free turns')} ({status.remaining}/{status.limit})
          </button>
          <button type="button" aria-pressed={useOwn} onClick={() => chooseOwn(true)}>
            {t('API key của bạn', 'Your API key')}
          </button>
        </div>
      )}

      <label>
        {t('Nhà cung cấp', 'Provider')}
        <select data-testid="nori-provider" value={provider} onChange={(e) => pick(e.target.value as LlmProviderId)}>
          {LLM_PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id === 'ollama' ? t('Ollama, LM Studio (máy của bạn)', 'Ollama, LM Studio (your computer)') : p.id === 'custom' ? t('Khác (tương thích OpenAI)', 'Other (OpenAI-compatible)') : p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>
          API key
          {def.apiKeyRequired ? (
            <a href={def.docsUrl} target="_blank" rel="noreferrer">
              {t('Lấy key', 'Get a key')} ↗
            </a>
          ) : (
            <small>{t('không bắt buộc', 'optional')}</small>
          )}
        </span>
        <input data-testid="nori-key" type="password" autoComplete="off" spellCheck={false} value={key} placeholder={def.apiKeyRequired ? def.apiKeyPlaceholder : ''} onChange={(e) => setKey(e.target.value)} />
      </label>
      <label>
        Model
        <input data-testid="nori-model" list={`${id}-models`} spellCheck={false} value={model} placeholder={def.defaultModel} onChange={(e) => setModel(e.target.value)} />
        <datalist id={`${id}-models`}>
          {offered.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>

      {failed && (
        <p className="nori-error" role="alert" data-testid="nori-setup-error">
          {reason(failed)}
        </p>
      )}
      <button type="submit" className="btn-primary" data-testid="nori-connect" disabled={busy || (def.apiKeyRequired && !key.trim())}>
        {busy ? t('Đang kiểm tra…', 'Checking…') : pending ? t('Kiểm tra và gửi câu hỏi', 'Check and send my question') : t('Kiểm tra và dùng', 'Check and use')}
      </button>
      <p className="nori-fine">{t('Key chỉ lưu trong trình duyệt này. Máy chủ chuyển tiếp, không lưu.', 'The key stays in this browser. The server passes it on and keeps nothing.')}</p>

      <details open={provider === 'custom'}>
        <summary>{t('Nâng cao', 'Advanced')}</summary>
        <label>
          {t('Địa chỉ API', 'API address')}
          <input type="url" value={url} placeholder={def.defaultBaseUrl} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label className="nori-check">
          <input type="checkbox" checked={forgetful} onChange={(e) => setForgetful(e.target.checked)} />
          {t('Quên key khi đóng tab', 'Forget the key when the tab closes')}
        </label>
        <div className="nori-more">
          {def.supportsModelListing && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setFailed('');
                void models(profile()).then((r) => {
                  setBusy(false);
                  if (r.ok) setOffered(r.models.map((m) => m.id));
                  else setFailed(`${r.code}|${r.message}`);
                });
              }}
            >
              {t('Tải danh sách model', 'Load the models')}
            </button>
          )}
          {saved && (
            <button type="button" onClick={() => (forget(provider), setKey(''))}>
              {t('Xóa key đã lưu', 'Delete the saved key')}
            </button>
          )}
        </div>
      </details>
    </form>
  );
}
