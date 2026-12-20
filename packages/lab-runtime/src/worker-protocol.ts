import type {
  AcademyObjective,
  Id,
  LabGradeReport,
  LabSnapshotV1,
  RequestEnvelope,
  ResultEnvelope,
  SessionProjection,
} from '@ccna-sim/contracts';
import { LabSessionRuntime } from './session';

/** Messages sent from UI thread -> Web Worker runtime owner. */
export type WorkerRequestMessage =
  | { kind: 'init-demo'; callId: Id; sessionId?: Id }
  | { kind: 'dispatch'; callId: Id; request: RequestEnvelope }
  | { kind: 'get-projection'; callId: Id }
  | { kind: 'cli-complete'; callId: Id; deviceId: Id; sessionId?: Id; partial: string }
  | { kind: 'grade'; callId: Id; runProbes?: boolean; objectives?: AcademyObjective[] }
  | { kind: 'export-snapshot'; callId: Id }
  | { kind: 'load-snapshot-json'; callId: Id; json: string };

/** Strictly serializable messages sent from Web Worker -> UI thread. */
export type WorkerResponseMessage =
  | { kind: 'ready'; callId: Id; projection: SessionProjection }
  | { kind: 'result'; callId: Id; result: ResultEnvelope }
  | { kind: 'projection'; callId: Id; projection: SessionProjection }
  | { kind: 'cli-complete'; callId: Id; completed?: string }
  | { kind: 'grade'; callId: Id; report: LabGradeReport }
  | { kind: 'snapshot'; callId: Id; snapshot: LabSnapshotV1 }
  | { kind: 'error'; callId: Id; code: string; message: string };

/**
 * Pure message handler wired inside a Web Worker (`self.onmessage = ...`) OR tested directly in Node/Vitest.
 * Guarantees no engine class instances ever cross the worker boundary.
 */
export function createWorkerMessageHandler(initialRuntime?: LabSessionRuntime) {
  let runtime = initialRuntime ?? LabSessionRuntime.createVerticalSliceDemo();

  return function handleMessage(msg: WorkerRequestMessage): WorkerResponseMessage {
    try {
      switch (msg.kind) {
        case 'init-demo':
          runtime = LabSessionRuntime.createVerticalSliceDemo(msg.sessionId);
          return { kind: 'ready', callId: msg.callId, projection: runtime.getProjection() };

        case 'dispatch':
          return { kind: 'result', callId: msg.callId, result: runtime.dispatch(msg.request) };

        case 'get-projection':
          return { kind: 'projection', callId: msg.callId, projection: runtime.getProjection() };

        case 'cli-complete':
          return {
            kind: 'cli-complete',
            callId: msg.callId,
            completed: runtime.engineAdapter.completeCli(msg.deviceId, msg.partial, msg.sessionId),
          };

        case 'grade':
          return {
            kind: 'grade',
            callId: msg.callId,
            report: runtime.grade({ runProbes: msg.runProbes ?? true, objectives: msg.objectives }),
          };

        case 'export-snapshot':
          return { kind: 'snapshot', callId: msg.callId, snapshot: runtime.exportSnapshot() };

        case 'load-snapshot-json': {
          const loaded = runtime.loadSnapshotJson(msg.json);
          if (!loaded.ok) {
            return { kind: 'error', callId: msg.callId, code: loaded.code, message: loaded.message };
          }
          return { kind: 'ready', callId: msg.callId, projection: loaded.projection };
        }
      }
    } catch (err) {
      return {
        kind: 'error',
        callId: msg.callId,
        code: 'WORKER_RUNTIME_ERROR',
        message: (err as Error).message,
      };
    }
  };
}
