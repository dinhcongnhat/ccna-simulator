import { z } from 'zod';

/** Engine commit pinned for adapter compatibility & snapshot reproducibility. */
export const PINNED_UPSTREAM_COMMIT = 'f1bb32b50aff55925af42689b8ef7e0f84316c1b';
export const ADAPTER_REVISION = '1.0.0';
export const SNAPSHOT_SCHEMA_VERSION = 1;

/** Hard safety bounds to prevent browser freezes, memory exhaustion, or malformed imports. */
export const SAFETY_LIMITS = {
  MAX_RACKS: 24,
  MAX_DEVICES: 120,
  MAX_CABLES: 480,
  /** Desks and camera poles together. */
  MAX_STANDS: 48,
  MAX_CLI_LINE_LENGTH: 2_048,
  MAX_EVENT_BUDGET: 10_000,
  MAX_TRACE_RETURN: 500,
  /** A lab with the files on its computers (10 MB, LAB_CAPACITY in the engine). The API and nginx allow as much. */
  MAX_IMPORT_BYTES: 16 * 1024 * 1024,
  MIN_RACK_U: 4,
  MAX_RACK_U: 52,
  STANDARD_19_INCH_MM: 482.6,
  UNIT_HEIGHT_MM: 44.45,
} as const;

export const IdSchema = z
  .string()
  .min(1)
  .max(96)
  .regex(/^[a-zA-Z0-9._:-]+$/, 'ID must contain only alphanumeric, ., _, :, or - characters');

export type Id = z.infer<typeof IdSchema>;

export const PortRoleSchema = z.enum(['network', 'passive', 'console', 'power', 'stack']);
export type PortRole = z.infer<typeof PortRoleSchema>;

export const ConnectorTypeSchema = z.enum([
  'rj45',
  'sfp',
  'rj45-console',
  'iec-c14',
  'iec-c13',
  'wifi',
  'stack',
]);
export type ConnectorType = z.infer<typeof ConnectorTypeSchema>;

export const CableMediaSchema = z.enum([
  'copper-straight',
  'copper-crossover',
  'fiber-sm',
  'fiber-mm',
  'sfp-dac',
  'console',
  'power',
  /** Joins switches with stack ports into one. */
  'stack',
]);
export type CableMedia = z.infer<typeof CableMediaSchema>;

export const MountFaceSchema = z.enum(['front', 'rear']);
export type MountFace = z.infer<typeof MountFaceSchema>;

export const RackFrameTypeSchema = z.enum(['open-frame', 'closed-cabinet']);
export type RackFrameType = z.infer<typeof RackFrameTypeSchema>;

export const Vec3MmSchema = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
export type Vec3Mm = z.infer<typeof Vec3MmSchema>;

export const XYSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});
export type XY = z.infer<typeof XYSchema>;

export const PortRefSchema = z.object({
  deviceId: IdSchema,
  portId: IdSchema,
});
export type PortRef = z.infer<typeof PortRefSchema>;

type OpticGrade = 'mm' | 'sm' | 'er' | 'zr' | 't';
/** What an optical port takes. `sfp` alone is the 1G cage. */
export const CageSchema = z.enum(['sfp', 'sfp+', 'sfp28', 'qsfp28']);
export type CageType = z.infer<typeof CageSchema>;
/** A module in a cage: its fiber, `er` (40 km) or `zr` (80 km) for long single mode, or `t` for an RJ45 socket, and its rate in Mb/s when that is lower than the cage's. */
export const OpticSchema = z.string().regex(/^(mm|sm|er|zr|t)(@\d{4,6})?$/) as unknown as z.ZodType<OpticGrade | `${OpticGrade}@${number}`>;
export type OpticSpec = z.infer<typeof OpticSchema>;

/** An expansion module of a chassis: how many ports, and which. `4sfp+` */
export const PortModuleSchema = z.string().regex(/^([1-9]|1\d|2[0-4])(ge|sfp|sfp\+|sfp28|qsfp28)$/);

export const PortSpecSchema = z.object({
  id: IdSchema,
  label: z.string().min(1).max(64),
  role: PortRoleSchema,
  connector: ConnectorTypeSchema,
  media: z.array(CableMediaSchema),
  face: MountFaceSchema,
  anchorMm: Vec3MmSchema,
  outwardNormal: Vec3MmSchema,
  /** Adapter selector resolved against actual engine Device.interfaces (network role only). */
  engineInterfaceSelector: z.string().min(1).max(128).optional(),
  /** Explicitly marks ports modeled visually in chassis but unsupported by simulation engine (e.g. SFP optics). */
  supported: z.boolean().default(true),
  unsupportedReason: z.string().max(240).optional(),
  socketCapacity: z.number().int().min(1).max(1).default(1),
  /** Optical ports: the kind of cage. */
  cage: CageSchema.optional(),
});
export type PortSpec = z.infer<typeof PortSpecSchema>;

export const InternalPairSpecSchema = z.object({
  a: IdSchema,
  b: IdSchema,
});
export type InternalPairSpec = z.infer<typeof InternalPairSpecSchema>;

export const DeviceCategorySchema = z.enum([
  'router',
  'firewall',
  'switch',
  'pc',
  'laptop',
  'camera',
  'printer',
  'voip',
  'server',
  'wlc',
  'ap',
  'patch-panel',
  'pdu',
  'cable-manager',
  'blank-panel',
]);
export type DeviceCategory = z.infer<typeof DeviceCategorySchema>;

export const DeviceProfileSchema = z.object({
  id: IdSchema,
  version: z.number().int().min(1).default(1),
  displayName: z.string().min(1).max(96),
  displayNameVi: z.string().min(1).max(96),
  category: DeviceCategorySchema,
  /** null for passive/infrastructure hardware (patch panel, PDU, cable manager, blank). */
  engineFactoryKey: z
    .enum(['router', 'firewall', 'switch', 'pc', 'laptop', 'camera', 'printer', 'voip', 'server', 'wlc', 'ap'])
    .nullable(),
  enginePortCount: z.number().int().min(0).max(52).optional(),
  /** Ports of a model with more than RJ45 and 1G SFP, in engine order: `24ge+4sfp+`. */
  engineLayout: z.string().max(64).optional(),
  /** Servers: the cage of a faster network card. */
  engineNic: CageSchema.optional(),
  /** The drawing for this model, when it has its own. */
  icon: z.string().max(32).optional(),
  rackMountable: z.boolean(),
  heightU: z.number().int().min(0).max(12),
  widthMm: z.number().positive().max(1200),
  depthMm: z.number().positive().max(1400),
  defaultMountFace: MountFaceSchema.default('front'),
  estimatedWatts: z.number().nonnegative().max(10_000).default(0),
  chassisColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#334155'),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#2563eb'),
  assetSource: z.string().default('procedural-original-mit'),
  notes: z.string().max(400).optional(),
  ports: z.array(PortSpecSchema),
  internalPairs: z.array(InternalPairSpecSchema).default([]),
});
export type DeviceProfile = z.infer<typeof DeviceProfileSchema>;

export const RackSchema = z.object({
  id: IdSchema,
  roomId: IdSchema.default('room-main'),
  label: z.string().min(1).max(48),
  units: z.number().int().min(SAFETY_LIMITS.MIN_RACK_U).max(SAFETY_LIMITS.MAX_RACK_U),
  widthMm: z.number().min(500).max(1000).default(600),
  depthMm: z.number().min(400).max(1400).default(1000),
  positionMm: Vec3MmSchema.default([0, 0, 0]),
  rotationDeg: z.number().finite().default(0),
  frameType: RackFrameTypeSchema.default('closed-cabinet'),
  row: z.number().int().min(0).max(20).default(0),
  column: z.number().int().min(0).max(20).default(0),
  reservedU: z.array(z.number().int().min(1).max(52)).default([]),
});
export type Rack = z.infer<typeof RackSchema>;

export const DevicePlacementSchema = z.object({
  deviceId: IdSchema,
  rackId: IdSchema,
  /** Bottom-most occupied U (1-indexed from bottom of rack). */
  startU: z.number().int().min(1).max(SAFETY_LIMITS.MAX_RACK_U),
  heightU: z.number().int().min(1).max(12),
  mountFace: MountFaceSchema.default('front'),
  locked: z.boolean().default(false),
});
export type DevicePlacement = z.infer<typeof DevicePlacementSchema>;

export const PowerModeSchema = z.enum(['virtual-default', 'physical-pdu']);
export type PowerMode = z.infer<typeof PowerModeSchema>;

export const PhysicalDeviceSchema = z.object({
  id: IdSchema,
  hostname: z.string().min(1).max(64),
  profileId: IdSchema,
  logicalPosition: XYSchema.default({ x: 0, y: 0 }),
  /** User power switch state (separate from PDU supply and separate from CLI `shutdown`). */
  powerSwitchOn: z.boolean().default(true),
  powerMode: PowerModeSchema.default('virtual-default'),
  /** For PDU devices only: per-outlet enable/disable map. */
  pduOutlets: z.record(z.string(), z.boolean()).optional(),
  /** Optional custom port alias overrides (e.g. from rack-lab fixture semantic IDs). */
  optics: z.record(z.string(), OpticSchema).optional(),
  /** The drawing a person chose, when it is not the model's. */
  icon: z.string().regex(/^[a-z0-9-]{1,32}$/).optional(),
  portAliases: z.record(z.string(), z.string()).optional(),
  /** Expansion modules, in the order they were fitted. */
  modules: z.array(PortModuleSchema).max(16).optional(),
  /** The switch of a stack whose configuration counts. */
  stackLead: z.boolean().optional(),
});
export type PhysicalDevice = z.infer<typeof PhysicalDeviceSchema>;

/** What a long or poor circuit does to traffic. Unset means a patch cable: no added delay or loss. */
export const LinkConditionsSchema = z.object({
  distanceKm: z.number().min(0).max(40_000).optional(),
  extraDelayMs: z.number().min(0).max(2_000).optional(),
  jitterMs: z.number().min(0).max(1_000).optional(),
  lossPct: z.number().min(0).max(100).optional(),
  /** A cable laid from end to end: metres, extra pairs of connectors, splices, and an attenuator in the line. */
  cableM: z.number().min(0).max(200_000).optional(),
  couplers: z.number().int().min(0).max(40).optional(),
  splices: z.number().int().min(0).max(200).optional(),
  attenuatorDb: z.number().min(0).max(40).optional(),
});
export type LinkConditionsSpec = z.infer<typeof LinkConditionsSchema>;

export const CableSegmentSchema = z.object({
  id: IdSchema,
  a: PortRefSchema,
  b: PortRefSchema,
  media: CableMediaSchema,
  label: z.string().max(64).default(''),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#2563eb'),
  routeWaypoints: z.array(Vec3MmSchema).default([]),
  createdAt: z.number().int().nonnegative().default(0),
  conditions: LinkConditionsSchema.optional(),
  /** True for legacy logical-only labs whose direct links were synthesized into virtual segments. */
  virtualSynthesized: z.boolean().default(false),
});
export type CableSegment = z.infer<typeof CableSegmentSchema>;

export const PassivePairSchema = z.object({
  a: PortRefSchema,
  b: PortRefSchema,
});
export type PassivePair = z.infer<typeof PassivePairSchema>;

const DrawnSchema = z.object({
  id: IdSchema,
  at: z.tuple([z.number().finite(), z.number().finite()]),
  size: z.tuple([z.number().min(40).max(20_000), z.number().min(40).max(20_000)]),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  opacity: z.number().min(0).max(1),
  locked: z.boolean().optional(),
});
/** Coloured zones and notes on the logical diagram. They never affect the network. */
export const AnnotationSchema = z.discriminatedUnion('type', [
  DrawnSchema.extend({
    type: z.literal('zone'),
    title: z.string().max(80),
    shape: z.enum(['rect', 'ellipse']),
    border: z.enum(['solid', 'dashed', 'none']),
    alone: z.boolean().optional(),
  }),
  DrawnSchema.extend({ type: z.literal('note'), text: z.string().max(2_000), fontSize: z.number().min(10).max(40) }),
]);
export type AnnotationSpec = z.infer<typeof AnnotationSchema>;

const FloorMmSchema = z.number().min(-60_000).max(60_000);
/** A desk or a camera pole that somebody put in the room. */
export const StandSchema = z.object({
  id: IdSchema,
  kind: z.enum(['desk', 'pole']),
  /** The middle of its foot on the floor: across the room, and towards the viewer. */
  at: z.tuple([FloorMmSchema, FloorMmSchema]),
  /** A desk: how many places it has side by side. */
  columns: z.number().int().min(2).max(10).optional(),
  /** Who is on it: a desk from the left, a shelf at a time; a pole from the top down. */
  items: z.array(IdSchema).max(SAFETY_LIMITS.MAX_DEVICES).default([]),
  /** What lies on top of an item, from the bottom up. */
  piles: z.record(IdSchema, z.array(IdSchema).min(1).max(SAFETY_LIMITS.MAX_DEVICES)).optional(),
});
export type Stand = z.infer<typeof StandSchema>;

export const PhysicalTopologySchema = z.object({
  racks: z.array(RackSchema).max(SAFETY_LIMITS.MAX_RACKS),
  devices: z.array(PhysicalDeviceSchema).max(SAFETY_LIMITS.MAX_DEVICES),
  placements: z.array(DevicePlacementSchema),
  cables: z.array(CableSegmentSchema).max(SAFETY_LIMITS.MAX_CABLES),
  passivePairs: z.array(PassivePairSchema).default([]),
  requireConsoleCable: z.boolean().default(false),
  requirePhysicalPower: z.boolean().default(false),
  annotations: z.array(AnnotationSchema).max(200).optional(),
  /** Who stands where on the desk, from the left, a shelf at a time. Who is not named comes after. */
  deskOrder: z.array(IdSchema).max(SAFETY_LIMITS.MAX_DEVICES).optional(),
  /** The desks and poles as they were arranged by hand. Without it there is one desk beside the racks, and poles next to it as needed. */
  stands: z.array(StandSchema).max(SAFETY_LIMITS.MAX_STANDS).optional(),
});
export type PhysicalTopology = z.infer<typeof PhysicalTopologySchema>;

/** Canonical domain validation error codes used across UI, worker, and tests. */
export const DomainErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'REVISION_CONFLICT',
  'LIMIT_EXCEEDED',
  'RACK_NOT_FOUND',
  'RACK_OVERLAP',
  'RACK_OUT_OF_BOUNDS',
  'RACK_RESERVED_U',
  'RACK_DEPTH_EXCEEDED',
  'DEVICE_NOT_FOUND',
  'DEVICE_NOT_RACK_MOUNTABLE',
  'DEVICE_LOCKED',
  'STAND_NOT_FOUND',
  'STAND_FULL',
  'STAND_IN_USE',
  'SPOT_TAKEN',
  'PILE_TOO_HIGH',
  'NOT_PILEABLE',
  'STACK_PORTS',
  'STACK_TOO_MANY',
  'STACK_TOO_FAR',
  'DUPLICATE_ID',
  'DUPLICATE_HOSTNAME',
  'ENDPOINT_NOT_FOUND',
  'PORT_UNSUPPORTED',
  'PORT_OCCUPIED',
  'SAME_PORT',
  'SAME_DEVICE',
  'ROLE_MISMATCH',
  'WRONG_MEDIA',
  'PATH_LOOP',
  'PASSIVE_BRANCH',
  'MIXED_MEDIA_PATH',
  'CABLE_NOT_FOUND',
  'CONSOLE_REQUIRED',
  'DEVICE_POWERED_OFF',
  'ENGINE_MUTATION_FAILED',
  'UNSUPPORTED_SCHEMA_VERSION',
  'NOTHING_TO_UNDO',
  'NOTHING_TO_REDO',
]);
export type DomainErrorCode = z.infer<typeof DomainErrorCodeSchema>;

export const DomainErrorSchema = z.object({
  code: DomainErrorCodeSchema,
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export type DomainError = z.infer<typeof DomainErrorSchema>;
