import { AcademyCheckSchema, type AcademyObjective } from '@ccna-sim/contracts';
import type { Objective } from '@ccna-sim/engine';
import type { LabSessionRuntime } from '@ccna-sim/lab-runtime';

/**
 * The same objective for the Academy grader, which names devices by their id in the lab.
 * Undefined when the check is of a kind it does not take, or names a device that is not there.
 */
export function toAcademyObjective(runtime: LabSessionRuntime, objective: Objective, id: string, points: number): AcademyObjective | undefined {
  const { topology } = runtime.engineAdapter;
  const idOf = (name: string) => {
    const device = topology.find(name);
    return runtime.currentPhysical.devices.find((d) => device && runtime.engineAdapter.getEngineDevice(d.id) === device)?.id;
  };
  const check: Record<string, unknown> = { ...objective.check };
  // `from` is a device in a ping, and an address in a firewall policy.
  const field = 'device' in check ? 'device' : 'from';
  const deviceId = idOf(String(check[field]));
  if (!deviceId) return undefined;
  const parsed = AcademyCheckSchema.safeParse({ type: 'network', check: { ...check, [field]: deviceId } });
  return parsed.success ? { id, titleVi: objective.text.slice(0, 200), points, check: parsed.data } : undefined;
}
