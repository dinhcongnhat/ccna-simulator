import { Component, type ErrorInfo, type ReactNode } from 'react';
import { useUiPrefs } from '../i18n/locale';
import './error-boundary.css';

interface Props {
  children: ReactNode;
  /** What stopped, in Vietnamese and English: "Khung 3D", "The 3D view". */
  area: readonly [vi: string, en: string];
  /** Saves the work in progress to a file, when there is any to save. */
  onExport?: () => void;
  /** Another way on, such as the 2D rack in place of the 3D room. */
  instead?: { label: readonly [vi: string, en: string]; run: () => void };
  /** When this changes, such as the page address, the part is tried again. */
  resetKey?: string;
  /** A window over the page: the message floats where the window was. */
  floating?: boolean;
  /** The whole page: there is nothing around it to keep. */
  page?: boolean;
}

/** After a release the files of the old version are gone, so a part opened late cannot be fetched any more. */
export const isStaleVersion = (error: unknown) =>
  /dynamically imported module|Importing a module script failed|error loading dynamically|Unable to preload/i.test(String((error as Error)?.message ?? error));

/** Keeps an error in one part of the page from emptying the rest of it. */
export class ErrorBoundary extends Component<Props, { error?: unknown }> {
  override state: { error?: unknown } = {};

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('unknown') };
  }

  override componentDidUpdate(before: Props) {
    if (this.state.error !== undefined && before.resetKey !== this.props.resetKey) this.setState({ error: undefined });
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`${this.props.area[1]} stopped:`, error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (error === undefined) return this.props.children;
    const { area, onExport, instead, page, floating } = this.props;
    const vi = useUiPrefs.getState().locale === 'vi';
    const at = vi ? 0 : 1;
    const stale = isStaleVersion(error);
    const again = () => this.setState({ error: undefined });
    const save = () => {
      try {
        onExport?.();
      } catch (err) {
        console.error('Could not save the work:', err);
      }
    };
    return (
      <div className={`part-stopped${page ? ' whole-page' : ''}${floating ? ' floating' : ''}`} role="alert" data-testid="error-boundary">
        <strong>{stale ? (vi ? 'Đã có phiên bản mới' : 'A new version is out') : vi ? `${area[0]} gặp lỗi` : `${area[1]} ran into an error`}</strong>
        <p>
          {stale
            ? vi ? 'Tải lại trang để dùng tiếp.' : 'Reload the page to go on.'
            : page
              ? vi ? 'Tải lại trang để dùng tiếp. Bài đã lưu vẫn còn.' : 'Reload the page to go on. Saved work is still there.'
              : vi ? 'Các phần khác vẫn dùng được.' : 'Everything else still works.'}
        </p>
        <div>
          {!stale && !page && <button type="button" className="btn-primary" onClick={again}>{vi ? 'Mở lại' : 'Open again'}</button>}
          {instead && <button type="button" onClick={() => { again(); instead.run(); }}>{instead.label[at]}</button>}
          {onExport && <button type="button" onClick={save}>{vi ? 'Xuất bài đang làm' : 'Export my work'}</button>}
          <button type="button" className={stale || page ? 'btn-primary' : undefined} onClick={() => window.location.reload()}>{vi ? 'Tải lại trang' : 'Reload'}</button>
        </div>
      </div>
    );
  }
}
