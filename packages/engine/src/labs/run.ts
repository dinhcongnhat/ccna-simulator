import { readAnnotations, type Annotation } from './annotations';
import { linkConditions } from '../core/latency';
import { fitOptic } from '../core/topology';
import { isOptic } from '../devices/ports';
import { Topology } from '../core/topology';
import type { Device } from '../devices/device';
import { Pc } from '../devices/pc';
import { createDevice } from '../devices/factory';
import { IosDevice } from '../devices/ios-device';
import { createShell } from '../cli/shells';
import { configureDevice, isShellError, startClients, typed } from './capture';
import { evaluate } from './checks';
import { PROBE_CHECKS, type LabDefinition, type Objective } from './types';

/**
 * - `pass` / `fail`: graded just now.
 * - `untested`: a probe (ping, traceroute) not run in this pass, or an unanswered quiz.
 */
export type ObjectiveStatus = 'pass' | 'fail' | 'untested';

export interface ObjectiveResult {
  objective: Objective;
  status: ObjectiveStatus;
  detail?: string;
}

/** Splits "PC1 Eth0" into its hostname and interface. */
function endpoint(spec: string): [string, string] {
  const at = spec.indexOf(' ');
  if (at < 0) throw new Error(`Bad link endpoint "${spec}"`);
  return [spec.slice(0, at), spec.slice(at + 1)];
}

/** One attempt at a lab: its own topology, plus the state the grader needs (quiz answers). */
export class LabRun {
  readonly topology = new Topology();
  /** Canvas positions keyed by device id. */
  readonly positions = new Map<string, { x: number; y: number }>();
  readonly annotations: Annotation[];
  /** Quiz answers by objective index. */
  readonly answers = new Map<number, number>();
  /** Devices by the hostname the lab defines, which survives a `hostname` change. */
  private readonly byLabName = new Map<string, Device>();

  constructor(readonly lab: LabDefinition) {
    this.annotations = readAnnotations(lab.topology.annotations);
    for (const spec of lab.topology.devices) {
      const d = createDevice(spec.kind, spec.hostname, {
        wireless: spec.wireless,
        camera: spec.camera,
        printer: spec.printer,
        scannerOnly: spec.scannerOnly === true,
        voip: spec.voip,
        portCount: spec.layout ?? spec.ports,
        nic: spec.nic,
      });
      for (const [name, optic] of Object.entries(spec.optics ?? {})) {
        if (!isOptic(optic)) throw new Error('Invalid optical module');
        fitOptic(d.iface(name), optic);
      }
      this.topology.add(d);
      this.byLabName.set(spec.hostname.toLowerCase(), d);
      this.positions.set(d.id, { x: spec.at[0], y: spec.at[1] });
    }
    for (const [a, b, cable, conditions] of lab.topology.links) {
      const [ha, ia] = endpoint(a);
      const [hb, ib] = endpoint(b);
      const link = this.topology.connect(this.device(ha).iface(ia), this.device(hb).iface(ib), cable ?? undefined);
      link.conditions = linkConditions(conditions);
    }
    // Each CLI command can converge the live topology. Apply VLANs before booting
    // routed services so early ARP replies cannot leak through default access VLANs.
    const bootOrder = [...lab.topology.devices].sort((a,b)=>Number(b.kind==='switch')-Number(a.kind==='switch'));
    this.topology.hold(() => {
      for (const spec of bootOrder) {
        configureDevice(this.device(spec.hostname), spec);
      }
    });
    // DHCP and SLAAC clients ask once the network is built and spanning tree has settled, as if just powered on.
    for (const spec of lab.topology.devices) {
      startClients(this.device(spec.hostname), spec);
    }
    this.topology.converge();
    // A PC that was on the VPN connects again at the first tick of its clock.
    if ([...this.topology.devices.values()].some((d) => d instanceof Pc && d.remote.state.status === 'reconnecting')) this.topology.advance(1000);
    // Last, so that what building the lab logged does not follow the saved lines.
    for (const spec of lab.topology.devices) {
      const d = this.device(spec.hostname);
      if (d instanceof IosDevice && Array.isArray(spec.log)) d.syslog.restore(spec.log.filter((l) => typeof l === 'string').slice(-300).map((l) => l.slice(0, 500)));
    }
  }

  device(labName: string): Device {
    const d = this.byLabName.get(labName.toLowerCase());
    if (!d) throw new Error(`Lab ${this.lab.id} has no device ${labName}`);
    return d;
  }

  /** Grades other devices from now on: the same lab, put back from a saved copy. Whoever is not there any more fails its checks. */
  follow(deviceOf: (labName: string) => Device | undefined): void {
    for (const { hostname } of this.lab.topology.devices) {
      const d = deviceOf(hostname);
      if (d) this.byLabName.set(hostname.toLowerCase(), d);
      else this.byLabName.delete(hostname.toLowerCase());
    }
  }

  /**
   * Grades every objective. Without `probes`, pings and traceroutes are left `untested` so live
   * grading after each command never sends traffic the learner did not ask for.
   */
  grade({ probes = false } = {}): ObjectiveResult[] {
    return this.lab.objectives.map((objective, index) => {
      const { check } = objective;
      if (check.type === 'quiz') {
        const answer = this.answers.get(index);
        if (answer === undefined) return { objective, status: 'untested' };
        return answer === check.answer ? { objective, status: 'pass' } : { objective, status: 'fail', detail: 'Not quite. Try again.' };
      }
      if (!probes && PROBE_CHECKS.includes(check.type)) return { objective, status: 'untested' };
      try {
        const r = evaluate(check, (name) => this.device(name));
        return { objective, status: r.pass ? 'pass' : 'fail', detail: r.detail };
      } catch (err) {
        return { objective, status: 'fail', detail: (err as Error).message };
      }
    });
  }

  /** Lets the clock run, a second at a time: 802.1X, tunnels and routing need a moment on a network just built. */
  settle(seconds: number): void {
    for (let k = 0; k < seconds; k++) this.topology.advance(1000);
  }

  /** Types the model answer into each device's shell, as a learner would. Quizzes get the right answer. */
  applySolution(): void {
    for (const [name, commands] of Object.entries(this.lab.solution)) {
      const shell = createShell(this.device(name));
      for (const raw of commands.trim().split('\n')) {
        const line = typed(shell, raw);
        const out = shell.execute(line);
        if (isShellError(out)) throw new Error(`${name}: "${line}" -> ${out}`);
      }
    }
    this.lab.objectives.forEach((o, i) => {
      if (o.check.type === 'quiz') this.answers.set(i, o.check.answer);
    });
  }
}

export function isComplete(results: ObjectiveResult[]): boolean {
  return results.every((r) => r.status === 'pass');
}
