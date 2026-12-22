import { create } from 'zustand';
import { cageOf, compatibleMedia, fitCopper, fitOptic, fitPair, handyCable, sameFormFactor, linkConditions, mediaFault, opticsFor, CliSession, Pc, Router, Switch, Topology, createDevice, createShell, type Annotation, type CableType, type Cage, type Optic, type PortPlan, type PortType, type Device, type Interface, type LinkConditions, type Shell } from '@ccna-sim/engine';

export type DeviceKind = Device['kind'];
/** What the toolbar can add: every device kind, plus a laptop (a PC with Wi-Fi). */
export type PaletteKind = DeviceKind | 'l3switch' | 'laptop' | 'camera' | 'printer' | 'scanner' | 'voip';
export interface XY {
  x: number;
  y: number;
}

/** Runs IOS commands from privileged EXEC, used to script the demo topology. */
function script(device: Device, commands: string): void {
  const cli = new CliSession(device, { loggedIn: true });
  cli.execute('enable');
  for (const line of commands.trim().split('\n')) cli.execute(line.trim());
}

/**
 * Demo: two sites joined by R1 and R2 with static routes. Site A uses router-on-a-stick for
 * VLAN 10 and 20; site B is a single LAN. Everything is configured through the CLI, so
 * `show running-config` on any device shows how it was built.
 */
function demoTopology(): { topology: Topology; positions: Map<string, XY> } {
  const net = new Topology();
  const r1 = net.add(new Router('R1'));
  const r2 = net.add(new Router('R2'));
  const sw1 = net.add(new Switch('SW1'));
  const sw2 = net.add(new Switch('SW2'));
  const pc1 = net.add(new Pc('PC1'));
  const pc2 = net.add(new Pc('PC2'));
  const pc3 = net.add(new Pc('PC3'));
  net.connect(r1.iface('g0/1'), r2.iface('g0/1'));
  net.connect(r1.iface('g0/0'), sw1.iface('g0/8'));
  net.connect(r2.iface('g0/0'), sw2.iface('g0/8'));
  net.connect(pc1.nic, sw1.iface('g0/1'));
  net.connect(pc2.nic, sw1.iface('g0/2'));
  net.connect(pc3.nic, sw2.iface('g0/1'));

  script(r1, `conf t
    int g0/0
    no shut
    int g0/0.10
    encapsulation dot1q 10
    ip address 192.168.10.1 255.255.255.0
    int g0/0.20
    encapsulation dot1q 20
    ip address 192.168.20.1 255.255.255.0
    int g0/1
    description Link to R2
    ip address 10.0.12.1 255.255.255.252
    no shut
    exit
    ip route 192.168.30.0 255.255.255.0 10.0.12.2`);
  script(r2, `conf t
    int g0/0
    ip address 192.168.30.1 255.255.255.0
    no shut
    int g0/1
    description Link to R1
    ip address 10.0.12.2 255.255.255.252
    no shut
    exit
    ip route 192.168.10.0 255.255.255.0 10.0.12.1
    ip route 192.168.20.0 255.255.255.0 10.0.12.1`);
  script(sw1, `conf t
    vlan 10
    name SALES
    vlan 20
    name ENG
    int g0/1
    switchport mode access
    switchport access vlan 10
    int g0/2
    switchport mode access
    switchport access vlan 20
    int g0/8
    switchport mode trunk`);
  pc1.configure('192.168.10.10', 24, '192.168.10.1');
  pc2.configure('192.168.20.10', 24, '192.168.20.1');
  pc3.configure('192.168.30.10', 24, '192.168.30.1');

  const positions = new Map<string, XY>([
    [r1.id, { x: 0, y: 0 }],
    [r2.id, { x: 420, y: 0 }],
    [sw1.id, { x: 0, y: 160 }],
    [sw2.id, { x: 420, y: 160 }],
    [pc1.id, { x: -120, y: 320 }],
    [pc2.id, { x: 120, y: 320 }],
    [pc3.id, { x: 420, y: 320 }],
  ]);
  return { topology: net, positions };
}

const PREFIX: Record<PaletteKind, string> = {
  router: 'R',
  firewall: 'FW',
  switch: 'SW',
  l3switch: 'CORE',
  pc: 'PC',
  laptop: 'LAPTOP',
  camera: 'CAM',
  printer: 'PRT',
  scanner: 'SCAN',
  voip: 'PHONE',
  server: 'SRV',
  wlc: 'WLC',
  ap: 'AP',
};

function nextHostname(topology: Topology, kind: PaletteKind): string {
  for (let n = 1; ; n++) if (!topology.find(`${PREFIX[kind]}${n}`)) return `${PREFIX[kind]}${n}`;
}

/**
 * Someone who runs a cable has the modules for it at hand: an RJ45 one where a cage meets a socket, a
 * pair for a fiber, a match for the module across, none for a direct attach cable. Modules that fit stay in.
 */
function fitModules(a: Interface, b: Interface, cable: 'auto' | CableType): void {
  const [ca, cb] = [cageOf(a), cageOf(b)];
  const [ma, mb] = [a.transceiver, b.transceiver];
  if (cable === 'straight' || cable === 'crossover' || (cable === 'auto' && (!ca || !cb || ma?.fiber === 't' || mb?.fiber === 't'))) {
    for (const i of [a, b]) if (cageOf(i)) fitCopper(i);
    return;
  }
  if (!ca || !cb) return;
  if (cable === 'sfp-dac') {
    if (sameFormFactor(ca, cb)) for (const i of [a, b]) fitOptic(i);
    return;
  }
  const first = ma?.fiber ?? mb?.fiber;
  const fiber = cable === 'auto' ? (first === 'sm' ? 'sm' : 'mm') : cable === 'fiber-sm' ? 'sm' : 'mm';
  if (cable === 'auto' && !first && sameFormFactor(ca, cb)) return;
  if (ma && mb && ma.fiber === fiber && mb.fiber === fiber && ma.mbps === mb.mbps) return;
  // A module that is in already asks for its twin across; when there is none, both ends get a new pair.
  const lead = [a, b].find((i) => i.transceiver?.fiber === fiber);
  const other = lead === a ? b : a;
  const twin = lead && opticsFor(cageOf(other)!).find((o) => o.module.fiber === fiber && o.module.mbps === lead.transceiver!.mbps);
  if (twin) fitOptic(other, twin.optic);
  else fitPair(a, b, fiber);
}

/** Below what is drawn so far, the first place in reading order that covers no other device. */
function freeSpot(positions: Map<string, XY>): XY {
  for (let k = 0; ; k++) {
    const at = { x: 60 + (k % 5) * 190, y: 480 + Math.floor(k / 5) * 140 };
    if (![...positions.values()].some((p) => Math.abs(p.x - at.x) < 170 && Math.abs(p.y - at.y) < 125)) return at;
  }
}

interface NetworkState {
  topology: Topology;
  positions: Map<string, XY>;
  /** Coloured zones and notes on the canvas. */
  annotations: Annotation[];
  setAnnotations: (next: Annotation[]) => void;
  /** Picks another drawing for a device. */
  setIcon: (id: string, icon: string) => void;
  /** One shell per device so the CLI mode survives switching between consoles. */
  shells: Map<string, Shell>;
  selectedId?: string;
  /** Bumped after anything changes engine state or the canvas so views re-read it. */
  version: number;
  /** Bumped only when the network itself may have changed (commands, cabling), not when a node is dragged. */
  configVersion: number;
  error?: string;
  /** The packet capture panel: open or not, and the cable it shows (all cables when unset). */
  capture: { open: boolean; link?: string };
  openCapture: (link?: string) => void;
  closeCapture: () => void;
  select: (id: string | undefined) => void;
  shellFor: (device: Device) => Shell;
  /** Call after running a command: the engine may have changed. Pass `false` for cosmetic changes. */
  touch: (config?: boolean) => void;
  /** Bumped by the console's Send Break button; the open terminal sends the break. */
  breaks: number;
  sendBreak: () => void;
  /** Moves the simulated clock on: scheduled reloads, errdisable recovery and other timers fire. */
  tick: (ms: number) => void;
  /** Sets a cable's distance, delay, jitter and loss. Throws when a value is out of range. */
  setLinkConditions: (linkId: string, conditions: LinkConditions | undefined) => void;
  /** Swaps in another network, such as a lab's. */
  load: (topology: Topology, positions: Map<string, XY>, annotations?: Annotation[]) => void;
  addDevice: (kind: PaletteKind, at?: XY, options?: { ports?: PortPlan; nic?: Cage }) => void;
  removeDevice: (id: string) => void;
  /** Adds physical ports to a switch or router (a bigger model or an expansion module). */
  addPorts: (id: string, count: number, type?: PortType) => void;
  setOptic: (iface: Interface, optic?: Optic) => void;
  /** A cable dragged between two devices, waiting for the learner to pick the ports. */
  pendingLink?: { aId: string; bId: string };
  requestConnect: (aId: string, bId: string) => void;
  cancelConnect: () => void;
  /** Cables two named ports; `cable` overrides the toolbar choice. */
  connectPorts: (aId: string, aPort: string, bId: string, bPort: string, cable?: 'auto' | CableType) => boolean;
  /** The cable the next drag fits: `auto` picks the right one for the device pair. */
  cable: 'auto' | CableType;
  setCable: (cable: 'auto' | CableType) => void;
  connect: (aId: string, bId: string) => void;
  disconnect: (linkId: string) => void;
  move: (id: string, at: XY) => void;
  loadDemo: () => void;
  clear: () => void;
}

export const useNetwork = create<NetworkState>((set, get) => ({
  ...demoTopology(),
  annotations: [],
  setAnnotations: (annotations) => set((s) => ({ annotations, version: s.version + 1 })),
  setIcon: (id, icon) => {
    const device = get().topology.devices.get(id);
    if (!device) return;
    device.icon = icon;
    get().touch(false);
  },
  shells: new Map(),
  version: 0,
  configVersion: 0,
  capture: { open: false },
  openCapture: (link) => set({ capture: { open: true, link } }),
  closeCapture: () => set((s) => ({ capture: { ...s.capture, open: false } })),
  select: (id) => set({ selectedId: id }),
  shellFor: (device) => {
    const { shells } = get();
    let shell = shells.get(device.id);
    if (!shell) shells.set(device.id, (shell = createShell(device)));
    return shell;
  },
  setOptic: (iface, optic) => {
    fitOptic(iface, optic);
    get().topology.converge();
    get().touch();
  },
  touch: (config = true) => set((s) => ({ version: s.version + 1, configVersion: s.configVersion + (config ? 1 : 0) })),
  breaks: 0,
  sendBreak: () => set((s) => ({ breaks: s.breaks + 1 })),
  tick: (ms) => {
    if (get().topology.advance(ms)) get().touch();
  },
  setLinkConditions: (linkId, conditions) => {
    const link = get().topology.links.find((l) => l.id === linkId);
    if (!link) return;
    link.conditions = linkConditions(conditions);
    get().touch();
  },
  load: (topology, positions, annotations = []) =>
    set((s) => ({
      topology,
      positions,
      annotations,
      shells: new Map(),
      selectedId: undefined,
      error: undefined,
      capture: { open: s.capture.open },
      version: s.version + 1,
      configVersion: s.configVersion + 1,
    })),
  addDevice: (kind, at, options) => {
    const { topology, positions } = get();
    const hostname = nextHostname(topology, kind);
    const device = topology.add(
      kind === 'l3switch'
        ? createDevice('switch', hostname, { portCount: options?.ports ?? 26 })
        : (kind === 'switch' || kind === 'router' || kind === 'firewall') && options?.ports
        ? createDevice(kind, hostname, { portCount: options.ports })
        : kind === 'laptop'
        ? createDevice('pc', hostname, { wireless: true })
        : kind === 'camera'
          ? createDevice('pc', hostname, { camera: true })
          : kind === 'scanner' ? createDevice('pc',hostname,{scannerOnly:true}) : kind === 'printer'
            ? createDevice('pc', hostname, { printer: true })
            : kind === 'voip'
              ? createDevice('pc', hostname, { voip: true })
              : createDevice(kind, hostname, { nic: options?.nic }),
    );
    if (kind === 'l3switch') script(device, 'configure terminal\nip routing\nend');
    topology.converge();
    positions.set(device.id, at ?? freeSpot(positions));
    set((s) => ({ version: s.version + 1, configVersion: s.configVersion + 1, selectedId: device.id, error: undefined }));
  },
  removeDevice: (id) => {
    const { topology, positions, shells, selectedId } = get();
    const device = topology.devices.get(id);
    if (!device) return;
    topology.remove(device);
    topology.converge();
    positions.delete(id);
    shells.delete(id);
    set((s) => ({ version: s.version + 1, configVersion: s.configVersion + 1, selectedId: selectedId === id ? undefined : selectedId }));
  },
  addPorts: (id, count, type) => {
    const device = get().topology.devices.get(id);
    if (!(device instanceof Switch || device instanceof Router)) return;
    try {
      device.addPorts(count, type);
      get().topology.converge();
      set((s) => ({ version: s.version + 1, configVersion: s.configVersion + 1, error: undefined }));
    } catch (err) {
      set({ error: (err as Error).message });
    }
  },
  requestConnect: (aId, bId) => {
    if (!aId || !bId || aId === bId) return;
    set({ pendingLink: { aId, bId }, error: undefined });
  },
  cancelConnect: () => set({ pendingLink: undefined }),
  connectPorts: (aId, aPort, bId, bPort, cableChoice) => {
    const { topology, cable } = get();
    const a = topology.devices.get(aId);
    const b = topology.devices.get(bId);
    if (!a || !b || a === b) return false;
    const pa = a.interfaces.find((i) => i.name === aPort);
    const pb = b.interfaces.find((i) => i.name === bPort);
    if (!pa || !pb) {
      set({ error: 'Port not found' });
      return false;
    }
    if (pa.link || pb.link) {
      set({ error: `${pa.link ? pa.fullName : pb.fullName} is already cabled` });
      return false;
    }
    const chosen = cableChoice ?? cable;
    fitModules(pa, pb, chosen);
    const wire = chosen === 'auto' ? handyCable(pa, pb) : chosen;
    const fault=mediaFault({a:pa,b:pb,cable:wire});
    if(!compatibleMedia(pa,pb,wire)||(wire==='sfp-dac'&&fault)){set({error:fault});return false;}
    topology.connect(pa,pb,wire);
    topology.converge();
    set((s) => ({ version: s.version + 1, configVersion: s.configVersion + 1, error: fault, pendingLink: undefined }));
    return true;
  },
  cable: 'auto',
  setCable: (cable) => set({ cable }),
  connect: (aId, bId) => {
    const [a, b] = [aId, bId].map((id) => get().topology.devices.get(id));
    if (!a || !b || a === b) return;
    const [pa, pb] = [a, b].map((d) => cablePorts(d).find((p) => !p.iface.link)?.iface);
    if (!pa || !pb) return set({ error: `${!pa ? a.hostname : b.hostname} has no free ports` });
    get().connectPorts(aId, pa.name, bId, pb.name);
  },
  disconnect: (linkId) => {
    const { topology } = get();
    const link = topology.links.find((l) => l.id === linkId);
    if (link) topology.disconnect(link);
    topology.converge();
    set((s) => ({ version: s.version + 1, configVersion: s.configVersion + 1, capture: s.capture.link === linkId ? { open: s.capture.open } : s.capture }));
  },
  move: (id, at) => {
    // (positions are mutated in place; the canvas re-reads them on the next version bump)
    get().positions.set(id, at);
  },
  loadDemo: () => {
    const { topology, positions } = demoTopology();
    get().load(topology, positions);
  },
  clear: () => get().load(new Topology(), new Map()),
}));

/** The cable-able ports of a device, in display order, with what each is plugged into. */
export function cablePorts(device: Device): { iface: Interface; peer?: string }[] {
  return device.interfaces
    .filter((i) => device.takesCable(i))
    .map((i) => {
      const link = i.link;
      const far = link ? (link.a === i ? link.b : link.a) : undefined;
      return { iface: i, peer: far ? far.fullName : undefined };
    });
}
