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
  layer: 'L1-Physical' | 'L2-Switching' | 'L3-Routing' | 'Objective';
  device?: string;
  message: string;
}

/**
 * Deterministic, machine-readable Network Context File generated live whenever topology,
 * cables, rack state, or device CLI configurations change. Replaces expensive/imprecise
 * screenshot parsing with 100% factual ground truth from `@ccna-sim/engine`.
 */
export interface NetworkContextFile {
  schemaVersion: 'academy-ai-context/v1';
  source: 'datacenter' | 'guided-lab' | 'sandbox';
  generatedAtIso: string;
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
    estimatedTokens: number;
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

export interface LessonContextPayload {
  lessonId: string;
  title: string;
  domainTag: string;
  summary: string;
  objectives: string[];
  cliExamples?: string[];
}

export type AiActiveContext =
  | { kind: 'lab'; file: NetworkContextFile }
  | { kind: 'question'; question: QuestionContextPayload }
  | { kind: 'lesson'; lesson: LessonContextPayload }
  | { kind: 'general'; view: string };

/** Rough, conservative token estimator (works well across Vietnamese + English + CLI configs). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3.6);
}

/**
 * Strips boilerplate lines and redacts credential secrets from IOS running-config
 * so the AI context file stays compact, fast, and safe.
 */
export function compactRunningConfig(raw: string): string {
  const lines = raw
    .split('\n')
    .map((l) =>
      l
        .replace(/(\b(?:enable\s+secret|secret|password)\s+(?:\d+\s+)?)(\S+)/gi, '$1[REDACTED]')
        .replace(/(\bkey\s+\d+\s+md5\s+(?:\d+\s+)?|\bkey-string\s+(?:\d+\s+)?|\bcommunity\s+)(\S+)/gi, '$1[REDACTED]')
        .replace(/(\bkey\s+)(?!\d+ md5 )(\S+)/gi, '$1[REDACTED]'),
    )
    .filter((l) => {
      const t = l.trim();
      if (!t || t === '!') return false;
      if (t.startsWith('Building configuration')) return false;
      if (t.startsWith('Current configuration')) return false;
      if (t.startsWith('version ')) return false;
      if (t.startsWith('no service ')) return false;
      if (t === 'end') return false;
      return true;
    });
  return lines.join('\n');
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
  objectives: AiObjectiveContext[],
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
          severity: 'error',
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

  for (const obj of objectives) {
    if (obj.status === 'fail') {
      findings.push({
        severity: 'error',
        layer: 'Objective',
        message: `Failed objective "${obj.title}": ${obj.observed ?? 'requirement not yet met'}.`,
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

  const autoFindings = collectAutoFindings(devices, links, patchPaths, objectives);
  const passedObjectives = objectives.filter((o) => o.status === 'pass').length;

  const file: NetworkContextFile = {
    schemaVersion: 'academy-ai-context/v1',
    source: 'datacenter',
    generatedAtIso: new Date().toISOString(),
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
      estimatedTokens: 0,
    },
  };
  file.stats.estimatedTokens = estimateTokens(formatNetworkContextMarkdown(file));
  return file;
}

/**
 * Compiles a live Network Context File from the upstream 2D Sandbox or any of the 84 Guided CCNA Labs.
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

  const autoFindings = collectAutoFindings(devices, links, undefined, objectives);
  const passedObjectives = objectives.filter((o) => o.status === 'pass').length;

  const file: NetworkContextFile = {
    schemaVersion: 'academy-ai-context/v1',
    source: run ? 'guided-lab' : 'sandbox',
    generatedAtIso: new Date().toISOString(),
    revision: options.revision,
    labId: run?.lab.id,
    labTitle: run ? run.lab.title : '2D Network Sandbox Topology',
    domain: run?.lab.domain,
    blueprint: run?.lab.blueprint,
    briefing: run?.lab.briefing,
    addressingTable: run?.lab.addressing?.map((row) => ({
      device: row.device,
      iface: row.interface,
      address: row.address,
      gateway: row.gateway,
      note: row.note,
    })),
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
      estimatedTokens: 0,
    },
  };
  file.stats.estimatedTokens = estimateTokens(formatNetworkContextMarkdown(file));
  return file;
}

/**
 * Formats the Network Context File into a compact, ultra-structured Markdown manifest
 * designed for high-speed, low-token, zero-hallucination LLM consumption.
 */
export function formatNetworkContextMarkdown(file: NetworkContextFile): string {
  const out: string[] = [];
  out.push(`# AI NETWORK CONTEXT FILE (${file.schemaVersion})`);
  out.push(`- Source: ${file.source} | Revision: ${file.revision} | Title: ${file.labTitle}`);
  if (file.domain || file.blueprint?.length) {
    out.push(`- Blueprint: Domain ${file.domain ?? 'N/A'} (${(file.blueprint ?? []).join(', ')})`);
  }
  if (file.briefing) {
    out.push(`\n## Lab Briefing\n${file.briefing.slice(0, 1200)}`);
  }

  if (file.addressingTable && file.addressingTable.length > 0) {
    out.push('\n## Target Addressing Table');
    out.push('| Device | Interface | Address | Gateway | Note |');
    out.push('|---|---|---|---|---|');
    for (const row of file.addressingTable) {
      out.push(`| ${row.device} | ${row.iface} | ${row.address} | ${row.gateway ?? '-'} | ${row.note ?? ''} |`);
    }
  }

  if (file.objectives.length > 0) {
    out.push(`\n## Lab Objectives (${file.stats.passedObjectives}/${file.stats.totalObjectives} passed)`);
    for (const o of file.objectives) {
      const icon = o.status === 'pass' ? '[PASS]' : o.status === 'fail' ? '[FAIL]' : '[UNTESTED]';
      out.push(`- ${icon} ${o.title}${o.observed ? ` — Observed: ${o.observed}` : ''}`);
    }
  }

  if (file.autoFindings.length > 0) {
    out.push('\n## Pre-Computed Engine Diagnostics (100% Ground Truth)');
    for (const f of file.autoFindings) {
      out.push(`- [${f.severity.toUpperCase()}][${f.layer}] ${f.message}`);
    }
  }

  if (file.racks && file.racks.length > 0) {
    out.push('\n## Physical Racks');
    for (const r of file.racks) {
      out.push(`- ${r.name} (${r.totalU}U, mounted: ${r.mountedCount})`);
    }
  }

  out.push('\n## Active Links / Cabling');
  if (file.links.length === 0) {
    out.push('- (No active logical links connected yet)');
  } else {
    for (const l of file.links) {
      const via = l.viaPatchPanel ? ' [via Patch Panel]' : '';
      const state = l.linkUp ? 'UP' : 'DOWN';
      out.push(`- ${l.from} <--(${l.cableType}, ${state}${via})--> ${l.to}${l.issue ? ` ! ${l.issue}` : ''}`);
    }
  }

  if (file.patchPaths && file.patchPaths.length > 0) {
    out.push('\n## Resolved Patch Panel Paths');
    for (const p of file.patchPaths) {
      out.push(`- [${p.status.toUpperCase()}] ${p.hops.join(' → ')}${p.issue ? ` (${p.issue})` : ''}`);
    }
  }

  out.push('\n## Devices & Live Configurations');
  for (const d of file.devices) {
    const loc = d.rackLocation ? ` @ ${d.rackLocation}` : '';
    const pwr = d.powered ? 'PWR:ON' : `PWR:OFF (${d.powerSource ?? 'no-power'})`;
    out.push(`\n### ${d.hostname} (${d.kind}${d.profileId ? ` / ${d.profileId}` : ''}${loc}, ${pwr})`);
    if (d.interfaces.length > 0) {
      for (const i of d.interfaces) {
        const ipPart = i.ip ? ` ip=${i.ip}` : '';
        const v6Part = i.ipv6?.length ? ` ipv6=${i.ipv6.join(',')}` : '';
        const swPart =
          i.switchMode === 'trunk'
            ? ` trunk(native=${i.nativeVlan},allowed=${i.trunkAllowed})`
            : i.switchMode === 'access'
              ? ` access(vlan=${i.accessVlan})`
              : '';
        const peerPart = i.peer ? ` peer=${i.peer}` : '';
        const errPart = i.errDisabled ? ` ERR-DISABLED:${i.errDisabled}` : '';
        out.push(`- ${i.name}: ${i.status}/${i.protocol}${ipPart}${v6Part}${swPart}${peerPart}${errPart}`);
      }
    }
    if (d.vlans && d.vlans.length > 0) {
      out.push(`- VLAN DB: ${d.vlans.map((v) => `${v.id}(${v.name}${v.ports.length ? ':' + v.ports.join(',') : ''})`).join('; ')}`);
    }
    if (d.defaultGateway || d.dhcpClient || d.dnsServer) {
      out.push(
        `- Host Net: gw=${d.defaultGateway ?? 'unset'}, dhcp=${Boolean(d.dhcpClient)}, dns=${d.dnsServer ?? 'unset'}`,
      );
    }
    if (d.routes && d.routes.length > 0) {
      out.push(
        `- Routes: ${d.routes.map((r) => `${r.code} ${r.destination}${r.nextHop ? ` via ${r.nextHop}` : ''}${r.iface ? ` (${r.iface})` : ''}`).join(' | ')}`,
      );
    }
    if (d.runningConfig) {
      out.push('```ios');
      out.push(d.runningConfig);
      out.push('```');
    }
  }

  if (file.recentCaptures.length > 0) {
    out.push('\n## Recent Packet Captures');
    for (const c of file.recentCaptures.slice(-10)) {
      out.push(`- #${c.no} ${c.from} → ${c.to} [${c.protocol}] ${c.info}`);
    }
  }

  return out.join('\n');
}

export function serializeContextFileJson(file: NetworkContextFile): string {
  return JSON.stringify(file, null, 2);
}
