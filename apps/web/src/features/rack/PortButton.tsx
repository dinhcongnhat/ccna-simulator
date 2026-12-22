import { memo } from 'react';
import type { ProjectedDevice, ProjectedPort } from '@ccna-sim/contracts';
import type { StartPlug } from './usePlugDrag';

const short = (p: ProjectedPort) =>
  (p.nativeName ?? p.label)
    .replace('GigabitEthernet', 'Gi')
    .replace('Ethernet', 'Eth')
    .replace(/ (FRONT|REAR)$/, '');

/** Cage names with the rate a person looks for. */
export const CAGE = { sfp: 'SFP 1G', 'sfp+': 'SFP+ 10G', sfp28: 'SFP28 25G', qsfp28: 'QSFP28 100G' } as const;

export type PortMark = 'source' | 'fits' | 'no' | undefined;

interface Props {
  device: ProjectedDevice;
  port: ProjectedPort;
  mark: PortMark;
  selected: boolean;
  /** Ports in a dense block show their number only. */
  dense?: boolean;
  /** Enlarged, with name, state and VLAN written out. */
  big?: boolean;
  exit?: 'up' | 'down';
  /** `count` is 2 for the second click of a double click. */
  onClick: (ref: { deviceId: string; portId: string }, count: number) => void;
  /** Double click: takes the plug, or a new cable, in the hand. */
  onHold: (ref: { deviceId: string; portId: string }) => void;
  onPlug: StartPlug;
}

/** One socket. Click or Enter picks it, a double click takes its plug in the hand, dragging pulls a cable, C does it from the keyboard. */
export const PortButton = memo(function PortButton({ device, port, mark, selected, dense, big, exit, onClick, onHold, onPlug }: Props) {
  const name = short(port);
  const ref = { deviceId: device.id, portId: port.id };
  const sfp = port.connector === 'sfp' ? `${CAGE[port.cage ?? 'sfp']}${port.optic ? ` ${port.optic.slice(0, 2).toUpperCase()}` : ''}` : undefined;
  return (
    <button
      type="button"
      data-testid={`${big ? 'zoom' : 'rack2d'}-port-${device.id}-${port.id}`}
      data-port-key={`${device.id}::${port.id}`}
      data-exit={exit}
      data-cable={port.cableId}
      className={[
        'r2d-port-btn',
        `role-${port.role}`,
        `connector-${port.connector}`,
        port.cage ? `cage-${port.cage.replace('+', 'p')}` : '',
        `led-${port.led}`,
        dense ? 'dense' : '',
        big ? 'big' : '',
        port.cabled ? 'cabled' : '',
        port.supported ? '' : 'unsupported',
        mark === 'source' ? 'cable-source' : mark === 'fits' ? 'cable-candidate' : mark === 'no' ? 'cable-no' : '',
        selected ? 'selected' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      aria-label={`${device.hostname} ${port.nativeName ?? port.label} (${port.statusLabel})${port.peerSummary ? ` → ${port.peerSummary}` : ''}`}
      title={[port.nativeName ?? port.label, sfp, port.statusLabel, port.vlanSummary, port.ipSummary, port.peerSummary && `→ ${port.peerSummary}`, port.unsupportedReason]
        .filter(Boolean)
        .join(' · ')}
      onClick={(e) => onClick(ref, e.detail)}
      onDoubleClick={() => onHold(ref)}
      onPointerDown={(e) => onPlug(e, ref)}
    >
      <span className={`led-dot led-${port.led}`} aria-hidden="true" />
      <span className="r2d-port-name">{dense ? (/(\d+)$/.exec(name)?.[1] ?? name) : name}</span>
      {big && (
        <span className="r2d-port-more">
          {[sfp, port.vlanSummary?.replace('Access ', ''), port.ipSummary].filter(Boolean).join(' · ')}
          <i>{port.statusLabel}</i>
          {port.peerSummary && <b>→ {port.peerSummary}</b>}
        </span>
      )}
    </button>
  );
});

/** The switches of a stack, by the first number of their port names (Gi2/0/1, PSU 2). One group without a number for anything else. */
export function stackMembers(ports: ProjectedPort[]): { member?: number; ports: ProjectedPort[] }[] {
  const of = (p: ProjectedPort) => Number(/^[A-Za-z]+(\d+)\/\d+\/\d+$/.exec(p.label)?.[1] ?? (p.role === 'power' ? /^PSU (\d+)$/.exec(p.label)?.[1] : undefined) ?? 1);
  const members = [...new Set(ports.filter((p) => p.role === 'network').map(of))].sort((a, b) => a - b);
  return members.length < 2 ? [{ ports }] : members.map((member) => ({ member, ports: ports.filter((p) => of(p) === member) }));
}

/** Groups the sockets of one face the way the panel prints them: blocks of up to 24, uplinks apart. */
export function portBlocks(ports: ProjectedPort[]): { ports: ProjectedPort[]; rows: 1 | 2; dense: boolean }[] {
  const copper = ports.filter((p) => p.role === 'network' && p.connector !== 'sfp');
  const dense = copper.length > 4;
  const blocks: { ports: ProjectedPort[]; rows: 1 | 2; dense: boolean }[] = [];
  for (let i = 0; i < copper.length; i += 24)
    blocks.push({ ports: copper.slice(i, i + 24), rows: copper.length > 12 ? 2 : 1, dense });
  const rest = (list: ProjectedPort[], rows: 1 | 2 = 1) => list.length && blocks.push({ ports: list, rows, dense: false });
  const passive = ports.filter((p) => p.role === 'passive');
  if (passive.length) blocks.push({ ports: passive, rows: passive.length > 12 ? 2 : 1, dense: true });
  const sfp = ports.filter((p) => p.connector === 'sfp');
  // Each kind of cage apart, and long rows of them as numbers only, the way the panel prints them.
  for (const cage of ['sfp', 'sfp+', 'sfp28', 'qsfp28'] as const) {
    const list = sfp.filter((p) => (p.cage ?? 'sfp') === cage);
    for (let i = 0; i < list.length; i += 24)
      blocks.push({ ports: list.slice(i, i + 24), rows: list.length > 1 ? 2 : 1, dense: ports.length > 12 && sfp.length > 4 });
  }
  rest(ports.filter((p) => p.role !== 'network' && p.role !== 'passive'));
  return blocks;
}
