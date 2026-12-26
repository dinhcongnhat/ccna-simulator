import { useUiPrefs } from '../i18n/locale';

type Link = readonly [string, string, string, string];
const study: Link[] = [
  ['dashboard', '#/dashboard', 'Tổng quan', 'Overview'],
  ['courses', '#/courses', 'Lộ trình', 'Path'],
  ['textbooks', '#/textbooks', 'Giáo trình', 'Textbooks'],
  ['catalog', '#/labs', 'Kho Lab', 'Labs'],
  ['mylabs', '#/my-labs', 'Lab của tôi', 'My Lab'],
];
const practice: Link[] = [
  ['questions', '#/questions', 'Kho câu hỏi', 'Questions'],
  ['pbq', '#/pbq', 'Thực hành PBQ', 'PBQ'],
  ['exam', '#/exam', 'Thi thử', 'Exam'],
  ['history', '#/history', 'Lịch sử', 'History'],
];

export function Navigation({ view }: { view: string }) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const group = practice.some(([id]) => id === view) ? practice : study;
  return (
    <nav className="course-tabs" aria-label={vi ? 'Mục con' : 'Section navigation'}>
      {group.map(([id, href, label, en]) => (
        <button
          key={id}
          type="button"
          className={view === id ? 'active' : ''}
          aria-current={view === id ? 'page' : undefined}
          onClick={() => {
            window.location.hash = href;
          }}
        >
          {vi ? label : en}
        </button>
      ))}
    </nav>
  );
}

export function ResizeConsole({ onResize }: { onResize: (width: number) => void }) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  return (
    <button
      type="button"
      className="resize-console"
      aria-label={vi ? 'Thay đổi chiều rộng CLI' : 'Resize console'}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onResize(window.innerWidth - e.clientX);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          onResize((e.currentTarget.parentElement?.clientWidth ?? 480) + (e.key === 'ArrowLeft' ? 20 : -20));
        }
      }}
    />
  );
}
