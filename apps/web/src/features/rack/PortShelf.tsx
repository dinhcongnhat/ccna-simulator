import { useStudio } from '../../state/studio';
import { useUiPrefs } from '../../i18n/locale';
import { fitPorts, fitText, PORT_KINDS, portDrag, portDragEnd, type PortKind } from './portDrop';
import { useHand } from './room3d/state';

const NAMES: Record<PortKind, [name: string, rate: string]> = {
  ge: ['RJ45', '1G'],
  sfp: ['SFP', '1G'],
  'sfp+': ['SFP+', '10G'],
  sfp28: ['SFP28', '25G'],
  qsfp28: ['QSFP28', '100G'],
};

/** Ports to add, in the catalog: dragged onto a device, or clicked for the picked one. */
export function PortShelf({ onDragging, onDone }: { onDragging: (on: boolean) => void; onDone: () => void }) {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const picked = useStudio((s) => s.selectedDeviceId);
  const name = useStudio((s) => s.projection.devices.find((d) => d.id === s.selectedDeviceId)?.hostname);
  return (
    <section className="port-shelf" aria-label={vi ? 'Lắp thêm cổng' : 'Add ports'}>
      <h3>{vi ? 'Lắp thêm cổng' : 'Add ports'}</h3>
      <p>
        {name
          ? vi ? `Kéo vào thiết bị, hoặc bấm để lắp vào ${name}.` : `Drag onto a device, or click to fit to ${name}.`
          : vi ? 'Kéo vào switch, router, firewall hoặc máy chủ.' : 'Drag onto a switch, router, firewall or server.'}
      </p>
      <div>
        {PORT_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            draggable
            data-testid={`port-add-${kind}`}
            aria-disabled={!picked}
            aria-label={`${vi ? 'Lắp cổng' : 'Add ports'} ${NAMES[kind].join(' ')}`}
            onDragStart={(e) => {
              portDrag(e, kind);
              onDragging(true);
            }}
            onDragEnd={(e) => {
              portDragEnd();
              onDragging(false);
              if (e.dataTransfer.dropEffect !== 'none') onDone();
            }}
            onClick={() => {
              if (picked) fitPorts(picked, kind);
              else useStudio.setState({ lastError: undefined, statusNotice: vi ? 'Chọn một thiết bị trước, hoặc kéo cổng vào thiết bị.' : 'Pick a device first, or drag the port onto one.' });
            }}
          >
            <svg viewBox="0 0 34 22" width="34" height="22" aria-hidden="true">
              {kind === 'ge' ? (
                <>
                  <rect x="6" y="1.5" width="22" height="19" rx="2" className="shell" />
                  <path d="M10 17.5V8h3.5V5h7v3H24v9.5z" className="hole" />
                  <path d="M12.5 17.5v-4M15.5 17.5v-4M18.5 17.5v-4M21.5 17.5v-4" className="pins" />
                </>
              ) : (
                <>
                  <rect x="2" y={kind === 'qsfp28' ? 2 : 4} width="30" height={kind === 'qsfp28' ? 18 : 14} rx="1.5" className="shell" />
                  <rect x="5" y={kind === 'qsfp28' ? 5 : 7} width="24" height={kind === 'qsfp28' ? 12 : 8} rx="1" className="hole" />
                  <path d="M9 14.5h16" className="pins" />
                </>
              )}
            </svg>
            <strong>{NAMES[kind][0]}</strong>
            <small>{NAMES[kind][1]}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Over the views while a port is dragged: what goes in where. */
export function FitHint() {
  const vi = useUiPrefs((s) => s.locale) === 'vi';
  const fit = useHand((s) => s.fit);
  if (!fit) return null;
  const { ok, text } = fitText(fit, vi);
  return (
    <div className={`rack-slot-hint fit-hint${ok ? '' : ' blocked'}`} role="status" data-testid="fit-hint">
      {text}
    </div>
  );
}
