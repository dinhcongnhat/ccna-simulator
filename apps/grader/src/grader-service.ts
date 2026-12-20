import {
  ADAPTER_REVISION,
  AcademyObjectiveSchema,
  GraderJobRequestSchema,
  PINNED_UPSTREAM_COMMIT,
  SAFETY_LIMITS,
  type AcademyObjective,
  type LabGradeReport,
} from '@ccna-sim/contracts';
import { LabSessionRuntime } from '@ccna-sim/lab-runtime';

export interface AuthoritativeGradeOutcome {
  ok: true;
  submissionId: string;
  engineCommit: string;
  adapterRevision: string;
  durationMs: number;
  report: LabGradeReport;
}

export interface AuthoritativeGradeError {
  ok: false;
  submissionId: string;
  code: string;
  message: string;
}

/**
 * Pure, isolated, authoritative lab grading evaluator.
 * - Never trusts client-computed scores or client-supplied grading criteria.
 * - Uses strictly allowlisted typed Zod objective schemas (ZERO eval / dynamic JS).
 * - Enforces payload size limits and deterministic replay on the exact pinned engine.
 */
export function evaluateSubmissionAuthoritatively(
  rawRequest: unknown,
): AuthoritativeGradeOutcome | AuthoritativeGradeError {
  const start = Date.now();
  const parsed = GraderJobRequestSchema.safeParse(rawRequest);
  if (!parsed.success) {
    return {
      ok: false,
      submissionId: 'unknown',
      code: 'VALIDATION_ERROR',
      message: parsed.error.issues[0]?.message ?? 'Invalid grader job request.',
    };
  }

  const req = parsed.data;
  if (req.snapshotJson.length > SAFETY_LIMITS.MAX_IMPORT_BYTES) {
    return {
      ok: false,
      submissionId: req.submissionId,
      code: 'LIMIT_EXCEEDED',
      message: `Snapshot payload exceeds grader size budget (${SAFETY_LIMITS.MAX_IMPORT_BYTES} bytes).`,
    };
  }

  // Strictly validate server-owned private objectives through allowlisted DSL schema
  const objectives: AcademyObjective[] = [];
  for (const rawObj of req.objectives) {
    const parsedObj = AcademyObjectiveSchema.safeParse(rawObj);
    if (!parsedObj.success) {
      return {
        ok: false,
        submissionId: req.submissionId,
        code: 'INVALID_OBJECTIVE_DSL',
        message: `Rejected unsupported or malformed grading check: ${parsedObj.error.issues[0]?.message ?? 'invalid schema'}`,
      };
    }
    objectives.push(parsedObj.data);
  }

  const runtime = new LabSessionRuntime({ sessionId: `grade-${req.submissionId}` });
  const loaded = runtime.loadSnapshotJson(req.snapshotJson);
  if (!loaded.ok) {
    return {
      ok: false,
      submissionId: req.submissionId,
      code: loaded.code,
      message: loaded.message,
    };
  }

  // Always override any objectives embedded in client snapshot with server-authoritative objectives!
  const report = runtime.grade({
    mode: 'authoritative-exam',
    runProbes: true,
    objectives,
  });

  return {
    ok: true,
    submissionId: req.submissionId,
    engineCommit: PINNED_UPSTREAM_COMMIT,
    adapterRevision: ADAPTER_REVISION,
    durationMs: Date.now() - start,
    report,
  };
}
