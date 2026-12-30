import { useEffect, useRef, useState } from 'react';
import type { Pc, Shell, SharedFile } from '@ccna-sim/engine';
import { DeviceConfigView } from '../../../components/DeviceConfigView';
import { DeviceIcon, iconKindOf } from '../../../components/DeviceIcon';
import { Glyph } from '../../../components/Glyph';
import { useUiPrefs } from '../../../i18n/locale';
import { CameraApp } from '../camera/CameraApp';
import {OfficePanel} from '../printer/OfficePanel';
import { SharedFolders } from './SharedFolders';
import { Putty, type SerialLine } from './Putty';
import { DesktopSurface, titles, type DesktopApp } from './DesktopPreview';

export function Desktop({
  pc,
  shell,
  initialApp,
  serial,
  onChanged,
  onRename,
}: {
  pc: Pc;
  serial?: SerialLine;
  shell?: Shell;
  initialApp?: DesktopApp;
  onChanged: () => void;
  onRename?: (name: string) => void;
}) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const [app, setApp] = useState(initialApp);
  const [printDraft,setPrintDraft]=useState<SharedFile>();
  const [printId,setPrintId]=useState(0);
  function print(file:SharedFile){
    setPrintDraft(file);
    setPrintId(id=>id+1);
    launch('office');
  }
  const [running, setRunning] = useState<DesktopApp[]>(initialApp ? [initialApp] : []);
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef<DesktopApp | undefined>(undefined);
  function launch(id: DesktopApp) {
    setRunning((open) => (open.includes(id) ? open : [...open, id]));
    setApp(id);
  }
  function close() {
    if (app==='office') setPrintDraft(undefined);
    setRunning((open) => open.filter((id) => id !== app));
    setApp(undefined);
  }
  useEffect(() => {
    if (app) {
      root.current
        ?.querySelector<HTMLElement>(app === 'cli' ? '.pc-window:not([hidden]) .xterm-helper-textarea' : '.pc-window:not([hidden]) .pc-window-head button')
        ?.focus();
    } else if (previous.current) root.current?.querySelector<HTMLElement>('[data-testid="pc-app-' + previous.current + '"]')?.focus();
    previous.current = app;
  }, [app]);
  return (
    <div
      className="pc-surface"
      data-testid="pc-desktop"
      ref={root}
      onKeyDownCapture={(e) => {
        if (e.key === 'Escape' && app) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <DesktopSurface
        serial={Boolean(serial)}
        pc={pc}
        active={app}
        running={running}
        launch={launch}
        toggle={() => {
          if (app) setApp(undefined);
          else launch('ip');
        }}
      />
      {running.map((id) => (
        <section key={id} className="pc-window" hidden={id !== app}>
          <header className="pc-window-head">
            <Glyph name={id} />
            <strong>{titles[id][vi ? 0 : 1]}</strong>
            <span className="pc-spacer" />
            <button type="button" title={vi ? 'Thu nhỏ' : 'Minimize'} onClick={() => setApp(undefined)}>
              <Glyph name="minimize" />
            </button>
            <button
              type="button"
              title={vi ? 'Đóng ứng dụng' : 'Close app'}
              data-testid={app === id ? 'pc-close-app' : undefined}
              onClick={close}
            >
              <Glyph name="close" />
            </button>
          </header>
          {id === 'putty' ? serial && <Putty line={serial} vi={vi} /> : id === 'camera' ? <CameraApp pc={pc} vi={vi} active={app === id} onChanged={onChanged} /> : id==='office'? <OfficePanel key={printId} draft={printDraft} pc={pc} vi={vi} onChanged={onChanged}/>:id === 'files' || id === 'computer' ? (
            <SharedFolders print={print} startHome={id==='computer'} pc={pc} vi={vi} onChanged={onChanged} />
          ) : (
            (id !== 'cli' || app === id) && (
              <DeviceConfigView device={pc} desktopApp={id} shell={shell} variant="modal" onRename={onRename} onChanged={onChanged} />
            )
          )}
        </section>
      ))}
    </div>
  );
}
