import { useState, type FormEvent } from 'react';
import { DayChart, Range } from './charts';
import type { Settings, TrafficReport } from './types';
import { Figures, Module, number, Problem, send, useLoad, useT, useWork } from './ui';

const LIMITS: [name: string, vi: string, en: string, min: number, max: number, noteVi?: string, noteEn?: string][] = [
  ['ACADEMY_AI_DAILY_LIMIT', 'Lượt mỗi người mỗi ngày', 'Questions per person per day', 0, 1000],
  ['ACADEMY_AI_PER_MINUTE', 'Lượt mỗi phút', 'Questions per minute', 1, 1000, 'Cho mỗi người', 'For each person'],
  ['ACADEMY_AI_DAILY_PER_IP', 'Lượt mỗi IP mỗi ngày', 'Questions per IP per day', 0, 100_000, 'Một lớp học dùng chung một IP', 'A classroom shares one IP'],
  ['ACADEMY_AI_DAILY_TOTAL', 'Lượt cả hệ thống mỗi ngày', 'Questions per day in all', 0, 1_000_000, 'Trần chi phí', 'Ceiling for the cost'],
  ['ACADEMY_AI_MAX_TOKENS', 'Token đầu ra tối đa', 'Maximum output tokens', 256, 8192, 'Mỗi câu trả lời, gồm cả phần suy nghĩ', 'Per answer, reasoning included'],
  ['ACADEMY_AI_ROUNDS', 'Số lần thử trên bản sao', 'Trials on a copy', 0, 8, 'Trước mỗi câu trả lời; 0 là tắt', 'Before each answer; 0 is off'],
];
const NAMES = [...LIMITS.map((l) => l[0]), 'ACADEMY_AI_MODEL', 'ACADEMY_AI_REASONING', 'ACADEMY_AI_TEMPERATURE'];

export function Nori() {
  const { t } = useT();
  const { data: loaded, error, reload } = useLoad<Settings>('/admin/settings');
  /** After going back to .env the form starts again with what the server answered. */
  const [back, restart] = useState<Settings>();
  const [turn, count] = useState(0);
  const data = back ?? loaded;
  return (
    <Module id="nori" title="Nori AI">
      <Problem error={error} reload={reload} />
      {data && !data.aiKey && <p role="alert" className="admin-notice bad">{t('Máy chủ chưa có DEEPINFRA_API_KEY trong file .env.', 'The server has no DEEPINFRA_API_KEY in its .env file.')}</p>}
      {data?.values && <Form key={turn} values={data.values} ready={data.aiKey} restart={(next) => { restart(next); count(turn + 1); }} />}
      <Usage />
    </Module>
  );
}

function Form({ values, ready, restart }: { values: Record<string, string>; ready: boolean; restart: (next: Settings) => void }) {
  const { vi, t } = useT();
  const { run, busy, line } = useWork();
  const [saved, tell] = useState(false);
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const next = { ...Object.fromEntries(NAMES.map((n) => [n, String(form.get(n)).trim()])), ACADEMY_AI_ENABLED: String(form.get('on') === 'on') };
    void run(() => send('PUT', '/admin/settings', next), t('Đã lưu, có hiệu lực ngay.', 'Saved, in effect now.'), () => tell(true));
  };
  const reset = () => {
    if (window.confirm(t('Bỏ các giá trị đã lưu và dùng lại giá trị trong .env?', 'Drop the saved values and use those of .env?')))
      void run(async () => {
        const res = await send<Settings>('PUT', '/admin/settings', Object.fromEntries([...NAMES, 'ACADEMY_AI_ENABLED'].map((n) => [n, null])));
        if (res.ok) restart(res.data);
        return res;
      }, '');
  };
  const test = () =>
    void run(async () => {
      const res = await send<{ ok: boolean; message: string; milliseconds?: number; outputTokens?: number }>('POST', '/admin/ai/test');
      if (!res.ok || !res.data.ok) answer(undefined);
      if (res.ok && !res.data.ok) return { ok: false, status: 502, message: res.data.message };
      if (res.ok) answer(`${((res.data.milliseconds ?? 0) / 1000).toFixed(1)} s${res.data.outputTokens ? ` · ${res.data.outputTokens} token` : ''} · ${res.data.message}`);
      return res;
    }, t('Nori trả lời được.', 'Nori answers.'));
  const [reply, answer] = useState<string>();
  return (
    <form className="panel-card" onSubmit={save} data-testid="nori-settings" onChange={() => tell(false)}>
      <h2>{t('Giới hạn và mô hình', 'Limits and model')}</h2>
      {line}
      <label className="check"><input type="checkbox" name="on" defaultChecked={values.ACADEMY_AI_ENABLED === 'true'} />{t('Bật Nori bằng key của hệ thống', 'Run Nori on the key of the site')}</label>
      <div className="admin-form">
        {LIMITS.map(([name, a, b, min, max, na, nb]) => (
          <label key={name}>
            {vi ? a : b}
            <input name={name} type="number" required min={min} max={max} step={1} defaultValue={values[name]} />
            <small>{(vi ? na : nb) ?? `${number(min, vi)} – ${number(max, vi)}`}</small>
          </label>
        ))}
        <label>
          {t('Suy nghĩ trước khi trả lời', 'Reasoning before answering')}
          <select name="ACADEMY_AI_REASONING" defaultValue={values.ACADEMY_AI_REASONING}>
            <option value="none">{t('Tắt', 'Off')}</option>
            <option value="low">{t('Ít', 'Low')}</option>
            <option value="medium">{t('Vừa', 'Medium')}</option>
            <option value="high">{t('Nhiều', 'High')}</option>
          </select>
          <small>{t('Càng nhiều càng tốn token', 'More costs more tokens')}</small>
        </label>
        <label>
          {t('Độ sáng tạo', 'Temperature')}
          <input name="ACADEMY_AI_TEMPERATURE" type="number" required min={0} max={1.5} step={0.1} defaultValue={values.ACADEMY_AI_TEMPERATURE} />
          <small>{t('Thấp thì trả lời ổn định hơn', 'Lower is steadier')}</small>
        </label>
        <label>
          {t('Mô hình DeepInfra', 'DeepInfra model')}
          <input name="ACADEMY_AI_MODEL" required maxLength={120} pattern="[\w.:\/\-]+" spellCheck={false} defaultValue={values.ACADEMY_AI_MODEL} />
        </label>
      </div>
      <div className="admin-actions">
        <button type="submit" className="btn-primary" disabled={busy}>{t('Lưu', 'Save')}</button>
        <button type="button" disabled={busy || !ready} onClick={test}>{t('Thử gọi Nori', 'Test Nori')}</button>
        <button type="button" className="btn-sm" disabled={busy} onClick={reset}>{t('Về giá trị .env', 'Back to .env')}</button>
        {!saved && <small className="muted">{t('Nút thử dùng giá trị đã lưu.', 'The test uses saved values.')}</small>}
      </div>
      {reply && <p className="muted" data-testid="nori-reply">{reply}</p>}
    </form>
  );
}

function Usage() {
  const { vi, t } = useT();
  const [days, range] = useState(28);
  const { data, error, reload } = useLoad<TrafficReport>('/admin/traffic?days=' + days);
  const [shown, show] = useState(0);
  const all = data?.days ?? [];
  const measures: [string, (d: TrafficReport['days'][number]) => number][] = [
    [t('Câu hỏi', 'Questions'), (d) => d.questions],
    [t('Bằng key riêng', 'With own key'), (d) => d.ownKey],
    [t('Token đầu vào', 'Input tokens'), (d) => d.inputTokens],
    [t('Token đầu ra', 'Output tokens'), (d) => d.outputTokens],
  ];
  const failed = data?.nori?.filter((r) => r.key.includes('failed')).reduce((n, r) => n + r.count, 0) ?? 0;
  return (
    <section className="panel-card">
      <div className="admin-top"><h2>{t('Mức sử dụng', 'Usage')}</h2><Range days={days} pick={range} /></div>
      <Problem error={error} reload={reload} />
      <Figures
        items={[
          ...measures.map(([label, of], i): [string, React.ReactNode] => [label, <button key={i} type="button" aria-pressed={i === shown} aria-label={label} onClick={() => show(i)}>{number(all.reduce((n, d) => n + of(d), 0), vi)}</button>]),
          [t('Lỗi', 'Failed'), number(failed, vi)],
        ]}
      />
      <DayChart label={measures[shown]![0]} points={all.map((d) => ({ day: d.day, value: measures[shown]![1](d) }))} />
    </section>
  );
}
