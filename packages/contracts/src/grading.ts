import { z } from 'zod';
import { IdSchema, PortRefSchema } from './physical';

/**
 * Allowlisted, strictly typed grading check DSL — ZERO eval / dynamic JS execution.
 * Covers physical rack/cabling/patch/power checks AND live engine protocol checks.
 */
export const AcademyCheckSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('physicalPath'),
    from: PortRefSchema,
    to: PortRefSchema,
    via: z.array(IdSchema).default([]),
    expectConnected: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('portConnection'),
    a: PortRefSchema,
    b: PortRefSchema,
    media: z.string().optional(),
  }),
  z.object({
    type: z.literal('prohibitedConnection'),
    a: PortRefSchema,
    b: PortRefSchema.optional(),
  }),
  z.object({
    type: z.literal('rackPlacement'),
    deviceId: IdSchema,
    rackId: IdSchema.optional(),
    minU: z.number().int().min(1).optional(),
    maxU: z.number().int().max(52).optional(),
  }),
  z.object({
    type: z.literal('noRackOverlap'),
  }),
  z.object({
    type: z.literal('devicePower'),
    deviceId: IdSchema,
    powered: z.boolean(),
  }),
  z.object({
    type: z.literal('consoleConnected'),
    deviceId: IdSchema,
    fromDeviceId: IdSchema.optional(),
  }),
  z.object({
    type: z.literal('accessVlans'),
    ports: z.array(
      z.object({
        port: PortRefSchema,
        vlan: z.number().int().min(1).max(4094),
      }),
    ),
  }),
  z.object({
    type: z.literal('trunk'),
    port: PortRefSchema,
    allowedVlans: z.array(z.number().int().min(1).max(4094)).optional(),
    nativeVlan: z.number().int().min(1).max(4094).optional(),
  }),
  z.object({
    type: z.literal('routerOnAStick'),
    deviceId: IdSchema,
    portId: IdSchema,
    vlans: z.array(z.number().int().min(1).max(4094)).optional(),
  }),
  z.object({
    type: z.literal('interfaceStatus'),
    deviceId: IdSchema,
    portId: IdSchema,
    adminUp: z.boolean().optional(),
    operUp: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('stpPortRole'),
    deviceId: IdSchema,
    portId: IdSchema,
    vlan: z.number().int().min(1).max(4094),
    role: z.enum(['root', 'designated', 'alternate']),
  }),
  z.object({
    type: z.literal('ospfNeighbor'),
    deviceId: IdSchema,
    neighborRouterId: z.string(),
    state: z.enum(['FULL', '2WAY']).default('FULL'),
  }),
  z.object({
    type: z.literal('reachability'),
    from: IdSchema,
    toIpv4: z.string(),
    expectReachable: z.boolean().default(true),
  }),
  z.object({
    type: z.literal('runningConfigContains'),
    deviceId: IdSchema,
    contains: z.string().min(1),
  }),
]);

export type AcademyCheck = z.infer<typeof AcademyCheckSchema>;

export const AcademyObjectiveSchema = z.object({
  id: IdSchema,
  title: z.string().min(1).max(200).optional(),
  titleVi: z.string().min(1).max(200).optional(),
  points: z.number().min(0).max(1000).default(20),
  hint: z.string().max(400).optional(),
  check: AcademyCheckSchema,
});
export type AcademyObjective = z.infer<typeof AcademyObjectiveSchema>;

export const NormalizedObjectiveStatusSchema = z.enum([
  'pass',
  'fail',
  'partial',
  'unsupported',
  'error',
]);
export type NormalizedObjectiveStatus = z.infer<typeof NormalizedObjectiveStatusSchema>;

export const NormalizedObjectiveResultSchema = z.object({
  objectiveId: IdSchema,
  title: z.string(),
  status: NormalizedObjectiveStatusSchema,
  earned: z.number().min(0),
  max: z.number().min(0),
  observed: z.string(),
  hint: z.string().optional(),
});
export type NormalizedObjectiveResult = z.infer<typeof NormalizedObjectiveResultSchema>;
