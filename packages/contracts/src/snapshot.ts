import { z } from 'zod';
import {
  ADAPTER_REVISION,
  IdSchema,
  PINNED_UPSTREAM_COMMIT,
  PhysicalTopologySchema,
  SNAPSHOT_SCHEMA_VERSION,
  SAFETY_LIMITS,
} from './physical';
import { AcademyObjectiveSchema } from './grading';

export const DeviceReplayConfigSchema = z.object({
  deviceId: IdSchema,
  /** Verified CLI command history / running-config lines replayed deterministically on restore. */
  cliCommands: z.array(z.string().max(SAFETY_LIMITS.MAX_CLI_LINE_LENGTH)).default([]),
  /** Authoritative running-config text exported directly from live IOS device (captures direct xterm CLI edits). */
  runningConfigText: z.string().optional(),
  /** Switch VLAN database entries (`vlan.dat`) persisted separately from IOS running-config. */
  vlans: z.array(z.tuple([z.number().int().min(1).max(4094), z.string()])).optional(),
  /** Optional PC/Server static IPv4 config (for hosts configured via API rather than shell). */
  ipv4: z
    .object({
      address: z.string(),
      prefix: z.number().int().min(1).max(32),
      gateway: z.string().optional(),
    })
    .optional(),
  startupConfig: z.string().optional(),
  /** Everything configured on a host, server, access point or controller, by any window or shell. */
  host: z.record(z.string(), z.unknown()).optional(),
  /** End of the logging buffer, oldest first. */
  log: z.array(z.string().max(500)).max(300).optional(),
});
export type DeviceReplayConfig = z.infer<typeof DeviceReplayConfigSchema>;

export const TransientRestorePolicySchema = z.object({
  restoresConfigAndTopology: z.literal(true),
  transientProtocolState: z.literal('rebuilt-via-deterministic-convergence'),
  notes: z.string(),
});

export const LabSnapshotV1Schema = z.object({
  schemaVersion: z.literal(1),
  engineVersion: z.object({
    upstreamCommit: z.string(),
    adapterRevision: z.string(),
  }),
  templateId: IdSchema.optional(),
  templateVersion: z.number().int().min(1).optional(),
  title: z.string().min(1).max(160).default('Untitled Lab'),
  seed: z.number().int().default(42),
  savedAt: z.number().int().nonnegative(),
  revision: z.number().int().nonnegative(),
  physical: PhysicalTopologySchema,
  deviceConfigs: z.array(DeviceReplayConfigSchema).default([]),
  objectives: z.array(AcademyObjectiveSchema).default([]),
  restorePolicy: TransientRestorePolicySchema.default({
    restoresConfigAndTopology: true,
    transientProtocolState: 'rebuilt-via-deterministic-convergence',
    notes:
      'Snapshot restores racks, placements, cables, passive patch pairs, power/console wiring, device configs, and accepted CLI commands. Dynamic ARP/MAC/OSPF/STP/timer transient states are rebuilt deterministically via topology convergence after replay.',
  }),
});

export type LabSnapshotV1 = z.infer<typeof LabSnapshotV1Schema>;

/**
 * Pure schema migration pipeline: upgrades older snapshot versions cleanly
 * and safely rejects unknown future major versions without crashing.
 */
export function migrateSnapshot(
  raw: unknown,
): { ok: true; snapshot: LabSnapshotV1 } | { ok: false; code: 'UNSUPPORTED_SCHEMA_VERSION' | 'VALIDATION_ERROR'; message: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, code: 'VALIDATION_ERROR', message: 'Snapshot payload must be a JSON object.' };
  }
  const record = raw as Record<string, unknown>;
  const version = record.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    return { ok: false, code: 'VALIDATION_ERROR', message: 'Missing integer schemaVersion in snapshot.' };
  }
  if (version > SNAPSHOT_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'UNSUPPORTED_SCHEMA_VERSION',
      message: `Snapshot schemaVersion ${version} is newer than supported version ${SNAPSHOT_SCHEMA_VERSION}.`,
    };
  }
  if (version < 1) {
    return {
      ok: false,
      code: 'UNSUPPORTED_SCHEMA_VERSION',
      message: `Snapshot schemaVersion ${version} is unsupported.`,
    };
  }
  const parsed = LabSnapshotV1Schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: `Invalid snapshot schema at ${first?.path.join('.') || 'root'}: ${first?.message ?? 'validation failed'}`,
    };
  }
  return { ok: true, snapshot: parsed.data };
}

/** Validates raw serialized snapshot JSON size before parsing. */
export function parseSnapshotJson(
  jsonText: string,
): { ok: true; snapshot: LabSnapshotV1 } | { ok: false; code: 'LIMIT_EXCEEDED' | 'UNSUPPORTED_SCHEMA_VERSION' | 'VALIDATION_ERROR'; message: string } {
  if (jsonText.length > SAFETY_LIMITS.MAX_IMPORT_BYTES) {
    return {
      ok: false,
      code: 'LIMIT_EXCEEDED',
      message: `Import payload exceeds maximum allowed size of ${SAFETY_LIMITS.MAX_IMPORT_BYTES} bytes.`,
    };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      message: `Malformed JSON: ${(err as Error).message}`,
    };
  }
  return migrateSnapshot(raw);
}

/** Fixture schema matching `examples/rack-lab.example.json`. */
export const RackLabFixtureSchema = z.object({
  schemaVersion: z.literal(1),
  fixtureStatus: z.string().optional(),
  id: IdSchema,
  title: z.string(),
  seed: z.number().int().default(42),
  notes: z.string().optional(),
  racks: z.array(
    z.object({
      id: IdSchema,
      label: z.string(),
      units: z.number().int(),
      widthMm: z.number(),
      depthMm: z.number(),
      positionMm: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
      rotationDeg: z.number().default(0),
    }),
  ),
  devices: z.array(
    z.object({
      id: IdSchema,
      hostname: z.string(),
      profileId: IdSchema,
      requiredPorts: z
        .array(
          z.object({
            id: IdSchema,
            selector: z.string(),
          }),
        )
        .optional(),
    }),
  ),
  placements: z.array(
    z.object({
      deviceId: IdSchema,
      rackId: IdSchema,
      startU: z.number().int(),
      heightU: z.number().int(),
      mountFace: z.enum(['front', 'rear']).default('front'),
    }),
  ),
  passivePairs: z
    .array(
      z.object({
        a: z.object({ deviceId: IdSchema, portId: IdSchema }),
        b: z.object({ deviceId: IdSchema, portId: IdSchema }),
      }),
    )
    .default([]),
  cables: z.array(
    z.object({
      id: IdSchema,
      a: z.object({ deviceId: IdSchema, portId: IdSchema }),
      b: z.object({ deviceId: IdSchema, portId: IdSchema }),
      media: z.enum(['copper-straight', 'copper-crossover', 'fiber-sm', 'fiber-mm', 'sfp-dac', 'console', 'power']),
      color: z.string().optional(),
      label: z.string().optional(),
    }),
  ),
  addressPlan: z.record(z.string(), z.unknown()).optional(),
  objectives: z.array(z.record(z.string(), z.unknown())).default([]),
  negativeTest: z
    .object({
      disconnectCableId: IdSchema,
      expectReachability: z.boolean(),
      afterReconnectAndConvergence: z.boolean(),
    })
    .optional(),
});
export type RackLabFixture = z.infer<typeof RackLabFixtureSchema>;

export function createEmptySnapshotMeta() {
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    engineVersion: {
      upstreamCommit: PINNED_UPSTREAM_COMMIT,
      adapterRevision: ADAPTER_REVISION,
    },
  } as const;
}
