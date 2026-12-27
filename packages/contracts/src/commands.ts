import { z } from 'zod';
import {
  AnnotationSchema,
  CableMediaSchema,
  IdSchema,
  LinkConditionsSchema,
  MountFaceSchema,
  OpticSchema,
  PortModuleSchema,
  PassivePairSchema,
  PortRefSchema,
  PowerModeSchema,
  RackFrameTypeSchema,
  SAFETY_LIMITS,
  StandSchema,
  Vec3MmSchema,
  XYSchema,
} from './physical';

export const RackTemplatePresetSchema = z.enum(['branch-12u', 'closet-24u', 'datacenter-42u', 'custom']);
export type RackTemplatePreset = z.infer<typeof RackTemplatePresetSchema>;

export const BasicCommandSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('rack.create'),
    rackId: IdSchema,
    label: z.string().min(1).max(48),
    units: z.number().int().min(SAFETY_LIMITS.MIN_RACK_U).max(SAFETY_LIMITS.MAX_RACK_U),
    widthMm: z.number().min(500).max(1000).default(600),
    depthMm: z.number().min(400).max(1400).default(1000),
    positionMm: Vec3MmSchema.optional(),
    rotationDeg: z.number().finite().default(0),
    frameType: RackFrameTypeSchema.default('closed-cabinet'),
    row: z.number().int().min(0).max(20).default(0),
    column: z.number().int().min(0).max(20).default(0),
    reservedU: z.array(z.number().int().min(1).max(52)).default([]),
  }),
  z.object({
    type: z.literal('rack.rename'),
    rackId: IdSchema,
    label: z.string().trim().min(1).max(64),
  }),
  z.object({
    type: z.literal('rack.delete'),
    rackId: IdSchema,
  }),
  z.object({
    type: z.literal('rack.generate'),
    preset: RackTemplatePresetSchema,
    rackCount: z.number().int().min(1).max(12),
    units: z.number().int().min(SAFETY_LIMITS.MIN_RACK_U).max(SAFETY_LIMITS.MAX_RACK_U),
    widthMm: z.number().min(500).max(1000).default(600),
    depthMm: z.number().min(400).max(1400).default(1000),
    frameType: RackFrameTypeSchema.default('closed-cabinet'),
    racksPerRow: z.number().int().min(1).max(8).default(4),
    aisleGapMm: z.number().min(600).max(3000).default(1200),
    seed: z.number().int().default(42),
    autoPlaceUnplaced: z.boolean().default(false),
    respectLocked: z.boolean().default(true),
    addInfrastructure: z.boolean().default(false),
  }),
  z.object({
    type: z.literal('layout.autoArrange'),
    rackId: IdSchema.optional(),
    seed: z.number().int().default(42),
    respectLocked: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('device.create'),
    deviceId: IdSchema,
    profileId: IdSchema,
    hostname: z.string().min(1).max(64).optional(),
    logicalPosition: XYSchema.optional(),
    powerMode: PowerModeSchema.optional(),
    placement: z
      .object({
        rackId: IdSchema,
        startU: z.number().int().min(1).max(SAFETY_LIMITS.MAX_RACK_U),
        mountFace: MountFaceSchema.default('front'),
      })
      .optional(),
  }),
  z.object({
    type: z.literal('device.remove'),
    deviceId: IdSchema,
  }),
  z.object({
    type: z.literal('device.optic'),
    deviceId: IdSchema,
    portId: IdSchema,
    fiber: OpticSchema.nullable(),
  }),
  z.object({
    /** Fits an expansion module with more ports. */
    type: z.literal('device.addModule'),
    deviceId: IdSchema,
    module: PortModuleSchema,
  }),
  z.object({
    /** Takes out the module fitted last. */
    type: z.literal('device.removeModule'),
    deviceId: IdSchema,
  }),
  z.object({
    type: z.literal('device.icon'),
    deviceId: IdSchema,
    /** Null goes back to the model's own drawing. */
    icon: z.string().regex(/^[a-z0-9-]{1,32}$/).nullable(),
  }),
  z.object({
    /** Replaces every zone and note on the logical diagram. */
    type: z.literal('annotations.set'),
    annotations: z.array(AnnotationSchema).max(200),
  }),
  z.object({
    type: z.literal('device.rename'),
    deviceId: IdSchema,
    hostname: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('device.place'),
    deviceId: IdSchema,
    rackId: IdSchema,
    startU: z.number().int().min(1).max(SAFETY_LIMITS.MAX_RACK_U),
    mountFace: MountFaceSchema.default('front'),
  }),
  z.object({
    type: z.literal('device.unplace'),
    deviceId: IdSchema,
  }),
  z.object({
    /** Puts what stands on the desk in this order, from the left, a shelf at a time. */
    type: z.literal('desk.arrange'),
    order: z.array(IdSchema).max(SAFETY_LIMITS.MAX_DEVICES),
  }),
  z.object({
    /** Puts one more desk or camera pole in the room, at a free spot when none is given. */
    type: z.literal('stand.create'),
    standId: IdSchema,
    kind: StandSchema.shape.kind,
    at: StandSchema.shape.at.optional(),
    columns: StandSchema.shape.columns,
  }),
  z.object({
    type: z.literal('stand.move'),
    standId: IdSchema,
    at: StandSchema.shape.at,
  }),
  z.object({
    /** Makes a desk wider or narrower. */
    type: z.literal('stand.resize'),
    standId: IdSchema,
    columns: z.number().int().min(2).max(10),
  }),
  z.object({
    /** Takes a desk or a pole away. What was on it goes to another one. */
    type: z.literal('stand.remove'),
    standId: IdSchema,
  }),
  z.object({
    /** Puts a device that is in no rack at a place on a desk, or a camera on a pole. */
    type: z.literal('stand.put'),
    deviceId: IdSchema,
    standId: IdSchema,
    place: z.number().int().min(0).max(SAFETY_LIMITS.MAX_DEVICES),
  }),
  z.object({
    /** Lays a device on top of another one on a desk, with whatever lies on it. */
    type: z.literal('stand.pile'),
    deviceId: IdSchema,
    onto: IdSchema,
  }),
  z.object({
    /** Takes one device out of a pile and puts it at a free place of the same desk, or of another one. */
    type: z.literal('stand.unpile'),
    deviceId: IdSchema,
  }),
  z.object({
    /** Back to one desk beside the racks and poles next to it. */
    type: z.literal('stand.reset'),
  }),
  z.object({
    type: z.literal('device.lockPlacement'),
    deviceId: IdSchema,
    locked: z.boolean(),
  }),
  z.object({
    type: z.literal('device.moveLogical'),
    deviceId: IdSchema,
    position: XYSchema,
  }),
  z.object({
    type: z.literal('device.power'),
    deviceId: IdSchema,
    on: z.boolean(),
  }),
  z.object({
    type: z.literal('device.setPowerMode'),
    deviceId: IdSchema,
    powerMode: PowerModeSchema,
  }),
  z.object({
    type: z.literal('pdu.outletPower'),
    deviceId: IdSchema,
    portId: IdSchema,
    on: z.boolean(),
  }),
  z.object({
    type: z.literal('cable.connect'),
    cableId: IdSchema,
    a: PortRefSchema,
    b: PortRefSchema,
    media: CableMediaSchema,
    label: z.string().max(64).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  }),
  z.object({
    type: z.literal('cable.setConditions'),
    cableId: IdSchema,
    /** Leave out to go back to a plain patch cable. */
    conditions: LinkConditionsSchema.optional(),
  }),
  z.object({
    type: z.literal('cable.update'),
    cableId: IdSchema,
    label: z.string().max(64).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  }),
  z.object({
    type: z.literal('cable.disconnect'),
    cableId: IdSchema,
  }),
  z.object({
    type: z.literal('cable.disconnectMany'),
    cableIds: z.array(IdSchema).min(1).max(32),
  }),
  z.object({
    type: z.literal('patch.setPairs'),
    deviceId: IdSchema,
    pairs: z.array(PassivePairSchema),
  }),
  z.object({
    /**
     * Puts a whole configuration on a device: `spec` is what `captureDevice` wrote down, or the
     * settings of a ready-made rack. It takes effect after the physical changes of the same batch.
     */
    type: z.literal('device.configure'),
    deviceId: IdSchema,
    spec: z.record(z.string(), z.unknown()).refine((v) => JSON.stringify(v).length <= SAFETY_LIMITS.MAX_IMPORT_BYTES, 'Configuration is too large.'),
  }),
  z.object({
    type: z.literal('cli.execute'),
    deviceId: IdSchema,
    sessionId: IdSchema.default('console'),
    line: z.string().max(SAFETY_LIMITS.MAX_CLI_LINE_LENGTH),
  }),
  z.object({
    type: z.literal('cli.sendBreak'),
    deviceId: IdSchema,
    sessionId: IdSchema.default('console'),
  }),
  z.object({
    type: z.literal('sim.step'),
    eventBudget: z.number().int().min(1).max(SAFETY_LIMITS.MAX_EVENT_BUDGET).default(1),
  }),
  z.object({
    type: z.literal('sim.advance'),
    ms: z.number().int().min(1).max(600_000),
  }),
  z.object({
    type: z.literal('sim.converge'),
    maxRounds: z.number().int().min(1).max(16).default(8),
  }),
  z.object({
    type: z.literal('history.undo'),
  }),
  z.object({
    type: z.literal('history.redo'),
  }),
  z.object({
    type: z.literal('session.setPolicy'),
    requireConsoleCable: z.boolean().optional(),
    requirePhysicalPower: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('session.clear'),
  }),
]);

/** Several physical edits that succeed or fail together and are undone in one step. */
export const BatchCommandSchema = z.object({
  type: z.literal('batch'),
  commands: z.array(BasicCommandSchema).min(1).max(400),
});

export const CommandSchema = z.discriminatedUnion('type', [...BasicCommandSchema.options, BatchCommandSchema]);

export type BasicCommand = z.infer<typeof BasicCommandSchema>;
export type DomainCommand = z.infer<typeof CommandSchema>;

export const RequestEnvelopeSchema = z.object({
  sessionId: IdSchema,
  requestId: IdSchema,
  /** Pass -1 for read-only / non-conflicting queries; pass current revision for optimistic concurrency protection. */
  expectedRevision: z.number().int().min(-1),
  command: CommandSchema,
});
export type RequestEnvelope = z.infer<typeof RequestEnvelopeSchema>;
