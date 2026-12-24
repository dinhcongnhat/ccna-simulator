import { LightweightAp, IosDevice, Pc, runningConfig, WirelessController } from '@ccna-sim/engine';
import { DEVICE_PROFILES } from '@ccna-sim/device-catalog';
import { EngineAdapter } from '@ccna-sim/engine-adapter';
import { createEmptyPhysicalTopology, reducePhysicalCommand } from '@ccna-sim/lab-domain';
import { describe, expect, it } from 'vitest';
import { applyCommands, draftCommands, readConfig, readDraft } from '../src/features/config/model';
import { sectionsFor, type DeviceClass } from '../src/features/config/schema';

/** One device of a model, made the way the Data Center makes it. */
function place(profileId: string) {
  const adapter = new EngineAdapter();
  const made = reducePhysicalCommand(createEmptyPhysicalTopology(), { type: 'device.create', deviceId: 'd1', hostname: 'DUT', profileId });
  if (!made.ok) throw new Error(made.error.message);
  const done = adapter.reconcile(made.state);
  if (!done.ok) throw new Error(done.message);
  const device = [...adapter.topology.devices.values()][0]!;
  device.powered = true;
  const shell = adapter.shellFor('d1')!;
  const type = (...lines: string[]) => lines.map((l) => shell.execute(l)).join('\n');
  return { device, shell, type };
}

const models = DEVICE_PROFILES.filter((p) => p.engineFactoryKey).map((p) => [p.id, p.engineFactoryKey!] as const);
const ios = models.filter(([, k]) => ['router', 'switch', 'firewall'].includes(k));
const hosts = models.filter(([, k]) => !['router', 'switch', 'firewall', 'wlc', 'ap'].includes(k));

describe('every model of the catalogue: the forms and the command line show one device', () => {
  it.each(ios)('%s', (id, kind) => {
    const { device, shell, type } = place(id);
    const d = device as IosDevice;
    const blocks = sectionsFor(kind as DeviceClass).find((s) => s.id === { router: 'interfaces', switch: 'ports', firewall: 'fw-zones' }[kind])!.blocks;
    type('enable', '');
    expect(shell.prompt).toMatch(/#\s*$/);
    const physical = d.interfaces.filter((i) => /Ethernet|GigE/.test(i.name) && !i.name.includes('.'));
    expect(physical.length).toBeGreaterThan(0);

    // Form to command line, on every port.
    const before = readDraft(blocks, readConfig(d));
    const after = structuredClone(before);
    for (const p of physical) {
      const row = after[blocks[0]!.id]!.find((b) => Object.values(b.keys).includes(p.name));
      expect(row, `${p.name} has a form`).toBeDefined();
      const field = blocks[0]!.items.find((i) => /desc/i.test(i.id))!;
      row!.values[field.id] = field.type === 'value' ? { [field.params[0]!.key]: `GUI ${p.name}` } : `GUI ${p.name}`;
    }
    expect(applyCommands(d, draftCommands(blocks, before, after))).toEqual([]);
    type('terminal length 0', 'terminal pager 0');
    const shown = type('show running-config');
    for (const p of physical) expect(shown).toContain(`description GUI ${p.name}`);

    // Command line to form.
    const last = physical.at(-1)!;
    type('configure terminal', `interface ${last.name}`, 'description from the CLI', 'end');
    expect(JSON.stringify(readDraft(blocks, readConfig(d))[blocks[0]!.id])).toContain('from the CLI');
    expect(runningConfig(d)).toContain('description from the CLI');
  });

  it.each(hosts)('%s', (id) => {
    const { device, type } = place(id);
    const pc = device as Pc;
    pc.configure('10.20.30.40', 24, '10.20.30.1');
    const shown = type('ipconfig /all', 'ip addr', 'ip route', 'route print');
    expect(shown).toContain('10.20.30.40');
    expect(shown).toContain('10.20.30.1');
  });

  it('generic-ap', () => {
    const { device, type } = place('generic-ap');
    (device as LightweightAp).setStaticIp('10.20.30.41', 24, '10.20.30.1');
    expect(type('enable', '', 'show ip interface brief', 'show capwap client config')).toContain('10.20.30.41');
    expect(type('capwap ap ip address 10.20.30.42 255.255.255.0', 'show ip interface brief')).toContain('10.20.30.42');
  });

  it('generic-wlc-1u', () => {
    const { device, type } = place('generic-wlc-1u');
    const wlc = device as WirelessController;
    type('config wlan create 7 STAFF STAFF');
    expect([...wlc.wlans.values()].map((w) => w.ssid)).toContain('STAFF');
    expect(type('show wlan summary')).toContain('STAFF');
  });
});
