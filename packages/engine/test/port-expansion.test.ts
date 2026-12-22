import { describe, expect, it } from 'vitest';
import { CliSession, LabRun, Router, Switch, Topology, type LabDefinition } from '../src';

describe('adding ports to switches and routers', () => {
  it('appends switch ports ahead of the SVI and keeps them usable', () => {
    const t = new Topology();
    const sw = t.add(new Switch('SW1'));
    const added = sw.addPorts(16);
    expect(added.map((p) => p.name)).toContain('GigabitEthernet0/24');
    expect(sw.ports).toHaveLength(24);
    const names = sw.interfaces.map((i) => i.name);
    expect(names.indexOf('GigabitEthernet0/24')).toBeLessThan(names.indexOf('Vlan1'));
    const cli = new CliSession(sw, { loggedIn: true });
    cli.execute('enable');
    cli.execute('conf t');
    expect(cli.execute('interface g0/20')).toBe('');
    expect(cli.execute('switchport mode access')).toBe('');
  });

  it('refuses to grow past the model limit', () => {
    const sw = new Switch('SW1', 48);
    expect(() => sw.addPorts(1)).toThrow(/at most 48/);
    const r = new Router('R1');
    r.addPorts(5);
    expect(() => r.addPorts(1)).toThrow(/at most 8/);
  });

  it('adds router ports shut down and keeps them across a reload', () => {
    const t = new Topology();
    const r = t.add(new Router('R1'));
    const [p] = r.addPorts(1);
    expect(p!.name).toBe('GigabitEthernet0/3');
    expect(p!.adminUp).toBe(false);
    r.reload('power-on');
    expect(r.interfaces.filter((i) => i.kind === 'physical')).toHaveLength(4);
  });

  it('builds lab devices with the port count the spec asks for', () => {
    const lab: LabDefinition = {
      id: 'ports-test',
      title: 'Ports',
      domain: '2.0',
      blueprint: ['2.0'],
      difficulty: 1,
      kind: 'config',
      summary: 'x',
      briefing: 'x',
      topology: {
        devices: [
          { hostname: 'SW1', kind: 'switch', at: [0, 0], ports: 24 },
          { hostname: 'R1', kind: 'router', at: [0, 100], ports: 4 },
        ],
        links: [['SW1 g0/24', 'R1 g0/3']],
      },
      objectives: [],
      solution: {},
    } as unknown as LabDefinition;
    const run = new LabRun(lab);
    expect((run.device('SW1') as Switch).ports).toHaveLength(24);
    expect(run.device('R1').interfaces.filter((i) => i.kind === 'physical')).toHaveLength(4);
    expect(run.topology.links).toHaveLength(1);
  });
});
