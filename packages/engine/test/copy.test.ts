import { describe, expect, it } from 'vitest';
import { IosDevice, LABS, LabRun, Pc, copyNetwork, evaluate, packetFate, suggestObjectives, type Check, type LabDefinition, type Topology } from '../src';
import enterprise_hq from '../../../docs/examples/enterprise-hq.cnetlab.json';
import three_branches from '../../../docs/examples/three-branches.cnetlab.json';
import enterprise_operations from '../../../docs/examples/enterprise-operations.cnetlab.json';
import office_hardware from '../../../docs/examples/office-hardware.cnetlab.json';
import wifi_enterprise from '../../../docs/examples/wifi-enterprise.cnetlab.json';
import phone_cme from '../../../docs/examples/phone-cme.cnetlab.json';
import web_dns from '../../../docs/examples/web-dns.cnetlab.json';
import { ios } from './helpers';

const EXAMPLES: Record<string, unknown> = { 'enterprise-hq': enterprise_hq, 'three-branches': three_branches, 'enterprise-operations': enterprise_operations, 'office-hardware': office_hardware, 'wifi-enterprise': wifi_enterprise, 'phone-cme': phone_cme, 'web-dns': web_dns };
const example = (name: string) => {
  const file = EXAMPLES[name] as { definition?: unknown; lab?: unknown };
  return new LabRun((file.definition ?? file.lab ?? file) as LabDefinition);
};
const holds = (t: Topology, c: Check) => evaluate(c, (n) => t.get(n)).pass;
/** Who can ping whom, and what the devices agreed on. */
function state(t: Topology, hosts: number): string[] {
  const pcs = [...t.devices.values()].filter((d): d is Pc => d instanceof Pc && !!d.nic.ip && d.kind !== 'ap').slice(0, hosts);
  const pings = pcs.flatMap((a) => pcs.filter((b) => b !== a).map((b) => `${a.hostname} ${a.nic.ip!.address} -> ${b.nic.ip!.address} ${holds(t, { type: 'ping', from: a.hostname, to: b.nic.ip!.address, expect: 'success' })}`));
  return [...pings, ...suggestObjectives(t).map((s) => s.text)].sort();
}

describe('a copy of a network', () => {
  it.each(Object.keys(EXAMPLES))('behaves like %s', (name) => {
    const run = example(name);
    run.settle(40);
    const copy = copyNetwork(run.topology).topology;
    for (let k = 0; k < 40; k++) copy.advance(1000);
    expect(state(copy, 6)).toEqual(state(run.topology, 6));
  }, 60_000);

  it('keeps faults, and nothing done to it reaches the original', () => {
    const lab = LABS.find((l) => l.id === 'router-on-a-stick')!;
    const run = new LabRun(lab);
    run.applySolution();
    const [sw, pc] = [run.device('SW1'), run.device('PC1') as Pc];
    ios(sw, 'configure terminal\ninterface g0/8\nshutdown\nend');
    const { topology, twin } = copyNetwork(run.topology);
    const ping: Check = { type: 'ping', from: 'PC1', to: (run.device('PC2') as Pc).nic.ip!.address, expect: 'success' };
    expect(holds(topology, ping)).toBe(false);
    ios(twin.get(sw)!, 'configure terminal\ninterface g0/8\nno shutdown\nend');
    expect(holds(topology, ping)).toBe(true);
    expect(holds(run.topology, ping)).toBe(false);
    expect(twin.get(pc)!.interfaces[0]!.mac).toBe(pc.nic.mac);
  });

  it('takes the saved configuration along, not only the running one', () => {
    const run = new LabRun(LABS.find((l) => l.id === 'password-recovery')!);
    const r1 = copyNetwork(run.topology).twin.get(run.device('R1')) as IosDevice;
    expect(r1.startupConfig).toContain('interface Loopback0');
    expect(r1.startupConfig).toBe((run.device('R1') as IosDevice).startupConfig);
  });

  it('keeps a device that is switched off, off', () => {
    const run = example('web-dns');
    const d = [...run.topology.devices.values()][0]!;
    d.powered = false;
    expect(copyNetwork(run.topology).twin.get(d)!.powered).toBe(false);
  });
});

describe('what became of a packet', () => {
  it('names the ACL line, the missing route and the silent neighbor, and nothing when nobody watches', () => {
    const lab = LABS.find((l) => l.id === 'router-on-a-stick')!;
    const run = new LabRun(lab);
    run.applySolution();
    const pc = run.device('PC1') as Pc;
    const to = (run.device('PC2') as Pc).nic.ip!.address;
    const r = run.device('R1');
    const sub = r.interfaces.find((i) => i.kind === 'subinterface')!.name;
    const why = (dst: string) => [...new Set(packetFate.watch(() => {
      pc.pingAny(dst, 3);
      run.topology.run();
    }).map((d) => `${d.device.hostname}: ${d.why}`))];
    why(to);
    expect(why(to)).toEqual([]);
    expect(why('203.0.113.9')).toEqual(['R1: no route to 203.0.113.9']);
    ios(r, `configure terminal\naccess-list 101 deny icmp any host ${to}\naccess-list 101 permit ip any any\ninterface ${sub}\nip access-group 101 in\nend`);
    expect(why(to)).toEqual([`R1: ACL 101 (in) refuses it: 10 deny icmp any host ${to}`]);
    expect(packetFate.watching).toBe(false);
  });
});
