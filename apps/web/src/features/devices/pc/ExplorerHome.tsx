import { DRIVE_CAPACITY, USER_DIR, USER_FOLDERS, type Pc } from '@ccna-sim/engine';
import { Glyph } from '../../../components/Glyph';

export const shortcuts = USER_FOLDERS.map((name, i) => ({
  name,
  path: USER_DIR + '\\' + name,
  icon: (['desktop', 'file', 'download', 'photo', 'music', 'play'] as const)[i]!,
}));
export const folderTitle = (name: string, vi: boolean) =>
  vi
    ? ((
        { Desktop: 'Desktop', Documents: 'Tài liệu', Downloads: 'Tải xuống', Pictures: 'Hình ảnh', Music: 'Nhạc', Videos: 'Video' } as Record<
          string,
          string
        >
      )[name] ?? name)
    : name;

export function ExplorerHome({
  pc,
  vi,
  filter,
  go,
  unmap,
}: {
  pc: Pc;
  vi: boolean;
  filter: (name: string) => boolean;
  go: (path: string) => void;
  unmap: (letter: string) => void;
}) {
  return (
    <div className="explorer-home">
      <h3>{vi ? 'Thư mục' : 'Folders'}</h3>
      <div className="explorer-places">
        {shortcuts
          .filter((d) => filter(d.name) || filter(folderTitle(d.name, vi)))
          .map((d) => (
            <button key={d.name} title={d.path} onClick={() => go(d.path)}>
              <span className={'folder-art folder-' + d.name}>
                <Glyph name={d.icon} size={18} />
              </span>
              {folderTitle(d.name, vi)}
            </button>
          ))}
      </div>
      <h3>{vi ? 'Thiết bị và ổ đĩa' : 'Devices and drives'}</h3>
      <div className="explorer-drives">
        {['C:', 'D:'].map((d) => {
          const used = pc.shares.usage(d);
          const name = (d === 'C:' ? 'Local Disk' : 'Data') + ' (' + d + ')';
          if (!filter(name)) return null;
          return (
            <button key={d} onClick={() => go(d)}>
              <Glyph name="drive" size={36} />
              <span>
                <strong>{name}</strong>
                <progress max={DRIVE_CAPACITY} value={used} />
                <small>
                  {((DRIVE_CAPACITY - used) / 1048576).toLocaleString(vi ? 'vi' : 'en', { maximumFractionDigits: 1 })} MB {vi ? 'trống trên' : 'free of'} {DRIVE_CAPACITY / 1048576} MB
                </small>
              </span>
            </button>
          );
        })}
      </div>
      <h3>{vi ? 'Vị trí mạng' : 'Network locations'}</h3>
      <div className="explorer-drives">
        {[...pc.shares.drives]
          .filter(([letter, path]) => filter(letter) || filter(path))
          .map(([letter, path]) => (
            <div key={letter} className="mapped-drive">
              <button title={path} onClick={() => go(path)}>
                <Glyph name="ip" size={24} />
                <span>
                  <strong>{letter}</strong>
                  <small>{path}</small>
                </span>
              </button>
              <button title={vi ? 'Ngắt kết nối' : 'Disconnect'} onClick={() => unmap(letter)}>
                <Glyph name="close" />
              </button>
            </div>
          ))}
        <button onClick={() => go('network')}>
          <Glyph name="plus" />
          {vi ? 'Kết nối ổ mạng' : 'Map network drive'}
        </button>
      </div>
    </div>
  );
}
