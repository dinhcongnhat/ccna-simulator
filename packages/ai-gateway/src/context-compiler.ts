import {
  IosDevice,
  IpDevice,
  Pc,
  Router,
  Switch,
  cableWorks,
  correctCable,
  interfaceStatus,
  runningConfig,
  summarize,
  type Device,
  type Interface,
  type LabRun,
  type ObjectiveResult,
  type Topology,
} from '@ccna-sim/engine';
import type { LabGradeReport, SessionProjection } from '@ccna-sim/contracts';
import type { LabSessionRuntime } from '@ccna-sim/lab-runtime';
import { networkFindings } from './findings';

export interface AiInterfaceSummary {
  name: string;
  kind: string;
  adminUp: boolean;
  operUp: boolean;
  status: string;
  protocol: string;
  ip?: string;
  ipv6?: string[];
  switchMode?: string;
  accessVlan?: number;
  nativeVlan?: number;
  trunkAllowed?: string;
  channelGroup?: number;
  errDisabled?: string;
  peer?: string;
}

export interface AiRouteSummary {
  code: string;
  destination: string;
  nextHop?: string;
  iface?: string;
  ad: number;
  metric: number;
}

export interface AiDeviceContext {
  id: string;
  hostname: string;
  kind: string;
  profileId?: string;
  rackLocation?: string;
  powered: boolean;
  powerSource?: string;
  consoleConnected?: boolean;
  interfaces: AiInterfaceSummary[];
  vlans?: { id: number; name: string; ports: string[] }[];
  l3RoutingEnabled?: boolean;
  routes?: AiRouteSummary[];
  defaultGateway?: string;
  dhcpClient?: boolean;
  dnsServer?: string;
  runningConfig?: string;
}

export interface AiLinkContext {
  id: string;
  from: string;
  to: string;
  cableType: string;
  working: boolean;
  linkUp: boolean;
  viaPatchPanel?: boolean;
  issue?: string;
}

export interface AiPatchPathContext {
  id: string;
  status: 'complete' | 'incomplete' | 'invalid';
  hops: string[];
  issue?: string;
}

export interface AiObjectiveContext {
  id: string;
  title: string;
  status: 'pass' | 'fail' | 'untested';
  observed?: string;
  hint?: string;
  /** What the objective checks, to see which devices it is about. */
  about?: string;
}

export interface AiCaptureSample {
  no: number;
  from: string;
  to: string;
  protocol: string;
  info: string;
}

export interface AiAutoFinding {
  severity: 'error' | 'warning' | 'info';
  layer: 'L1-Physical' | 'L2-Switching' | 'L3-Routing';
  device?: string;
  message: string;
}

/** A network as Nori reads it, made from the state of the engine at the moment of the question. */
export interface NetworkContextFile {
  source: 'datacenter' | 'guided-lab' | 'sandbox';
  revision: number;
  labId?: string;
  labTitle: string;
  domain?: string;
  blueprint?: string[];
  briefing?: string;
  addressingTable?: { device: string; iface: string; address: string; gateway?: string; note?: string }[];
  racks?: { id: string; name: string; totalU: number; mountedCount: number }[];
  devices: AiDeviceContext[];
  links: AiLinkContext[];
  patchPaths?: AiPatchPathContext[];
  objectives: AiObjectiveContext[];
  recentCaptures: AiCaptureSample[];
  autoFindings: AiAutoFinding[];
  stats: {
    deviceCount: number;
    activeLinkCount: number;
    passedObjectives: number;
    totalObjectives: number;
  };
}

export interface QuestionContextPayload {
  source: 'question-bank' | 'exam-review' | 'lab-quiz' | 'pbq';
  questionId: string;
  type: string;
  domainTag: string;
  difficulty?: string;
  stem: string;
  cliExhibit?: string;
  topologySummary?: string;
  choices?: { id: string; text: string }[];
  matchingPairs?: { left: string; right: string }[];
  orderedItems?: string[];
  userSelectionSummary?: string;
  isChecked: boolean;
  isCorrect?: boolean;
  /** Included ONLY when `isChecked === true` (Practice checked or Post-Exam Review). Never sent during live exams. */
  correctAnswerSummary?: string;
  officialExplanation?: string;
  relatedLabs?: string[];
}

/** Hides passwords and keys in IOS lines, typed or shown. */
export function hideSecrets(text: string): string {
  return text
    .replace(/(\b(?:enable[ \t]+secret|secret|password)[ \t]+(?:\d+[ \t]+)?)(\S+)/gi, '$1[REDACTED]')
    .replace(/(\bkey[ \t]+\d+[ \t]+md5[ \t]+(?:\d+[ \t]+)?|\bmessage-digest-key[ \t]+\d+[ \t]+md5[ \t]+(?:\d+[ \t]+)?|\bauthentication-key[ \t]+(?:\d+[ \t]+)?|\bpre-shared-key[ \t]+(?:local[ \t]+|remote[ \t]+)?|\bkey-string[ \t]+(?:\d+[ \t]+)?|\bcommunity[ \t]+)(\S+)/gi, '$1[REDACTED]')
    .replace(/(^|\n)([ \t]*key[ \t]+)(?!\d+[ \t]*(?:\r?\n|$)|chain\b)(\S+)/gi, '$1$2[REDACTED]');
}

/** A running-config without the lines every device has, and without secrets. */
export function compactRunningConfig(raw: string): string {
  return hideSecrets(raw)
    .split('\n')
    .filter((l) => {
      const t = l.trim();
      return t && t !== '!' && t !== 'end' && !/^(Building configuration|Current configuration|version |no service )/.test(t);
    })
    .join('\n');
}

function summarizeInterface(iface: Interface): AiInterfaceSummary {
  const st = interfaceStatus(iface);
  const peer = iface.link
    ? iface.link.a === iface
      ? `${iface.link.b.device.hostname}:${iface.link.b.name}`
      : `${iface.link.a.device.hostname}:${iface.link.a.name}`
    : undefined;
  const ipv6List = iface.ipv6?.addresses.map((a) => `${a.address}/${a.prefix}`);
  return {
    name: iface.name,
    kind: iface.kind,
    adminUp: iface.adminUp,
    operUp: iface.isUp,
    status: st.status,
    protocol: st.protocol,
    ip: iface.ip ? `${iface.ip.address}/${iface.ip.prefix}` : undefined,
    ipv6: ipv6List && ipv6List.length > 0 ? ipv6List : undefined,
    switchMode: iface.device instanceof Switch && iface.kind === 'physical' ? iface.mode : undefined,
    accessVlan: iface.device instanceof Switch && iface.mode === 'access' ? iface.accessVlan : undefined,
    nativeVlan: iface.device instanceof Switch && iface.mode === 'trunk' ? iface.nativeVlan : undefined,
    trunkAllowed:
      iface.device instanceof Switch && iface.mode === 'trunk'
        ? iface.allowedVlans === 'all'
          ? 'all'
          : [...iface.allowedVlans].sort((a, b) => a - b).join(',')
        : undefined,
    channelGroup: iface.channelGroup?.id,
    errDisabled: iface.errDisabled,
    peer,
  };
}

function buildDeviceContextFromEngine(
  dev: Device,
  physicalMeta?: {
    profileId?: string;
    rackLocation?: string;
    powered?: boolean;
    powerSource?: string;
    consoleConnected?: boolean;
  },
): AiDeviceContext {
  // Keep physical interfaces that are cabled OR configured (IP/VLAN/shut/subinterface/SVI) so 24-port switches stay compact!
  const relevantIfaces = dev.interfaces.filter((i) => {
    if (i.kind !== 'physical') return true;
    if (i.link || i.ip || (i.ipv6 && i.ipv6.addresses.length > 0) || i.errDisabled || i.channelGroup) return true;
    if (dev instanceof Router) return true; // Routers and firewalls have few ports — include all
    if (dev instanceof Switch && (i.mode !== 'access' || i.accessVlan !== 1 || !i.adminUp)) return true;
    if (dev instanceof Pc) return true;
    return false;
  });

  const ctx: AiDeviceContext = {
    id: dev.id,
    hostname: dev.hostname,
    kind: dev.kind,
    profileId: physicalMeta?.profileId,
    rackLocation: physicalMeta?.rackLocation,
    powered: physicalMeta?.powered ?? dev.powered,
    powerSource: physicalMeta?.powerSource,
    consoleConnected: physicalMeta?.consoleConnected,
    interfaces: relevantIfaces.map(summarizeInterface),
  };

  if (dev instanceof Switch) {
    ctx.l3RoutingEnabled = dev.ipRouting;
    ctx.vlans = [...dev.vlans.entries()]
      .sort(([a], [b]) => a - b)
      .map(([id, name]) => ({
        id,
        name,
        ports: dev.ports
          .filter((p) => p.mode === 'access' && p.accessVlan === id && (p.link || id !== 1))
          .map((p) => p.name),
      }));
  }

  if (dev instanceof IpDevice) {
    const rt = dev.routingTable();
    if (rt.length > 0) {
      ctx.routes = rt.slice(0, 24).map((r) => ({
        code: r.code + (r.prefix === 0 && r.code !== 'C' && r.code !== 'L' ? '*' : ''),
        destination: `${r.network}/${r.prefix}`,
        nextHop: r.nextHop,
        iface: r.iface?.name,
        ad: r.ad,
        metric: r.metric,
      }));
    }
    if (dev.defaultGateway) {
      ctx.defaultGateway = dev.defaultGateway;
    }
  }

  if (dev instanceof Pc) {
    ctx.dhcpClient = dev.dhcp;
    ctx.dnsServer = dev.dnsServer;
  }

  if (dev instanceof IosDevice) {
    ctx.runningConfig = compactRunningConfig(runningConfig(dev));
  }

  return ctx;
}

function collectAutoFindings(
  devices: AiDeviceContext[],
  links: AiLinkContext[],
  patchPaths: AiPatchPathContext[] | undefined,
): AiAutoFinding[] {
  const findings: AiAutoFinding[] = [];

  for (const d of devices) {
    if (!d.powered) {
      findings.push({
        severity: 'error',
        layer: 'L1-Physical',
        device: d.hostname,
        message: `${d.hostname} is currently POWERED OFF (${d.powerSource ?? 'no power'}). Check PDU outlet / PSU power cord.`,
      });
      continue;
    }
    for (const iface of d.interfaces) {
      if (iface.peer && !iface.adminUp) {
        findings.push({
          severity: 'error',
          layer: 'L1-Physical',
          device: d.hostname,
          message: `${d.hostname} ${iface.name} is cabled to ${iface.peer} but is administratively down (needs 'no shutdown').`,
        });
      } else if (iface.peer && iface.errDisabled) {
        findings.push({
          severity: 'warning',
          layer: 'L2-Switching',
          device: d.hostname,
          message: `${d.hostname} ${iface.name} is err-disabled (${iface.errDisabled}).`,
        });
      } else if (iface.peer && iface.adminUp && !iface.operUp) {
        findings.push({
          severity: 'warning',
          layer: 'L1-Physical',
          device: d.hostname,
          message: `${d.hostname} ${iface.name} is admin-up and cabled to ${iface.peer} but line protocol is down (check peer interface / cable type / power).`,
        });
      }
    }
    if (d.kind === 'pc') {
      const nic = d.interfaces[0];
      if (nic && nic.peer && !nic.ip && !d.dhcpClient) {
        findings.push({
          severity: 'warning',
          layer: 'L3-Routing',
          device: d.hostname,
          message: `${d.hostname} has a connected NIC (${nic.name}) but no IPv4 address configured.`,
        });
      } else if (nic?.ip && !d.defaultGateway) {
        findings.push({
          severity: 'info',
          layer: 'L3-Routing',
          device: d.hostname,
          message: `${d.hostname} (${nic.ip}) has no default gateway configured (cannot reach remote subnets/VLANs).`,
        });
      }
    }
  }

  for (const l of links) {
    if (!l.working) {
      findings.push({
        severity: 'error',
        layer: 'L1-Physical',
        message: `Cable mismatch on link ${l.from} ↔ ${l.to}: ${l.issue ?? `cable '${l.cableType}' does not match pinout with Auto-MDIX disabled.`}`,
      });
    }
  }

  for (const p of patchPaths ?? []) {
    if (p.status !== 'complete') {
      findings.push({
        severity: 'error',
        layer: 'L1-Physical',
        message: `Patch Panel path ${p.status.toUpperCase()}: ${p.hops.join(' → ')}${p.issue ? ` (${p.issue})` : ''}.`,
      });
    }
  }

  return findings;
}

/**
 * Compiles a live Network Context File from the Data Center 3D/2D Studio (`LabSessionRuntime`).
 */
export function compileDataCenterContextFile(
  runtime: LabSessionRuntime,
  projection: SessionProjection,
  gradeReport: LabGradeReport | null,
): NetworkContextFile {
  const racks = projection.racks.map((r) => ({
    id: r.id,
    name: r.label,
    totalU: r.units,
    mountedCount: projection.devices.filter((d) => d.placement?.rackId === r.id).length,
  }));

  const devices: AiDeviceContext[] = [];
  for (const pd of projection.devices) {
    const rack = pd.placement?.rackId ? projection.racks.find((r) => r.id === pd.placement?.rackId) : undefined;
    const rackLocation =
      rack && pd.placement?.startU ? `${rack.label} U${pd.placement.startU} (${pd.placement.mountFace})` : 'Workbench / Unmounted';
    const engDev = runtime.engineAdapter.getEngineDevice(pd.id);
    if (engDev) {
      devices.push(
        buildDeviceContextFromEngine(engDev, {
          profileId: pd.profileId,
          rackLocation,
          powered: pd.powered,
          powerSource: pd.powerSourceSummary,
          consoleConnected: pd.consoleConnected,
        }),
      );
    } else {
      // Passive infrastructure (Patch Panel, PDU, Cable Manager) — include concise physical summary
      const cabledPorts = pd.ports.filter((p) => p.cabled).map((p) => ({
        name: p.label,
        kind: p.role,
        adminUp: pd.powered,
        operUp: p.operUp,
        status: p.statusLabel,
        protocol: p.operUp ? 'up' : 'down',
      }));
      devices.push({
        id: pd.id,
        hostname: pd.hostname,
        kind: pd.category,
        profileId: pd.profileId,
        rackLocation,
        powered: pd.powered,
        powerSource: pd.powerSourceSummary,
        interfaces: cabledPorts,
      });
    }
  }

  const hostById = new Map(projection.devices.map((d) => [d.id, d.hostname]));
  const links: AiLinkContext[] = projection.logicalLinks.map((l) => ({
    id: l.pathId,
    from: `${hostById.get(l.sourceDeviceId) ?? l.sourceDeviceId}:${l.sourceNativeName}`,
    to: `${hostById.get(l.targetDeviceId) ?? l.targetDeviceId}:${l.targetNativeName}`,
    cableType: l.cable,
    working: true,
    linkUp: l.up,
    viaPatchPanel: l.viaPatchPanels.length > 0,
  }));

  const patchPaths: AiPatchPathContext[] = projection.resolvedPaths.map((p) => ({
    id: p.pathId,
    status: p.status,
    hops: p.hops,
    issue: p.diagnostic?.message,
  }));

  const objectives: AiObjectiveContext[] =
    gradeReport?.results.map((r) => ({
      id: r.objectiveId,
      title: r.title,
      status: r.status === 'pass' ? 'pass' : 'fail',
      observed: r.observed,
      hint: r.hint,
    })) ??
    runtime.currentObjectives.map((o) => ({
      id: o.id,
      title: o.title ?? o.titleVi ?? o.id,
      status: 'untested',
      hint: o.hint,
    }));

  const recentCaptures: AiCaptureSample[] = projection.traces.slice(-15).map((tr) => ({
    no: tr.no,
    from: tr.from,
    to: tr.to,
    protocol: tr.protocol,
    info: tr.summary,
  }));

  const autoFindings = [...collectAutoFindings(devices, links, patchPaths), ...networkFindings(runtime.engineAdapter.topology)];
  const passedObjectives = objectives.filter((o) => o.status === 'pass').length;

  const file: NetworkContextFile = {
    source: 'datacenter',
    revision: projection.revision,
    labId: runtime.templateId ?? runtime.sessionId,
    labTitle: runtime.title,
    racks,
    devices,
    links,
    patchPaths,
    objectives,
    recentCaptures,
    autoFindings,
    stats: {
      deviceCount: devices.length,
      activeLinkCount: links.length,
      passedObjectives,
      totalObjectives: objectives.length,
    },
  };
  return file;
}

/**
 * Compiles a live Network Context File of the sandbox, a graded lab or a lab of one's own.
 */
export function compileTopologyContextFile(
  topology: Topology,
  options: {
    revision: number;
    run?: LabRun;
    results?: ObjectiveResult[];
  },
): NetworkContextFile {
  const { run, results } = options;
  const addressingTable = run?.lab.addressing?.map((row) => ({
    device: row.device,
    iface: row.interface,
    address: row.address,
    gateway: row.gateway,
    note: row.note,
  }));
  const devices: AiDeviceContext[] = [...topology.devices.values()].map((d) =>
    buildDeviceContextFromEngine(d),
  );

  const links: AiLinkContext[] = topology.links.map((l) => {
    const working = cableWorks(l);
    const expected = correctCable(l.a, l.b);
    return {
      id: l.id,
      from: `${l.a.device.hostname}:${l.a.name}`,
      to: `${l.b.device.hostname}:${l.b.name}`,
      cableType: l.cable,
      working,
      linkUp: working && l.a.isUp && l.b.isUp,
      issue: working ? undefined : `Expected '${expected}' cable (currently '${l.cable}' with Auto-MDIX off).`,
    };
  });

  const objectives: AiObjectiveContext[] = (results ?? []).map((r, idx) => ({
    id: `obj-${idx + 1}`,
    title: r.objective.text,
    status: r.status,
    observed: r.detail,
    hint: r.objective.hint,
    about: JSON.stringify(r.objective.check),
  }));

  const recentCaptures: AiCaptureSample[] = topology.trace.slice(-15).map((entry) => {
    const s = summarize(entry.frame);
    return {
      no: entry.no,
      from: entry.from,
      to: entry.to,
      protocol: s.protocol,
      info: s.info,
    };
  });

  const autoFindings = [...collectAutoFindings(devices, links, undefined), ...networkFindings(topology, addressingTable)];
  const passedObjectives = objectives.filter((o) => o.status === 'pass').length;

  const file: NetworkContextFile = {
    source: run ? 'guided-lab' : 'sandbox',
    revision: options.revision,
    labId: run?.lab.id,
    labTitle: run ? run.lab.title : 'Sandbox',
    domain: run?.lab.domain,
    blueprint: run?.lab.blueprint,
    briefing: run?.lab.briefing,
    addressingTable,
    devices,
    links,
    objectives,
    recentCaptures,
    autoFindings,
    stats: {
      deviceCount: devices.length,
      activeLinkCount: links.length,
      passedObjectives,
      totalObjectives: objectives.length,
    },
  };
  return file;
}

const LAYER: Record<AiAutoFinding['layer'], string> = { 'L1-Physical': 'L1', 'L2-Switching': 'L2', 'L3-Routing': 'L3' };

function deviceText(d: AiDeviceContext): string {
  const out = [`### ${d.hostname} (${d.kind}${d.rackLocation ? `, ${d.rackLocation}` : ''}${d.powered ? '' : ', POWERED OFF'})`];
  for (const i of d.interfaces) {
    const sw = i.switchMode === 'trunk' ? ` trunk native=${i.nativeVlan} allowed=${i.trunkAllowed}` : i.switchMode === 'access' ? ` access vlan=${i.accessVlan}` : '';
    out.push(`- ${i.name}: ${i.status}/${i.protocol}${i.ip ? ` ip=${i.ip}` : ''}${i.ipv6?.length ? ` ipv6=${i.ipv6.join(',')}` : ''}${sw}${i.channelGroup ? ` channel-group=${i.channelGroup}` : ''}${i.peer ? ` to=${i.peer}` : ''}${i.errDisabled ? ` err-disabled(${i.errDisabled})` : ''}`);
  }
  if (d.vlans?.length) out.push(`- VLANs: ${d.vlans.filter((v) => v.id < 1002 || v.id > 1005).map((v) => `${v.id} ${v.name}`).join('; ')}`);
  if (d.kind === 'pc' || d.kind === 'server') out.push(`- gateway=${d.defaultGateway ?? 'none'} dhcp=${d.dhcpClient ? 'yes' : 'no'}${d.dnsServer ? ` dns=${d.dnsServer}` : ''}`);
  if (d.routes?.length) out.push(`- Routes: ${d.routes.filter((r) => r.code !== 'L').map((r) => `${r.code} ${r.destination}${r.nextHop ? ` via ${r.nextHop}` : ''}${r.iface ? ` ${r.iface}` : ''}`).join(' | ')}`);
  if (d.runningConfig) out.push('running-config:', d.runningConfig);
  return out.join('\n');
}

export interface ScreenOptions {
  /** Characters; the server takes 24,000. */
  limit?: number;
  /** The device whose console is open. */
  selected?: string;
  /** The end of that console: what was typed and what came back. */
  console?: string;
  /** The model answer by device. Only the devices of failed objectives are shown. */
  solution?: Record<string, string>;
  /** What the workbench found by pinging on a copy of the network. */
  measured?: string;
  /** What the learner asks: devices named in it come first. */
  question?: string;
}

/**
 * The network as text for Nori: task, marks, findings, then the devices, those that matter first. What does
 * not fit is cut to one line for each device, so a large diagram still names all of them.
 */
export function networkScreen(file: NetworkContextFile, options: ScreenOptions = {}): string {
  const limit = options.limit ?? 22_000;
  const names = file.devices.map((d) => d.hostname);
  const failed = file.objectives.filter((o) => o.status === 'fail');
  const mentions = (text: string) => names.filter((n) => new RegExp(`(?<![\\w-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(text));
  const concerned = new Set(failed.flatMap((o) => mentions(`${o.about ?? ''} ${o.title} ${o.observed ?? ''}`)));

  const head: string[] = [`# ${file.labTitle}`];
  if (file.briefing) head.push(`\n## Task\n${file.briefing.slice(0, 2400)}`);
  if (file.objectives.length) {
    head.push(`\n## Objectives (${file.stats.passedObjectives}/${file.stats.totalObjectives} passed)`);
    for (const o of file.objectives) head.push(`- [${o.status === 'pass' ? 'PASS' : o.status === 'fail' ? 'FAILED' : 'NOT TESTED YET'}] ${o.title}${o.status === 'fail' && o.observed ? ` | grader: ${o.observed}` : ''}`);
  }
  if (options.measured) head.push(`\n## Measured (just now, on a copy of this network)\n${options.measured.slice(0, 6000)}`);
  if (file.autoFindings.length) {
    head.push('\n## Findings of the simulator');
    for (const f of file.autoFindings.slice(0, 30)) head.push(`- ${f.severity} ${LAYER[f.layer]}: ${f.message}`);
  }
  if (file.addressingTable?.length) {
    head.push('\n## Addressing table of the task');
    for (const r of file.addressingTable) head.push(`- ${r.device} ${r.iface}: ${r.address}${r.gateway ? ` gw ${r.gateway}` : ''}${r.note ? ` (${r.note})` : ''}`);
  }
  if (options.solution && failed.length) {
    // By the name the lab gives a device: the learner may have renamed it.
    const about = failed.map((o) => `${o.about ?? ''} ${o.title}`).join(' ');
    const lines = Object.entries(options.solution).filter(([name]) => about.includes(name)).map(([name, commands]) => `${name}:\n${commands.trim().split('\n').map((l) => l.trim()).join('\n')}`);
    if (lines.length) head.push(`\n## Reference solution (from the site; the devices of failed objectives)\n${hideSecrets(lines.join('\n')).slice(0, 4000)}`);
  }
  if (options.selected) head.push(`\n## Open console: ${options.selected}${options.console?.trim() ? `\n${hideSecrets(options.console.trim()).slice(-2500)}` : ''}`);
  head.push('\n## Cables');
  if (!file.links.length) head.push('- none');
  for (const l of file.links) head.push(`- ${l.from} - ${l.to} (${l.cableType}, ${l.linkUp ? 'up' : 'DOWN'}${l.viaPatchPanel ? ', through a patch panel' : ''})${l.issue ? ` ${l.issue}` : ''}`);
  for (const p of file.patchPaths ?? []) if (p.status !== 'complete') head.push(`- ${p.status} path: ${p.hops.join(' > ')}${p.issue ? ` (${p.issue})` : ''}`);

  let text = head.join('\n').slice(0, limit * 0.7);
  text += '\n\n## Devices, live';

  const score = new Map(names.map((n) => [n, 0]));
  const raise = (list: Iterable<string>, by: number) => {
    for (const n of list) score.set(n, (score.get(n) ?? 0) + by);
  };
  raise(mentions(options.question ?? ''), 8);
  raise(concerned, 6);
  raise(file.autoFindings.flatMap((f) => (f.device && f.severity !== 'info' ? [f.device] : [])).filter((n, i, all) => all.indexOf(n) === i), 3);
  if (options.selected) raise([options.selected], 2);
  const ordered = [...file.devices].sort((a, b) => score.get(b.hostname)! - score.get(a.hostname)!);
  const left: string[] = [];
  for (const d of ordered) {
    const full = `\n\n${deviceText(d)}`;
    // Room for one line about each device that is still to come.
    if (text.length + full.length < limit - 90 * ordered.length) text += full;
    else left.push(`- ${d.hostname} (${d.kind}${d.powered ? '' : ', off'}): ${d.interfaces.filter((i) => i.ip).map((i) => `${i.name} ${i.ip}`).join(', ') || 'no address'}`);
  }
  if (left.length) text += `\n\n## Other devices, in short\n${left.join('\n')}`;
  if (file.recentCaptures.length && text.length < limit - 1200) text += `\n\n## Last packets\n${file.recentCaptures.slice(-8).map((c) => `- ${c.from} > ${c.to} ${c.protocol} ${c.info}`).join('\n')}`;
  return text.slice(0, limit);
}

/** A question as text for Nori. The official answer is in it only once the learner has checked. */
export function questionScreen(q: QuestionContextPayload): string {
  const out = [`# Question (${q.type}${q.domainTag ? `, topic ${q.domainTag}` : ''})`, q.stem];
  if (q.cliExhibit) out.push(`\n## Exhibit\n${q.cliExhibit}`);
  if (q.topologySummary) out.push(`\n## Diagram\n${q.topologySummary}`);
  if (q.choices?.length) out.push('\n## Options', ...q.choices.map((c) => `${c.id.toUpperCase()}. ${c.text}`));
  if (q.matchingPairs?.length) out.push('\n## To match', `Left: ${q.matchingPairs.map((p) => p.left).join(' | ')}`, `Right: ${[...new Set(q.matchingPairs.map((p) => p.right))].sort().join(' | ')}`);
  if (q.orderedItems?.length) out.push('\n## To put in order', [...q.orderedItems].sort().join(' | '));
  out.push(`\nLearner's answer: ${q.userSelectionSummary || 'none yet'}`);
  if (q.isChecked) {
    if (q.isCorrect !== undefined) out.push(`Marked: ${q.isCorrect ? 'correct' : 'wrong'}`);
    if (q.correctAnswerSummary) out.push(`Official answer: ${q.correctAnswerSummary}`);
    if (q.officialExplanation) out.push(`Official explanation: ${q.officialExplanation}`);
  } else out.push('Not checked yet: the official answer is not shown.');
  return out.join('\n').slice(0, 22_000);
}
