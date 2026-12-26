import { describe, expect, it } from 'vitest';
import { AcademyCheckSchema, type AcademyCheck, type AcademyObjective } from '@ccna-sim/contracts';
import { planRackKit } from '@ccna-sim/lab-domain';
import { LabSessionRuntime } from '../src';

describe('network checks in graded labs', () => {
  it('grades routing, redundancy and firewall policy on the running network', () => {
    const rt = new LabSessionRuntime({ sessionId: 's-net-checks' });
    for (const kit of ['security', 'core'] as const) {
      expect(rt.execute({ type: 'batch', commands: planRackKit(rt.currentPhysical, kit, kit, rt.freeSite()).commands }).ok).toBe(true);
    }
    for (let k = 0; k < 40; k++) rt.engineAdapter.topology.advance(1000);
    const grade = (check: Record<string, unknown>) => {
      const objective: AcademyObjective = { id: 'o', points: 10, check: AcademyCheckSchema.parse({ type: 'network', check }) as AcademyCheck };
      const r = rt.grade({ objectives: [objective] }).results[0]!;
      return `${r.status}: ${r.observed}`;
    };
    const policy = { type: 'firewallPolicy', device: 'security-fw1', zone: 'outside', protocol: 'tcp', from: '198.51.1.1', to: '203.0.1.10' };
    expect(grade({ ...policy, port: 443, expect: 'allow' })).toMatch(/^pass/);
    expect(grade({ ...policy, port: 22, expect: 'drop' })).toMatch(/^pass/);
    expect(grade({ ...policy, port: 22, expect: 'allow' })).toMatch(/^fail: FW1 drops tcp/);
    expect(grade({ type: 'failover', device: 'security-fw2', role: 'standby' })).toMatch(/^pass/);
    expect(grade({ type: 'firewallZone', device: 'security-fw1', interface: 'Gi0/2', zone: 'dmz', level: 50 })).toMatch(/^pass/);
    expect(grade({ type: 'ping', from: 'security-pc', to: '198.51.1.1', expect: 'success' })).toMatch(/^pass/);
    // The core switch of the kit runs OSPF: a check a router-only grader used to refuse.
    expect(grade({ type: 'ospfNeighbor', device: 'core-core1', neighbor: '10.102.255.1' })).toMatch(/^pass/);
    expect(grade({ type: 'eigrpNeighbor', device: 'core-r1', as: 10, neighbor: '10.102.0.2' })).toMatch(/^fail: EIGRP 10 is not running/);
    // A router ends IPsec tunnels as well as a firewall does; a switch does not.
    expect(grade({ type: 'vpnTunnel', device: 'core-r1', peer: '192.0.2.1' })).toMatch(/^fail: R2 has no tunnel up to 192\.0\.2\.1/);
    expect(grade({ type: 'vpnTunnel', device: 'core-core1', peer: '192.0.2.1' })).toMatch(/not a firewall/);
    expect(AcademyCheckSchema.safeParse({ type: 'network', check: { type: 'quiz', question: 'x' } }).success).toBe(false);
  });
});
