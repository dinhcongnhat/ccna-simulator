import { captureDevice, configFile, configureDevice, IosDevice, Pc, startClients, Switch, type DeviceSpec, type SavedMember } from '@ccna-sim/engine';
import {
  ADAPTER_REVISION,
  CommandSchema,
  PINNED_UPSTREAM_COMMIT,
  RequestEnvelopeSchema,
  SNAPSHOT_SCHEMA_VERSION,
  parseSnapshotJson,
  share,
  type AcademyObjective,
  type DeviceReplayConfig,
  type DomainCommand,
  type Id,
  type LabGradeReport,
  type LabSnapshotV1,
  type PhysicalTopology,
  type RequestEnvelope,
  type ResultEnvelope,
  type SessionProjection,
} from '@ccna-sim/contracts';
import {
  EngineAdapter,
  applyDefaultDemoConfigs,
  buildVerticalSliceRackLab,
  gradeAcademyObjectives,
} from '@ccna-sim/engine-adapter';
import {
  HALL_OBJECTIVES,
  MAX_KIT_SITE,
  createEmptyPhysicalTopology,
  planHall,
  reducePhysicalCommand,
} from '@ccna-sim/lab-domain';

const MAX_UNDO_DEPTH = 60;
const MAX_DEDUP_CACHE = 200;

export interface LabRuntimeOptions {
  sessionId?: Id;
  title?: string;
  seed?: number;
  templateId?: Id;
  templateVersion?: number;
  physical?: PhysicalTopology;
  objectives?: AcademyObjective[];
  adapter?: EngineAdapter;
}

/**
 * Single authoritative session runtime owning physical graph, engine adapter, revision counter,
 * request deduplication, scoped physical undo/redo, deterministic snapshot/replay, and grading.
 * Runs identically in a browser Web Worker, main thread fallback, Vitest, or the Node.js server grader.
 */
export class LabSessionRuntime {
  readonly sessionId: Id;
  title: string;
  seed: number;
  templateId?: Id;
  templateVersion?: number;

  private physical: PhysicalTopology;
  private adapter: EngineAdapter;
  private objectives: AcademyObjective[];
  private revision = 0;
  /** Settings of the last loaded snapshot that a device refused. */
  readonly restoreProblems: string[] = [];

  private readonly undoStack: PhysicalTopology[] = [];
  private readonly redoStack: PhysicalTopology[] = [];
  private readonly cliLogByDevice = new Map<Id, string[]>();
  private readonly recentResults = new Map<Id, ResultEnvelope>();
  private projected?: SessionProjection;

  constructor(options: LabRuntimeOptions = {}) {
    this.sessionId = options.sessionId ?? 'session-main';
    this.title = options.title ?? 'OneNetLab Lab';
    this.seed = options.seed ?? 42;
    this.templateId = options.templateId;
    this.templateVersion = options.templateVersion;
    this.physical = options.physical ?? createEmptyPhysicalTopology();
    this.objectives = options.objectives ?? [];
    this.adapter = options.adapter ?? new EngineAdapter();
    if (!options.adapter) {
      this.adapter.reconcile(this.physical);
    }
  }

  /** Creates a ready-to-use runtime preloaded with the flagship 42U Rack Inter-VLAN vertical slice. */
  static createVerticalSliceDemo(sessionId = 'demo-rack-42u'): LabSessionRuntime {
    const loaded = buildVerticalSliceRackLab();
    applyDefaultDemoConfigs(loaded.adapter);
    return new LabSessionRuntime({
      sessionId,
      title: loaded.title,
      seed: loaded.seed,
      templateId: 'rack-vlan-vertical-slice',
      templateVersion: 1,
      physical: loaded.physical,
      objectives: loaded.objectives,
      adapter: loaded.adapter,
    });
  }

  /** The room the Data Center opens with: three cabinets, cabled, configured and saved. */
  static createHall(sessionId = 'datacenter-hall'): LabSessionRuntime {
    const rt = new LabSessionRuntime({ sessionId, title: 'Data Center: 3 racks', templateId: 'datacenter-hall', templateVersion: 1, objectives: structuredClone(HALL_OBJECTIVES) });
    const built = rt.execute({ type: 'batch', commands: planHall() });
    if (!built.ok) throw new Error(built.error?.message);
    rt.saveConfigurations();
    rt.undoStack.length = 0;
    return rt;
  }

  /** `write memory` on every router, switch and firewall. */
  saveConfigurations(): void {
    for (const pdev of this.physical.devices) {
      const eng = this.adapter.ownDevice(pdev.id);
      if (!(eng instanceof IosDevice)) continue;
      eng.startupConfig = configFile(eng);
      eng.configDirty = false;
    }
  }

  get currentRevision(): number {
    return this.revision;
  }

  get currentPhysical(): PhysicalTopology {
    return this.physical;
  }

  get currentObjectives(): AcademyObjective[] {
    return this.objectives;
  }

  get engineAdapter(): EngineAdapter {
    return this.adapter;
  }

  /** What the views draw. A device, port or cable that looks the same as last time is the same object as last time. */
  getProjection(): SessionProjection {
    const now = this.adapter.buildProjection(this.physical, {
      sessionId: this.sessionId,
      revision: this.revision,
      undoDepth: this.undoStack.length,
      redoDepth: this.redoStack.length,
    });
    return (this.projected = share(this.projected, now));
  }

  setObjectives(objectives: AcademyObjective[]): void {
    this.objectives = objectives;
  }

  /** Processes a validated, revision-checked RequestEnvelope with idempotent requestId deduplication. */
  dispatch(rawRequest: RequestEnvelope): ResultEnvelope {
    const parsedReq = RequestEnvelopeSchema.safeParse(rawRequest);
    if (!parsedReq.success) {
      return {
        requestId: rawRequest?.requestId ?? 'invalid',
        revision: this.revision,
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: parsedReq.error.issues[0]?.message ?? 'Invalid command envelope.',
        },
      };
    }

    const req = parsedReq.data;
    const cached = this.recentResults.get(req.requestId);
    if (cached) return cached;

    if (req.expectedRevision >= 0 && req.expectedRevision !== this.revision) {
      return {
        requestId: req.requestId,
        revision: this.revision,
        ok: false,
        error: {
          code: 'REVISION_CONFLICT',
          message: `Stale revision ${req.expectedRevision}; current session revision is ${this.revision}. Resync projection and retry.`,
        },
        projection: this.getProjection(),
      };
    }

    const result = this.executeCommand(req.requestId, req.command);
    this.recentResults.set(req.requestId, result);
    if (this.recentResults.size > MAX_DEDUP_CACHE) {
      const oldest = this.recentResults.keys().next().value;
      if (oldest) this.recentResults.delete(oldest);
    }
    return result;
  }

  /** Convenience helper for direct in-process execution with automatic revision matching. */
  execute(command: DomainCommand, requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`): ResultEnvelope {
    const parsed = CommandSchema.safeParse(command);
    if (!parsed.success) {
      return {
        requestId,
        revision: this.revision,
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: parsed.error.issues[0]?.message ?? 'Invalid command.',
        },
      };
    }
    return this.dispatch({
      sessionId: this.sessionId,
      requestId,
      expectedRevision: this.revision,
      command: parsed.data,
    });
  }

  /**
   * Moves the simulated clock on by itself, as wall time does. Not a change the user made: the
   * revision, the undo history and autosave stay as they are. True when the network reacted.
   */
  tick(ms: number): boolean {
    return this.adapter.topology.advance(ms);
  }

  private executeCommand(requestId: Id, command: DomainCommand): ResultEnvelope {
    // 1. CLI execution commands
    if (command.type === 'cli.execute') {
      const res = this.adapter.executeCli(this.physical, command.deviceId, command.line, command.sessionId);
      if (!res.ok) {
        return {
          requestId,
          revision: this.revision,
          ok: false,
          error: { code: res.code, message: res.message },
        };
      }
      // Record accepted CLI command for deterministic snapshot replay
      const log = this.cliLogByDevice.get(command.deviceId) ?? [];
      log.push(command.line);
      this.cliLogByDevice.set(command.deviceId, log);

      // Keep physical device hostname synced when renamed via IOS `hostname` command (A11)
      if (res.renamedTo) {
        this.physical = {
          ...this.physical,
          devices: this.physical.devices.map((d) =>
            d.id === this.adapter.leadId(command.deviceId) ? { ...d, hostname: res.renamedTo! } : d,
          ),
        };
      }

      this.revision++;
      return {
        requestId,
        revision: this.revision,
        ok: true,
        projection: this.getProjection(),
        cli: {
          deviceId: command.deviceId,
          sessionId: command.sessionId,
          line: command.line,
          output: res.output,
          prompt: res.prompt,
          masked: res.masked,
          instantHelp: res.instantHelp,
          sequence: res.sequence,
        },
      };
    }

    if (command.type === 'cli.sendBreak') {
      const output = this.adapter.sendBreak(command.deviceId, command.sessionId);
      const shell = this.adapter.shellFor(command.deviceId, command.sessionId);
      this.revision++;
      return {
        requestId,
        revision: this.revision,
        ok: true,
        projection: this.getProjection(),
        cli: {
          deviceId: command.deviceId,
          sessionId: command.sessionId,
          line: '^Break',
          output,
          prompt: shell?.prompt ?? '',
          masked: Boolean(shell?.masked),
          instantHelp: Boolean(shell?.instantHelp),
          sequence: this.revision,
        },
      };
    }

    // 2. Simulation virtual-time commands (bounded event budgets)
    if (command.type === 'sim.step') {
      let ran = 0;
      while (ran < command.eventBudget && this.adapter.topology.scheduler.step()) ran++;
      this.revision++;
      return { requestId, revision: this.revision, ok: true, projection: this.getProjection() };
    }

    if (command.type === 'sim.advance') {
      this.tick(command.ms);
      return { requestId, revision: this.revision, ok: true, projection: this.getProjection() };
    }

    if (command.type === 'sim.converge') {
      this.adapter.topology.converge(command.maxRounds);
      this.revision++;
      return { requestId, revision: this.revision, ok: true, projection: this.getProjection() };
    }

    // 3. Scoped physical/layout Undo & Redo (intentionally does NOT silently undo IOS CLI state)
    if (command.type === 'history.undo') {
      const prev = this.undoStack.pop();
      if (!prev) {
        return {
          requestId,
          revision: this.revision,
          ok: false,
          error: { code: 'NOTHING_TO_UNDO', message: 'Nothing to undo.' },
        };
      }
      const current = this.physical;
      const rec = this.adapter.reconcile(prev, { bringBack: true });
      if (!rec.ok) {
        this.undoStack.push(prev);
        return {
          requestId,
          revision: this.revision,
          ok: false,
          error: { code: 'ENGINE_MUTATION_FAILED', message: rec.message },
        };
      }
      this.redoStack.push(current);
      this.physical = prev;
      this.revision++;
      return { requestId, revision: this.revision, ok: true, projection: this.getProjection() };
    }

    if (command.type === 'history.redo') {
      const next = this.redoStack.pop();
      if (!next) {
        return {
          requestId,
          revision: this.revision,
          ok: false,
          error: { code: 'NOTHING_TO_REDO', message: 'Nothing to redo.' },
        };
      }
      const current = this.physical;
      const rec = this.adapter.reconcile(next, { bringBack: true });
      if (!rec.ok) {
        this.redoStack.push(next);
        return {
          requestId,
          revision: this.revision,
          ok: false,
          error: { code: 'ENGINE_MUTATION_FAILED', message: rec.message },
        };
      }
      this.undoStack.push(current);
      this.physical = next;
      this.revision++;
      return { requestId, revision: this.revision, ok: true, projection: this.getProjection() };
    }

    // 4. Physical / Rack / Cable / Power domain commands
    const reduced = reducePhysicalCommand(this.physical, command);
    if (!reduced.ok) {
      return {
        requestId,
        revision: this.revision,
        ok: false,
        error: reduced.error,
      };
    }

    if (reduced.mutatesEngine) {
      const reconciled = this.adapter.reconcile(reduced.state);
      if (!reconciled.ok) {
        // Whatever it had done by then is undone.
        this.adapter.reconcile(this.physical, { bringBack: true });
        return {
          requestId,
          revision: this.revision,
          ok: false,
          error: { code: 'ENGINE_MUTATION_FAILED', message: reconciled.message },
        };
      }
    }

    const refused = this.configureDevices(command);
    if (refused) {
      this.adapter.reconcile(this.physical, { bringBack: true });
      return { requestId, revision: this.revision, ok: false, error: { code: 'ENGINE_MUTATION_FAILED', message: refused } };
    }

    if (reduced.undoable) {
      this.undoStack.push(this.physical);
      if (this.undoStack.length > MAX_UNDO_DEPTH) this.undoStack.shift();
      this.redoStack.length = 0;
    }

    this.physical = reduced.state;
    this.revision++;
    return {
      requestId,
      revision: this.revision,
      ok: true,
      projection: this.getProjection(),
      autoArrangeReport: reduced.autoArrangeReport,
    };
  }

  /** Applies the `device.configure` steps of a command. Returns what went wrong, if anything did. */
  private configureDevices(command: DomainCommand): string | undefined {
    const steps = (command.type === 'batch' ? command.commands : [command]).filter((c) => c.type === 'device.configure');
    if (!steps.length) return undefined;
    const pairs = steps.flatMap((c) => {
      const device = this.adapter.getEngineDevice(c.deviceId);
      return device ? [{ device, spec: c.spec as Partial<DeviceSpec> }] : [];
    });
    try {
      // Switches first: hosts and routers then come up in the right VLANs.
      const order = [...pairs].sort((a, b) => Number(b.device instanceof Switch) - Number(a.device instanceof Switch));
      this.adapter.topology.hold(() => {
        for (const { device, spec } of order) configureDevice(device, spec);
      });
      for (const { device, spec } of pairs) startClients(device, spec);
      this.adapter.topology.converge();
      return undefined;
    } catch (err) {
      return (err as Error).message;
    }
  }

  /** What is configured on a device, ready for `device.configure` on another of the same kind. */
  deviceSpec(deviceId: Id): Record<string, unknown> | undefined {
    const device = this.adapter.ownDevice(deviceId);
    if (!device) return undefined;
    // A copy keeps its own name, address on the wire and log.
    const { hostname, kind, mac, log, ports, layout, nic, optics, icon, ...spec } = captureDevice(device);
    void [hostname, kind, mac, log, ports, layout, nic, optics, icon];
    if (spec.config && device instanceof IosDevice) spec.config = spec.config.split('\n').filter((l) => !/^hostname /.test(l)).join('\n');
    return JSON.parse(JSON.stringify(spec)) as Record<string, unknown>;
  }

  /** The first site number (10.<100 + site>.0.0/16) no device has an address of, for a configured rack kit. */
  freeSite(): number | undefined {
    const used = new Set([...this.adapter.topology.devices.values()].flatMap((d) => d.interfaces.flatMap((i) => (i.ip ? [i.ip.address.split('.').slice(0, 2).join('.')] : []))));
    for (let site = 1; site <= MAX_KIT_SITE; site++) if (!used.has(`10.${100 + site}`)) return site;
    return undefined;
  }

  /** Grades current session objectives (client practice or server authoritative mode). */
  grade(options: { mode?: 'practice' | 'authoritative-exam'; runProbes?: boolean; objectives?: AcademyObjective[] } = {}): LabGradeReport {
    const targets = options.objectives ?? this.objectives;
    return gradeAcademyObjectives(this.adapter, this.physical, targets, {
      mode: options.mode ?? 'practice',
      runProbes: options.runProbes ?? true,
    });
  }

  /** Exports a deterministic, schema-versioned LabSnapshotV1 (never includes private exam solutions). */
  exportSnapshot(): LabSnapshotV1 {
    const deviceConfigs: DeviceReplayConfig[] = [];
    for (const pdev of this.physical.devices) {
      const eng = this.adapter.ownDevice(pdev.id);
      if (!eng) continue;
      const cliCommands = [...(this.cliLogByDevice.get(pdev.id) ?? [])];
      const entry: DeviceReplayConfig = {
        deviceId: pdev.id,
        cliCommands,
      };
      if (eng instanceof Pc && eng.nic.ip && !eng.dhcp) {
        entry.ipv4 = {
          address: eng.nic.ip.address,
          prefix: eng.nic.ip.prefix,
          gateway: eng.gateway,
        };
      }
      if (!(eng instanceof IosDevice)) {
        const { hostname, kind, ...host } = captureDevice(eng);
        void [hostname, kind];
        entry.host = JSON.parse(JSON.stringify(host)) as Record<string, unknown>;
      }
      if (eng instanceof IosDevice) {
        entry.runningConfigText = this.adapter.exportDeviceRunningConfig(pdev.id);
        if (eng.startupConfig !== undefined) {
          entry.startupConfig = eng.startupConfig;
        }
        const log = eng.syslog.saved();
        if (log.length) entry.log = log;
        // Member numbers and priorities are kept by the switches, not by the configuration.
        if (eng instanceof Switch && eng.stack) entry.host = { stack: eng.stack.save() };
      }
      if (eng instanceof Switch) {
        entry.vlans = [...eng.vlans.entries()];
      }
      deviceConfigs.push(entry);
    }

    return {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      engineVersion: {
        upstreamCommit: PINNED_UPSTREAM_COMMIT,
        adapterRevision: ADAPTER_REVISION,
      },
      templateId: this.templateId,
      templateVersion: this.templateVersion,
      title: this.title,
      seed: this.seed,
      savedAt: Date.now(),
      revision: this.revision,
      physical: structuredClone(this.physical),
      deviceConfigs,
      objectives: structuredClone(this.objectives),
      restorePolicy: {
        restoresConfigAndTopology: true,
        transientProtocolState: 'rebuilt-via-deterministic-convergence',
        notes:
          'Snapshot restores racks, placements, cables, passive patch pairs, power/console wiring, device configs, and accepted CLI commands. Dynamic ARP/MAC/OSPF/STP/timer transient states are rebuilt deterministically via topology convergence after replay.',
      },
    };
  }

  /** Restores a full session deterministically from a validated LabSnapshotV1. */
  loadSnapshot(snapshot: LabSnapshotV1): SessionProjection {
    const freshAdapter = new EngineAdapter();
    const rec = freshAdapter.reconcile(snapshot.physical);
    if (!rec.ok) {
      throw new Error(`Snapshot topology reconciliation failed: ${rec.message}`);
    }

    this.cliLogByDevice.clear();
    this.restoreProblems.length = 0;
    freshAdapter.topology.hold(() => {
      for (const cfg of snapshot.deviceConfigs) {
        const eng = freshAdapter.ownDevice(cfg.deviceId);
        if (!eng) continue;
        if (cfg.host && !(eng instanceof IosDevice)) {
          try {
            configureDevice(eng, cfg.host as Partial<DeviceSpec>);
          } catch (err) {
            // One bad setting must not cost the whole lab.
            this.restoreProblems.push((err as Error).message);
          }
          if (cfg.cliCommands.length > 0) this.cliLogByDevice.set(cfg.deviceId, [...cfg.cliCommands]);
          continue;
        }
        if (cfg.ipv4 && eng instanceof Pc) {
          eng.configure(cfg.ipv4.address, cfg.ipv4.prefix, cfg.ipv4.gateway);
        }
        if (cfg.startupConfig !== undefined && eng instanceof IosDevice) {
          eng.startupConfig = cfg.startupConfig;
        }
        if (eng instanceof Switch && Array.isArray(cfg.host?.stack)) eng.stack?.restore(cfg.host.stack as SavedMember[]);
        if (eng instanceof Switch && cfg.vlans) {
          for (const [vid, vname] of cfg.vlans) {
            eng.vlans.set(vid, vname);
          }
        }
        if (cfg.runningConfigText && eng instanceof IosDevice) {
          IosDevice.applyConfig?.(eng, cfg.runningConfigText);
        } else if (cfg.cliCommands.length > 0) {
          freshAdapter.replayConfigCommands(cfg.deviceId, cfg.cliCommands);
        }
        if (cfg.cliCommands.length > 0) {
          this.cliLogByDevice.set(cfg.deviceId, [...cfg.cliCommands]);
        }
      }
    });

    // Reconcile power & converge deterministically after replaying all configs
    freshAdapter.reconcile(snapshot.physical);
    for (const cfg of snapshot.deviceConfigs) {
      const eng = freshAdapter.getEngineDevice(cfg.deviceId);
      if (cfg.log && eng instanceof IosDevice) eng.syslog.restore(cfg.log);
      if (cfg.host && eng) startClients(eng, cfg.host as Partial<DeviceSpec>);
    }

    this.adapter = freshAdapter;
    this.physical = structuredClone(snapshot.physical);
    this.objectives = structuredClone(snapshot.objectives);
    this.title = snapshot.title;
    this.seed = snapshot.seed;
    this.templateId = snapshot.templateId;
    this.templateVersion = snapshot.templateVersion;
    this.revision = snapshot.revision + 1;
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.recentResults.clear();

    return this.getProjection();
  }

  /** Parses, migrates, and loads a raw JSON snapshot string safely with size & version checks. */
  loadSnapshotJson(jsonText: string): { ok: true; projection: SessionProjection } | { ok: false; code: string; message: string } {
    const parsed = parseSnapshotJson(jsonText);
    if (!parsed.ok) return parsed;
    try {
      const projection = this.loadSnapshot(parsed.snapshot);
      return { ok: true, projection };
    } catch (err) {
      return { ok: false, code: 'VALIDATION_ERROR', message: (err as Error).message };
    }
  }
}
