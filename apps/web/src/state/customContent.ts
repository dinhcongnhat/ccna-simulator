import { LightweightAp } from '@ccna-sim/engine';
import { create } from 'zustand';
import {
  CliSession,
  IosDevice,
  LABS,
  Pc,
  isShellError,
  Server,
  WirelessController,
  WlcShell,
  createDevice,
  findLab,
  prefixToMask,
  runningConfig,
  shortName,
  type Check,
  type DomainId,
  type LabDefinition,
  type LabDeviceSpec,
  type Objective,
  type Topology,
} from '@ccna-sim/engine';
import type { ImportQuestionItem } from '@ccna-sim/contracts';
import type { XY } from './network';

export interface StoredCustomLab {
  id: string;
  /** 'personal' = created by learner; 'admin' = published by Admin into system Lab Catalog */
  scope: 'personal' | 'admin';
  ownerEmail: string;
  createdAt: string;
  updatedAt: string;
  published: boolean;
  definition: LabDefinition;
}

export interface ManagedUserRecord {
  id: string;
  email: string;
  displayName: string;
  role: 'learner' | 'instructor' | 'editor' | 'admin';
  active: boolean;
  createdAtUtc: string;
}

const CUSTOM_LABS_KEY = 'cnetlab:custom-labs:v1';
const HIDDEN_BUILTIN_LABS_KEY = 'cnetlab:hidden-labs:v1';
const ADMIN_QUESTIONS_KEY = 'cnetlab:admin-questions:v1';
const DELETED_QUESTIONS_KEY = 'cnetlab:deleted-questions:v1';
const LOCAL_USERS_KEY = 'cnetlab:local-users:v1';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Browser-only user records an offline admin adds by hand. Starts empty: earlier builds seeded
 * three sample accounts here, and those are dropped on load so no fake users are listed.
 */
const DEFAULT_LOCAL_USERS: ManagedUserRecord[] = [];
const isLegacySeedUser = (u: ManagedUserRecord) => u.id.startsWith('seed-') && u.email.endsWith('@network-academy.local');

/** Converts running-config output of an IOS device into clean, verified replayable config commands. */
function extractReplayableIosConfig(dev: IosDevice): string | undefined {
  const raw = runningConfig(dev);
  const candidateLines: string[] = [];
  let inInterface: string | null = null;
  for (const rawLine of raw.split('\n')) {
    const trimmed = rawLine.trim();
    if (
      !trimmed ||
      trimmed === '!' ||
      trimmed === 'end' ||
      trimmed.startsWith('Building configuration') ||
      trimmed.startsWith('Current configuration') ||
      trimmed.startsWith('version ') ||
      trimmed === 'duplex auto' ||
      trimmed.startsWith('speed ')
    ) {
      if (trimmed === '!' && inInterface) {
        const ifaceObj = dev.findIface(inInterface);
        if (ifaceObj?.adminUp) candidateLines.push('no shutdown');
        inInterface = null;
      }
      continue;
    }
    if (trimmed.startsWith('interface ')) {
      inInterface = trimmed.slice('interface '.length).trim();
    }
    candidateLines.push(trimmed);
  }
  if (inInterface) {
    const ifaceObj = dev.findIface(inInterface);
    if (ifaceObj?.adminUp) candidateLines.push('no shutdown');
  }

  // Dry-run against a fresh clone so ONLY 100% error-free IOS commands are persisted
  const probe = createDevice(dev.kind, dev.hostname, { portCount: dev.interfaces.filter((i) => i.kind === 'physical').length });
  const cli = new CliSession(probe, { loggedIn: true, internal: true });
  cli.execute('enable');
  cli.execute('conf t');
  const verified: string[] = ['conf t'];
  for (const line of candidateLines) {
    const out = cli.execute(line);
    if (isShellError(out)) continue;
    verified.push(line);
  }
  verified.push('end');
  return verified.length > 2 ? verified.join('\n') : undefined;
}

/** Captures the live Sandbox topology into a runnable, gradable LabDefinition. */
export function snapshotTopologyToLabDefinition(params: {
  id: string;
  title: string;
  summary: string;
  briefing: string;
  domain: DomainId;
  difficulty: 1 | 2 | 3;
  kind: LabDefinition['kind'];
  topology: Topology;
  positions: Map<string, XY>;
  objectives: Objective[];
}): LabDefinition {
  const devices: LabDeviceSpec[] = [];
  for (const dev of params.topology.devices.values()) {
    const pos = params.positions.get(dev.id) ?? { x: 0, y: 0 };
    const spec: LabDeviceSpec = {
      hostname: dev.hostname,
      kind: dev.kind,
      at: [Math.round(pos.x), Math.round(pos.y)],
    };
    if (dev instanceof IosDevice) {
      const log = dev.syslog.saved();
      if (log.length) spec.log = log;
    }
    if (dev instanceof Pc) {
      if (dev.wifi) spec.wireless = true;
      if (dev.isCamera) spec.camera = true;
      if (dev.kind === 'ap' && dev instanceof LightweightAp && dev.primaryBase) spec.primaryBase={...dev.primaryBase};
      if (dev.isPrinter && dev.printerConfig) {
        spec.printer=true;
        spec.scannerOnly=dev.scannerOnly;
        spec.printerSettings={...dev.printerConfig};
      }
      if (dev.office.address) spec.officeAddress=dev.office.address;
      if (dev.isVoip) {
        spec.voip = true;
        spec.mac = dev.nic.mac;
      }
      if (dev.hasDesktop) spec.share = dev.shares.snapshot();
      if (dev.kind === 'server' || (dev.kind === 'pc' && !dev.isVoip && !dev.isCamera && !dev.isPrinter)) spec.web = dev.web.snapshot();
      if (dev.dhcp) spec.ip = 'dhcp';
      else if (dev.nic.ip) spec.ip = `${dev.nic.ip.address}/${dev.nic.ip.prefix}`;
      if (dev.defaultGateway) spec.gateway = dev.defaultGateway;
      if (dev.dnsServer) spec.dns = dev.dnsServer;
      const g6 = dev.nic.ipv6?.addresses[0];
      if (dev.nic.ipv6?.autoconfig) spec.ipv6 = 'auto';
      else if (g6) spec.ipv6 = `${g6.address}/${g6.prefix}`;
      if (dev.gateway6) spec.gateway6 = dev.gateway6;
    }
    if (dev instanceof Server) {
      spec.dnsEnabled = dev.dnsEnabled;
      if (dev.files.size > 0) {
        spec.files = Object.fromEntries(dev.files.entries());
      }
      const srvLines: string[] = [];
      for (const pool of dev.dhcpServer.pools.values()) {
        if (pool.network && pool.prefix) {
          srvLines.push(
            `dhcp pool ${pool.name} ${pool.network} ${prefixToMask(pool.prefix)}${pool.defaultRouter ? ` ${pool.defaultRouter}` : pool.dns ? ' -' : ''}${pool.dns ? ` ${pool.dns}` : ''}`,
          );
        }
      }
      if (dev.dhcpEnabled && srvLines.length === 0) srvLines.push('dhcp on');
      if (!dev.dhcpEnabled && srvLines.length) srvLines.push('dhcp off');
      for (const [lo, hi] of dev.dhcpServer.excluded) srvLines.push(`dhcp exclude ${lo} ${hi}`);
      for (const [u, p] of dev.fileUsers.entries()) srvLines.push(`adduser ${u} ${p}`);
      for (const [ip, cl] of dev.aaa.clients.entries()) srvLines.push(`aaa client add ${ip} ${cl.key}`);
      for (const u of dev.aaa.users.values()) srvLines.push(`aaa user add ${u.name} ${u.password} privilege ${u.privilege}`);
      if (srvLines.length > 0) spec.config = srvLines.join('\n');
    } else if (dev instanceof WirelessController) {
      spec.config = new WlcShell(dev).config({ forLabReplay: true }).join('\n');
    } else if (dev instanceof IosDevice) {
      const physical = dev.interfaces.filter((i) => i.kind === 'physical').length;
      const defaultPorts = dev.kind === 'switch' ? 8 : dev.kind === 'router' ? 3 : dev.kind === 'firewall' ? 8 : physical;
      const modules = dev.interfaces.flatMap(i => i.transceiver ? [[i.name, i.transceiver.fiber] as const] : []);
      if (modules.length) spec.optics = Object.fromEntries(modules);
      if (physical !== defaultPorts) spec.ports = physical;
      spec.config = extractReplayableIosConfig(dev);
    }
    devices.push(spec);
  }

  const links: LabDefinition['topology']['links'] = [];
  for (const link of params.topology.links) {
    const ends = [`${link.a.device.hostname} ${shortName(link.a.name)}`, `${link.b.device.hostname} ${shortName(link.b.name)}`] as const;
    links.push(link.conditions ? [...ends, link.cable, { ...link.conditions }] : [...ends, link.cable]);
  }

  const safeObjectives: Objective[] =
    params.objectives.length > 0
      ? params.objectives
      : devices.length > 0
        ? [
            {
              text: `Thiết bị ${devices[0]!.hostname} giữ đúng tên định danh (${devices[0]!.hostname})`,
              check: { type: 'hostname', device: devices[0]!.hostname, name: devices[0]!.hostname } as Check,
            },
          ]
        : [];

  return {
    id: params.id,
    title: params.title.trim(),
    domain: params.domain,
    blueprint: [params.domain],
    difficulty: params.difficulty,
    kind: params.kind,
    summary: params.summary.trim() || params.title.trim(),
    briefing: params.briefing.trim() || params.summary.trim() || params.title.trim(),
    topology: { devices, links },
    objectives: safeObjectives,
    solution: {},
  };
}

interface CustomContentState {
  customLabs: StoredCustomLab[];
  hiddenBuiltinLabIds: string[];
  adminQuestions: ImportQuestionItem[];
  deletedQuestionIds: string[];
  localUsers: ManagedUserRecord[];

  saveCustomLab: (lab: StoredCustomLab) => void;
  deleteCustomLab: (id: string) => void;
  toggleCustomLabPublished: (id: string) => void;
  toggleBuiltinLabHidden: (id: string) => void;

  upsertAdminQuestion: (q: ImportQuestionItem) => void;
  bulkAddAdminQuestions: (items: ImportQuestionItem[]) => number;
  deleteQuestion: (externalId: string) => void;

  upsertLocalUser: (u: ManagedUserRecord) => void;
  deleteLocalUser: (id: string) => void;
}

export const useCustomContent = create<CustomContentState>((set, get) => ({
  customLabs: loadJson<StoredCustomLab[]>(CUSTOM_LABS_KEY, []),
  hiddenBuiltinLabIds: loadJson<string[]>(HIDDEN_BUILTIN_LABS_KEY, []),
  adminQuestions: loadJson<ImportQuestionItem[]>(ADMIN_QUESTIONS_KEY, []),
  deletedQuestionIds: loadJson<string[]>(DELETED_QUESTIONS_KEY, []),
  localUsers: loadJson<ManagedUserRecord[]>(LOCAL_USERS_KEY, DEFAULT_LOCAL_USERS).filter((u) => !isLegacySeedUser(u)),

  saveCustomLab: (lab) => {
    const next = [...get().customLabs.filter((l) => l.id !== lab.id), lab];
    saveJson(CUSTOM_LABS_KEY, next);
    set({ customLabs: next });
  },

  deleteCustomLab: (id) => {
    const next = get().customLabs.filter((l) => l.id !== id);
    saveJson(CUSTOM_LABS_KEY, next);
    set({ customLabs: next });
  },

  toggleCustomLabPublished: (id) => {
    const next = get().customLabs.map((l) =>
      l.id === id ? { ...l, published: !l.published, updatedAt: new Date().toISOString() } : l,
    );
    saveJson(CUSTOM_LABS_KEY, next);
    set({ customLabs: next });
  },

  toggleBuiltinLabHidden: (id) => {
    const cur = get().hiddenBuiltinLabIds;
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    saveJson(HIDDEN_BUILTIN_LABS_KEY, next);
    set({ hiddenBuiltinLabIds: next });
  },

  upsertAdminQuestion: (q) => {
    const next = [q, ...get().adminQuestions.filter((x) => x.externalId !== q.externalId)];
    const del = get().deletedQuestionIds.filter((id) => id !== q.externalId);
    saveJson(ADMIN_QUESTIONS_KEY, next);
    saveJson(DELETED_QUESTIONS_KEY, del);
    set({ adminQuestions: next, deletedQuestionIds: del });
  },

  bulkAddAdminQuestions: (items) => {
    const existing = new Set(get().adminQuestions.map((x) => x.externalId));
    const added = items.filter((it) => !existing.has(it.externalId));
    if (added.length === 0) return 0;
    const next = [...added, ...get().adminQuestions];
    saveJson(ADMIN_QUESTIONS_KEY, next);
    set({ adminQuestions: next });
    return added.length;
  },

  deleteQuestion: (externalId) => {
    const nextAdmin = get().adminQuestions.filter((x) => x.externalId !== externalId);
    const nextDel = [...new Set([...get().deletedQuestionIds, externalId])];
    saveJson(ADMIN_QUESTIONS_KEY, nextAdmin);
    saveJson(DELETED_QUESTIONS_KEY, nextDel);
    set({ adminQuestions: nextAdmin, deletedQuestionIds: nextDel });
  },

  upsertLocalUser: (u) => {
    const next = [...get().localUsers.filter((x) => x.id !== u.id), u];
    saveJson(LOCAL_USERS_KEY, next);
    set({ localUsers: next });
  },

  deleteLocalUser: (id) => {
    const next = get().localUsers.filter((x) => x.id !== id);
    saveJson(LOCAL_USERS_KEY, next);
    set({ localUsers: next });
  },
}));

/** Resolves ANY lab — built-in 84 CCNA labs OR Admin-published labs OR Personal Custom labs! */
export function findAnyLab(labId: string): LabDefinition | undefined {
  const builtin = findLab(labId);
  if (builtin) return builtin;
  return useCustomContent.getState().customLabs.find((l) => l.id === labId)?.definition;
}

/** Returns all active system labs (built-in minus hidden + Admin-published custom labs). */
export function getAllPublicLabs(): LabDefinition[] {
  const { customLabs, hiddenBuiltinLabIds } = useCustomContent.getState();
  const hidden = new Set(hiddenBuiltinLabIds);
  const builtinVisible = LABS.filter((l) => !hidden.has(l.id));
  const adminPublished = customLabs.filter((l) => l.scope === 'admin' && l.published).map((l) => l.definition);
  return [...adminPublished, ...builtinVisible];
}
