import { useCustomContent } from '../../state/customContent';
import { useUiPrefs } from '../../i18n/locale';

/** Over the Sandbox while an administrator changes the diagram of a lab of the site. */
export function EditingStrip({ onSave }: { onSave: () => void }) {
  const vi = useUiPrefs((s) => s.locale === 'vi');
  const editing = useCustomContent((s) => s.editing);
  if (!editing) return null;
  const close = () => {
    useCustomContent.setState({ editing: undefined });
    location.hash = '#/admin/labs';
  };
  return (
    <div className="editing-strip" data-testid="editing-strip">
      <strong>{vi ? 'Đang sửa' : 'Editing'}: {editing.definition.title}</strong>
      <button type="button" className="btn-sm btn-primary" onClick={onSave}>{vi ? 'Lưu lab' : 'Save lab'}</button>
      <button type="button" className="btn-sm" onClick={close}>{vi ? 'Bỏ thay đổi' : 'Discard'}</button>
    </div>
  );
}
