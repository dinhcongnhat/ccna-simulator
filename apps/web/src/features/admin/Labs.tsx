import { useMemo, useState, type FormEvent } from 'react';
import { DOMAINS, LABS, LabRun, type DomainId, type LabDefinition, type Objective } from '@ccna-sim/engine';
import { labText } from '../../seo/labs';
import { leftovers, saveSiteLab, siteLabId, uploadLeftovers, useCustomContent, type SiteLab } from '../../state/customContent';
import { labFileName, readLabFile } from '../../state/myLabs';
import { useNetwork } from '../../state/network';
import { loadSite, useSite } from '../../state/site';
import { AuthoringView } from '../academy/AuthoringView';
import { pathLabs } from '../academy/pathLabs';
import { downloadJson } from '../../services/download';
import { LAB_TEMPLATES } from './labTemplates';
import { Module, Problem, send, State, useLoad, useT, useWork, when } from './ui';

type Source = 'site' | 'builtin' | 'path';
type Item = { lab: LabDefinition; title: string; source: Source; shown: boolean; site?: SiteLab };
const FIRST = 40;
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
const go = (hash: string) => (location.hash = hash);

export function Labs() {
  const { vi, t } = useT();
  const { data, error, reload } = useLoad<SiteLab[]>('/admin/labs');
  const hidden = useSite((s) => s.hidden.lab);
  const { run, busy, line, say } = useWork();
  const [tab, setTab] = useState<'list' | 'gate'>('list');
  const [form, setForm] = useState<SiteLab | 'new'>();
  const [query, search] = useState('');
  const [source, filter] = useState<Source | 'hidden' | ''>('');
  const [limit, more] = useState(FIRST);
  const [old, setOld] = useState(leftovers);

  const items = useMemo(() => {
    const gone = new Set(hidden);
    const own = (Array.isArray(data) ? data : []).map((site): Item => ({ lab: site.definition, title: site.definition.title, source: 'site', shown: site.published, site }));
    const given = (labs: LabDefinition[], from: Source) => labs.map((lab): Item => ({ lab, title: labText(lab, vi ? 'vi' : 'en').title, source: from, shown: !gone.has(lab.id) }));
    return [...own, ...given(LABS, 'builtin'), ...given(pathLabs[vi ? 'vi' : 'en'], 'path')];
  }, [data, hidden, vi]);
  const found = items.filter((i) => (!source || (source === 'hidden' ? !i.shown : i.source === source)) && fold(`${i.lab.id} ${i.title} ${i.lab.domain}`).includes(fold(query.trim())));

  const keep = (definition: LabDefinition, published: boolean, revision: number, done: string) => run(() => saveSiteLab(definition, published, revision), done, reload);
  const toggle = (i: Item) =>
    i.site
      ? keep(i.lab, !i.shown, i.site.revision, t('Đã lưu.', 'Saved.'))
      : run(() => send('PUT', '/admin/content/lab/' + i.lab.id, { hidden: i.shown }), t('Đã lưu.', 'Saved.'), () => void loadSite(true));
  /** A lab that ships with the app is code. Its copy is a lab like any other and can be changed. */
  const copy = async (i: Item) => {
    const text = labText(i.lab, vi ? 'vi' : 'en');
    const title = `${text.title} (${t('bản sao', 'copy')})`.slice(0, 160);
    await keep({ ...structuredClone(i.lab), ...text, title, id: siteLabId(text.title) }, false, 0, t(`Đã tạo “${title}”, đang ẩn.`, `Created “${title}”, hidden.`));
  };
  const open = (i: Item) => {
    if (i.site) useCustomContent.setState((s) => ({ drafts: [i.lab, ...s.drafts.filter((d) => d.id !== i.lab.id)] }));
    go('#/labs/' + i.lab.id);
  };
  const diagram = (site: SiteLab) => {
    if (useNetwork.getState().ready && !window.confirm(t('Sơ đồ đang mở trong mô phỏng sẽ được thay bằng lab này. Tiếp tục?', 'The diagram open in the Sandbox will be replaced by this lab. Continue?'))) return;
    try {
      const built = new LabRun(site.definition);
      useNetwork.getState().load(built.topology, built.positions, built.annotations);
      useNetwork.setState({ ready: true });
    } catch (e) {
      return say({ text: (e as Error).message, bad: true });
    }
    useCustomContent.setState({ editing: site });
    go('#/');
  };
  const read = async (file: File) => {
    const got = readLabFile(await file.text(), vi);
    if ('error' in got) return say({ text: got.error, bad: true });
    const title = (got.lab.title || file.name.replace(/\.json$/i, '')).slice(0, 160);
    await keep({ ...got.lab, title, id: siteLabId(title), domain: got.lab.domain ?? '1.0', blueprint: got.lab.blueprint ?? [], difficulty: got.lab.difficulty ?? 1, kind: got.lab.kind ?? 'guided', summary: got.lab.summary ?? title, briefing: got.lab.briefing ?? '', objectives: got.lab.objectives ?? [], solution: got.lab.solution ?? {} }, false, 0, t('Đã nhập, đang ẩn.', 'Imported, hidden.'));
  };

  return (
    <Module
      id="labs"
      title={t('Bài lab', 'Labs')}
      actions={
        <>
          <div className="segmented-control" role="group">
            <button type="button" className={tab === 'list' ? 'active' : ''} aria-pressed={tab === 'list'} onClick={() => setTab('list')}>{t('Danh sách', 'List')}</button>
            <button type="button" className={tab === 'gate' ? 'active' : ''} aria-pressed={tab === 'gate'} data-testid="admin-lab-authoring-tab" onClick={() => setTab('gate')}>{t('Kiểm chứng lab phòng máy', 'Check a rack lab')}</button>
          </div>
          <label className="btn-sm" style={{ cursor: 'pointer' }}>
            {t('Nhập tệp', 'Import')}
            <input type="file" className="sr-only" accept="application/json,.json" onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void read(file);
            }} />
          </label>
          <button type="button" className="btn-primary btn-sm" data-testid="admin-add-lab-btn" onClick={() => { setTab('list'); setForm('new'); }}>{t('Tạo lab', 'New lab')}</button>
        </>
      }
    >
      {line}
      <Problem error={error} reload={reload} />
      {(old.labs.length > 0 || old.hidden.length > 0) && (
        <p className="admin-notice" data-testid="lab-leftovers">
          <span>{t(`Trình duyệt này còn ${old.labs.length} lab và ${old.hidden.length} bài đang ẩn chưa lên máy chủ.`, `This browser still holds ${old.labs.length} labs and ${old.hidden.length} hidden ids that are not on the server.`)}</span>
          <button type="button" className="btn-sm btn-primary" disabled={busy} onClick={() => void run(async () => {
            const { failed } = await uploadLeftovers();
            setOld(leftovers());
            return failed.length ? { ok: false, status: 400, message: failed.join(' · ') } : { ok: true, data: undefined };
          }, t('Đã đưa lên máy chủ.', 'Moved to the server.'), reload)}>{t('Đưa lên máy chủ', 'Move to the server')}</button>
        </p>
      )}
      {tab === 'gate' ? <AuthoringView onNavigate={go} /> : (
        <>
          {form && (
            <LabForm key={form === 'new' ? 'new' : form.id} site={form === 'new' ? undefined : form} busy={busy} close={() => setForm(undefined)} diagram={diagram}
              save={async (definition, published, revision) => { if (await keep(definition, published, revision, t('Đã lưu lab.', 'Lab saved.'))) setForm(undefined); }} />
          )}
          <section className="panel-card">
            <div className="admin-filters">
              <input type="search" value={query} aria-label={t('Tìm lab', 'Search labs')} placeholder={t('Tìm theo tên, mã hoặc chủ đề', 'Search name, id or domain')} onChange={(e) => { search(e.target.value); more(FIRST); }} />
              <select value={source} aria-label={t('Lọc', 'Filter')} onChange={(e) => { filter(e.target.value as Source); more(FIRST); }}>
                <option value="">{t('Tất cả', 'All')}</option>
                <option value="site">{t('Admin tạo', 'By administrators')}</option>
                <option value="builtin">{t('Có sẵn', 'Built in')}</option>
                <option value="path">{t('Theo lộ trình', 'Learning path')}</option>
                <option value="hidden">{t('Đang ẩn', 'Hidden')}</option>
              </select>
              <span className="muted" role="status">{found.length}</span>
            </div>
            <div className="admin-scroll">
              <table className="academy-table">
                <thead><tr><th>Lab</th><th>{t('Chủ đề', 'Domain')}</th><th>{t('Thiết bị', 'Devices')}</th><th>{t('Trạng thái', 'Status')}</th><th /></tr></thead>
                <tbody>
                  {found.slice(0, limit).map((i) => (
                    <tr key={i.lab.id} data-lab={i.lab.id}>
                      <td><strong>{i.title}</strong><small>{i.lab.id}{i.site && ` · ${i.site.authorEmail} · ${when(i.site.updatedAtUtc)}`}</small></td>
                      <td data-h={t('Chủ đề', 'Domain')}>{i.lab.domain}</td>
                      <td className="num" data-h={t('Thiết bị', 'Devices')}>{i.lab.topology.devices.length}</td>
                      <td><State on={i.shown} yes={t('Đang hiện', 'Shown')} no={t('Đang ẩn', 'Hidden')} /></td>
                      <td>
                        <div className="admin-actions">
                          <button type="button" className="btn-xs" onClick={() => open(i)}>{t('Mở', 'Open')}</button>
                          {i.site && <button type="button" className="btn-xs" onClick={() => { setForm(i.site); document.querySelector('.catalog-wrap')?.scrollTo({ top: 0 }); }}>{t('Sửa', 'Edit')}</button>}
                          <button type="button" className="btn-xs" disabled={busy} onClick={() => void toggle(i)}>{i.shown ? t('Ẩn', 'Hide') : t('Hiện', 'Show')}</button>
                          <button type="button" className="btn-xs" disabled={busy} onClick={() => void copy(i)}>{i.site ? t('Nhân bản', 'Duplicate') : t('Sao chép để sửa', 'Copy to edit')}</button>
                          {i.site && <button type="button" className="btn-xs" onClick={() => downloadJson(labFileName(i.title), JSON.stringify(i.lab, null, 2))}>{t('Tải', 'Download')}</button>}
                          {i.site && <button type="button" className="btn-xs" disabled={busy} onClick={() => window.confirm(t(`Xóa “${i.title}”?`, `Delete “${i.title}”?`)) && void run(() => send('DELETE', '/admin/labs/' + i.lab.id), t('Đã xóa.', 'Deleted.'), () => { reload(); void loadSite(true); })}>{t('Xóa', 'Delete')}</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {found.length > limit && <button type="button" className="btn-sm" onClick={() => more(limit + FIRST)}>{t('Xem thêm', 'Show more')} · {found.length - limit}</button>}
          </section>
        </>
      )}
    </Module>
  );
}

function LabForm({ site, busy, save, close, diagram }: { site?: SiteLab; busy: boolean; save: (d: LabDefinition, published: boolean, revision: number) => Promise<void>; close: () => void; diagram: (site: SiteLab) => void }) {
  const { vi, t } = useT();
  const was = site?.definition;
  const [objectives, setObjectives] = useState<Objective[]>(was?.objectives ?? []);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (name: string) => String(form.get(name) ?? '').trim();
    const title = get('title');
    const domain = get('domain') as DomainId;
    const [from, to] = [get('from'), get('to')];
    const goals = was || !from || !to ? objectives : [{ text: t(`Ping từ ${from} tới ${to} thành công`, `${from} can ping ${to}`), check: { type: 'ping', from, to, expect: 'success' } } as Objective];
    const definition: LabDefinition = {
      ...(was ?? { topology: LAB_TEMPLATES[get('template')]!.topology, solution: {} }),
      id: was?.id ?? siteLabId(title),
      title, domain,
      blueprint: was && was.domain === domain ? was.blueprint : [domain],
      kind: get('kind') as LabDefinition['kind'],
      difficulty: Number(get('difficulty')) as 1 | 2 | 3,
      summary: get('summary') || title,
      briefing: get('briefing') || get('summary') || title,
      objectives: goals,
    };
    void save(definition, form.get('published') === 'on', site?.revision ?? 0);
  };
  return (
    <form className="panel-card" onSubmit={submit} data-testid="admin-add-lab-form">
      <h2>{was ? t('Sửa lab', 'Edit lab') : t('Lab mới', 'New lab')}</h2>
      <div className="admin-form">
        <label className="wide">{t('Tên lab', 'Title')}<input name="title" required maxLength={160} defaultValue={was?.title} data-testid="admin-lab-title-input" /></label>
        <label>{t('Chủ đề', 'Domain')}<select name="domain" defaultValue={was?.domain ?? '4.0'}>{(Object.keys(DOMAINS) as DomainId[]).map((d) => <option key={d} value={d}>{d} {DOMAINS[d]}</option>)}</select></label>
        <label>{t('Loại bài', 'Kind')}<select name="kind" defaultValue={was?.kind}><option value="guided">{t('Hướng dẫn', 'Guided')}</option><option value="troubleshoot">{t('Gỡ lỗi', 'Troubleshoot')}</option><option value="challenge">{t('Thử thách', 'Challenge')}</option></select></label>
        <label>{t('Độ khó', 'Level')}<select name="difficulty" defaultValue={was?.difficulty}><option value={1}>{t('1 · Cơ bản', '1 · Basic')}</option><option value={2}>{t('2 · Trung bình', '2 · Medium')}</option><option value={3}>{t('3 · Nâng cao', '3 · Advanced')}</option></select></label>
        <label className="wide">{t('Tóm tắt', 'Summary')}<input name="summary" maxLength={400} defaultValue={was?.summary} /></label>
        <label className="wide">{t('Đề bài', 'Briefing')}<textarea name="briefing" rows={5} defaultValue={was?.briefing} /></label>
        {!was && (
          <>
            <label>{t('Sơ đồ ban đầu', 'Starting diagram')}<select name="template">{Object.entries(LAB_TEMPLATES).map(([id, x]) => <option key={id} value={id}>{vi ? x.labelVi : x.labelEn}</option>)}</select></label>
            <label>{t('Mục tiêu ping: từ', 'Ping goal: from')}<input name="from" defaultValue="PC1" /></label>
            <label>{t('Mục tiêu ping: tới IP', 'Ping goal: to IP')}<input name="to" defaultValue="192.168.10.5" /></label>
          </>
        )}
        <label className="check"><input name="published" type="checkbox" defaultChecked={site?.published ?? true} />{t('Hiện cho học viên', 'Show to learners')}</label>
      </div>
      {was && (
        <>
          <strong>{t('Mục tiêu chấm điểm', 'Graded objectives')} ({objectives.length})</strong>
          <ul className="admin-checks">
            {objectives.map((o, i) => <li key={i}><span>{o.text}</span><button type="button" className="btn-xs" onClick={() => setObjectives(objectives.filter((x) => x !== o))}>{t('Bỏ', 'Remove')}</button></li>)}
          </ul>
        </>
      )}
      <div className="admin-actions">
        <button type="submit" className="btn-primary" disabled={busy} data-testid="admin-lab-save-btn">{t('Lưu', 'Save')}</button>
        {site && <button type="button" data-testid="admin-lab-diagram" onClick={() => diagram(site)}>{t('Sửa sơ đồ và mục tiêu', 'Edit diagram and objectives')}</button>}
        <button type="button" onClick={close}>{t('Hủy', 'Cancel')}</button>
      </div>
    </form>
  );
}
