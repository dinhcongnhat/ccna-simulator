import type {
  AnnotationSpec,
  CableMedia,
  CableSegment,
  CageType,
  ConnectorType,
  DeviceCategory,
  DevicePlacement,
  DomainError,
  Id,
  MountFace,
  OpticSpec,
  PassivePair,
  PortRef,
  PortRole,
  PowerMode,
  Rack,
  Vec3Mm,
  XY,
} from './physical';
import type { NormalizedObjectiveResult } from './grading';

/** Canonical LED visual + semantic state (never color-only: paired with label/status). */
export type PortLedState = 'off' | 'green' | 'amber' | 'gray';

export interface ProjectedPort {
  id: Id;
  label: string;
  /** Verified native CLI interface name from `@ccna-sim/engine`, or undefined for passive/power/console/unsupported ports. */
  nativeName?: string;
  role: PortRole;
  connector: ConnectorType;
  media: CableMedia[];
  face: MountFace;
  anchorMm: Vec3Mm;
  outwardNormal: Vec3Mm;
  supported: boolean;
  unsupportedReason?: string;
  cabled: boolean;
  cableId?: Id;
  peerSummary?: string;
  powered: boolean;
  adminUp: boolean;
  operUp: boolean;
  forwarding: boolean;
  stpBlockedVlans: number[];
  errDisabled?: string;
  led: PortLedState;
  optic?: OpticSpec;
  cage?: CageType;
  statusLabel: string;
  vlanSummary?: string;
  ipSummary?: string;
  channelGroup?: string;
  /** For PDU outlet ports: whether this outlet is switched on. */
  outletOn?: boolean;
}

export interface ProjectedDevice {
  id: Id;
  hostname: string;
  profileId: Id;
  category: DeviceCategory;
  ipRouting?: boolean;
  icon?: string;
  /** Expansion modules, in the order they were fitted. */
  modules?: string[];
  phoneRegistered?: boolean;
  wifiConnected?: boolean;
  hasFault?: boolean;
  engineKind?: 'router' | 'firewall' | 'switch' | 'pc' | 'server' | 'wlc' | 'ap';
  rackMountable: boolean;
  heightU: number;
  widthMm: number;
  depthMm: number;
  chassisColor: string;
  accentColor: string;
  logicalPosition: XY;
  placement?: DevicePlacement;
  powerSwitchOn: boolean;
  powerMode: PowerMode;
  powered: boolean;
  powerSourceSummary: string;
  consoleConnected: boolean;
  consolePeerId?: Id;
  subtitle?: string;
  /** A switch joined to others by stack cables: who leads, and what this one is. */
  stack?: { leadId: Id; number: number; role?: 'Active' | 'Standby' | 'Member'; state: string; members: Id[]; ring: boolean };
  /** Cameras only: which way it looks, in degrees, and how close. */
  aim?: { pan: number; tilt: number; zoom: number };
  ports: ProjectedPort[];
}

export type PathResolutionStatus = 'complete' | 'incomplete' | 'invalid';

export interface ResolvedPath {
  pathId: Id;
  status: PathResolutionStatus;
  /** Ordered physical cable segment IDs making up this path. */
  segmentIds: Id[];
  /** Passive patch panel device IDs traversed in order. */
  viaPatchPanels: Id[];
  /** Human-readable hop chain (e.g. SW1:Gi0/1 -> PP1:front01/rear01 -> R1:Gi0/0). */
  hops: string[];
  a: PortRef;
  b?: PortRef;
  media: CableMedia;
  engineCableType?: 'straight' | 'crossover' | 'fiber-sm' | 'fiber-mm' | 'sfp-dac';
  engineLinkId?: string;
  diagnostic?: DomainError;
}

export interface ProjectedLogicalLink {
  pathId: Id;
  engineLinkId?: string;
  sourceDeviceId: Id;
  sourcePortId: Id;
  sourceNativeName: string;
  targetDeviceId: Id;
  targetPortId: Id;
  targetNativeName: string;
  cable: 'straight' | 'crossover' | 'fiber-sm' | 'fiber-mm' | 'sfp-dac';
  segmentIds: Id[];
  viaPatchPanels: Id[];
  sourceLight: 'up' | 'blocked' | 'down';
  targetLight: 'up' | 'blocked' | 'down';
  up: boolean;
  blockedVlans: number[];
  errDisabled?: string;
  channelGroup?: string;
  isWirelessAir?: boolean;
  wirelessLabel?: string;
  /** A stack cable, which joins two switches into one and carries no link of its own. */
  isStack?: boolean;
}

export interface ProjectedTraceEntry {
  no: number;
  at: number;
  link: string;
  pathId?: Id;
  from: string;
  to: string;
  protocol: string;
  summary: string;
}

export interface ProjectedConsoleLink {
  cableId: Id;
  hostDeviceId: Id;
  hostPortId: Id;
  targetDeviceId: Id;
  targetPortId: Id;
}

export interface ProjectedPowerLink {
  cableId: Id;
  pduDeviceId: Id;
  pduPortId: Id;
  targetDeviceId: Id;
  targetPortId: Id;
  deliveringPower: boolean;
}

export interface SessionProjection {
  sessionId: Id;
  revision: number;
  virtualTimeMs: number;
  pendingEvents: number;
  requireConsoleCable: boolean;
  requirePhysicalPower: boolean;
  annotations: AnnotationSpec[];
  racks: Rack[];
  devices: ProjectedDevice[];
  cables: CableSegment[];
  passivePairs: PassivePair[];
  resolvedPaths: ResolvedPath[];
  logicalLinks: ProjectedLogicalLink[];
  consoleLinks: ProjectedConsoleLink[];
  powerLinks: ProjectedPowerLink[];
  traces: ProjectedTraceEntry[];
  totalTraceCount: number;
  undoDepth: number;
  redoDepth: number;
}

export interface CliExecutionOutput {
  deviceId: Id;
  sessionId: Id;
  line: string;
  output: string;
  prompt: string;
  masked: boolean;
  instantHelp: boolean;
  sequence: number;
}

export interface ResultEnvelope {
  requestId: Id;
  revision: number;
  ok: boolean;
  error?: DomainError;
  projection?: SessionProjection;
  cli?: CliExecutionOutput;
  grade?: LabGradeReport;
  autoArrangeReport?: {
    placedDeviceIds: Id[];
    unplaced: { deviceId: Id; reason: string }[];
  };
}

export interface LabGradeReport {
  gradedAt: number;
  mode: 'practice' | 'authoritative-exam';
  engineCommit: string;
  adapterRevision: string;
  earnedPoints: number;
  maxPoints: number;
  passed: boolean;
  results: NormalizedObjectiveResult[];
}
