import { describe, expect, it } from 'vitest';
import {
  LabSnapshotV1Schema,
  migrateSnapshot,
  parseSnapshotJson,
  SAFETY_LIMITS,
} from '../src';

describe('@ccna-sim/contracts', () => {
  it('validates and migrates v1 snapshots and rejects unknown future versions cleanly', () => {
    const valid = {
      schemaVersion: 1,
      engineVersion: { upstreamCommit: 'f1bb32b', adapterRevision: '1.0.0' },
      title: 'Test Snapshot',
      seed: 42,
      savedAt: 1700000000000,
      revision: 3,
      physical: {
        racks: [],
        devices: [],
        placements: [],
        cables: [],
        passivePairs: [],
        requireConsoleCable: false,
        requirePhysicalPower: false,
      },
      deviceConfigs: [],
      objectives: [],
    };
    expect(LabSnapshotV1Schema.safeParse(valid).success).toBe(true);
    const migrated = migrateSnapshot(valid);
    expect(migrated.ok).toBe(true);

    const future = migrateSnapshot({ ...valid, schemaVersion: 99 });
    expect(future.ok).toBe(false);
    if (!future.ok) expect(future.code).toBe('UNSUPPORTED_SCHEMA_VERSION');
  });

  it('rejects oversized import payloads before JSON parsing (A16)', () => {
    const huge = 'x'.repeat(SAFETY_LIMITS.MAX_IMPORT_BYTES + 10);
    const res = parseSnapshotJson(huge);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('LIMIT_EXCEEDED');
  });
});
