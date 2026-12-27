import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CliSession, LABS, LabRun, Pc, createShell, type Device, type LabDefinition } from '@ccna-sim/engine';
import { Workbench, askNori, commandBlocks, dhcpJourney, journey, networkFindings, type NoriQuestion } from '../src/index';

const solved = (id: string) => {
  const run = new LabRun(LABS.find((l) => l.id === id)!);
  run.applySolution();
  run.settle(40);
  return run;
};
const example = (name: string) => {
  const file = JSON.parse(readFileSync(new URL(`../../../docs/examples/${name}.cnetlab.json`, import.meta.url), 'utf8'));
  return new LabRun((file.definition ?? file.lab ?? file) as LabDefinition);
};
const ios = (d: Device, ...lines: string[]) => {
  const s = new CliSession(d as never, { loggedIn: true, privilege: 15 });
  s.mode = 'privileged';
  for (const l of ['configure terminal', ...lines, 'end']) s.execute(l);
};
/** Two switches' worth of trouble: PC1 in VLAN 10 and PC2 in VLAN 20 behind one router, whose trunk is shut. */
const broken = () => {
  const run = solved('router-on-a-stick');
  ios(run.device('SW1'), 'interface GigabitEthernet0/8', 'shutdown');
  return run;
};
const REPAIR = 'The port is shut.\n```SW1\nconfigure terminal\ninterface GigabitEthernet0/8\nno shutdown\nend\n```';

describe('the way of a packet', () => {
  it('names the port that is shut, and the whole path once it works', () => {
    const run = broken();
    const lost = journey(run.topology, run.device('PC1'), 'PC2');
    expect(lost.ok).toBe(false);
    expect(lost.cause).toContain('SW1 Gi0/8 is shut down');
    ios(run.device('SW1'), 'interface GigabitEthernet0/8', 'no shutdown');
    run.settle(40);
    const found = journey(run.topology, run.device('PC1'), 'PC2');
    expect(found.ok).toBe(true);
    expect(found.lines[0]).toMatch(/PC1 Eth0 > .*SW1.*R1.*SW1.* PC2/);
  });

  it('says what is wrong with a host before anything is sent', () => {
    const run = solved('router-on-a-stick');
    const pc = run.device('PC1') as Pc;
    const { address, prefix } = pc.nic.ip!;
    const why = () => journey(run.topology, pc, 'PC2').cause;
    pc.configure(address, prefix, undefined);
    expect(why()).toContain('has no default gateway');
    pc.configure(address, prefix, '172.31.0.1');
    expect(why()).toContain('outside its own subnet');
    expect(journey(run.topology, pc, 'NOBODY').cause).toContain('no device or address');
  });

  it('tells a rule from a fault, and a missing route from one that NAT hides', () => {
    const acl = solved('router-on-a-stick');
    ios(acl.device('R1'), 'access-list 150 deny icmp any any', 'interface GigabitEthernet0/0.10', 'ip access-group 150 in');
    const stopped = journey(acl.topology, acl.device('PC1'), 'PC2');
    expect(stopped.choice).toBe(true);
    expect(stopped.cause).toMatch(/ACL.*150/);
    const ospf = solved('ospf-single-area');
    const hosts = [...ospf.topology.devices.values()].filter((d): d is Pc => d instanceof Pc);
    const far = [...ospf.topology.devices.values()].find((d) => d.hostname === 'R3') ?? ospf.device('R2');
    ios(far, 'no router ospf 1');
    ospf.settle(60);
    const gone = journey(ospf.topology, hosts[0]!, hosts.at(-1)!.hostname);
    expect(gone.ok).toBe(false);
    expect(gone.choice).toBeUndefined();
    expect(gone.cause).toContain('no route to');
  });

  it('finds a NAT rule that is missing, on a network with a provider, a dialled line and more than eight subnets', () => {
    const run = example('enterprise-operations');
    run.settle(60);
    expect(networkFindings(run.topology).filter((f) => f.severity !== 'info')).toEqual([]);
    const pc = run.device('PC-AN');
    expect(journey(run.topology, pc, 'INET').ok).toBe(true);
    // This one has its address on the PPPoE connection, not on its network card.
    expect(journey(run.topology, run.device('PC-BINH'), 'INET').ok).toBe(true);
    ios(run.device('WIFI-NHA-AN'), 'no ip nat inside source list 1 interface Dialer1 overload');
    const lost = journey(run.topology, pc, 'INET');
    expect(lost.ok).toBe(false);
    expect(lost.choice).toBeUndefined();
    expect(lost.cause).toMatch(/WIFI-NHA-AN .*NAT outside.*untranslated: it has no "ip nat inside source" rule/);
    expect(networkFindings(run.topology).map((f) => f.message).join('\n')).toMatch(/WIFI-NHA-AN has NAT inside .*nothing is translated/);
    expect(new Workbench({ topology: run.topology }).survey('')).toMatch(/FAIL[^\n]*PC-AN > INET/);
  }, 30_000);

  it('follows a DHCP request to the port that stops it', () => {
    const run = solved('dynamic-arp-inspection');
    ios(run.device('SW1'), 'interface GigabitEthernet0/2', 'switchport access vlan 1');
    const pc = run.device('PC2') as Pc;
    createShell(pc).execute('ipconfig /release');
    const lost = dhcpJourney(run.topology, pc);
    expect(lost.ok).toBe(false);
    expect(lost.lines[0]).toMatch(/DISCOVER in VLAN 1 .*VLAN 10, not of VLAN 1/);
  });
});

describe('the workbench', () => {
  it('measures, tries commands on a copy, and leaves the network of the learner alone', () => {
    const run = broken();
    const bench = new Workbench({ topology: run.topology });
    expect(bench.survey()).toMatch(/0 of 2 work[\s\S]*FAIL \(2\)[\s\S]*SW1 Gi0\/8 is shut down/);
    const out = bench.run(`path PC1 PC2\nSW1: show interfaces status\n${REPAIR}\nR9: show version`);
    expect(out).toContain('PC1 > PC2');
    expect(out).toContain('disabled');
    expect(out).toContain('2 of 2 work');
    expect(out).toContain('not understood: R9');
    expect(journey(run.topology, run.device('PC1'), 'PC2').ok).toBe(false);
    expect(bench.run('reset\nsurvey')).toContain('0 of 2 work');
  });

  it('types an answer on a fresh copy and says whether it is one', () => {
    const run = broken();
    const verdict = (answer: string, question = '') => {
      const b = new Workbench({ topology: run.topology });
      b.survey(question);
      return b.verify(answer, question);
    };
    expect(verdict(REPAIR)).toMatchObject({ tried: true, ok: true, before: 0, after: 2, pairs: 2, refused: [] });
    const wrong = verdict('```SW1\nconfigure terminal\ninterface GigabitEthernet0/1\nswitchport access vlan 20\nend\n```', 'PC1 không ping được PC2');
    expect(wrong).toMatchObject({ tried: true, ok: false });
    expect(wrong.text).toContain('STILL FAILS');
    const typo = verdict('```SW1\nconfigure terminal\ninterface GigabitEthernet0/8\nno shutdwon\nend\n```');
    expect(typo.ok).toBe(false);
    expect(typo.text).toMatch(/REFUSED[\s\S]*no shutdwon/);
    expect(verdict('Look at `show vlan brief` first.\n```SW1\nshow vlan brief\n```')).toMatchObject({ tried: false, ok: true });
  });

  it('notices an answer that forgets the commands which worked before', () => {
    const bench = new Workbench({ topology: broken().topology });
    bench.survey();
    bench.run(REPAIR);
    const v = bench.verify('Fixed: the port was shut.');
    expect(v).toMatchObject({ tried: false, ok: false });
    expect(v.text).toMatch(/no commands[\s\S]*```SW1[\s\S]*no shutdown/);
    expect(bench.verify(REPAIR).ok).toBe(true);
  });

  it('checks the objectives of a lab, also after the learner renamed a device', () => {
    const run = broken();
    ios(run.device('SW1'), 'hostname ACCESS');
    const bench = new Workbench({ topology: run.topology, objectives: run.lab.objectives, device: (n) => run.device(n) });
    bench.survey();
    const v = bench.verify(REPAIR.replace('```SW1', '```ACCESS'));
    expect(v.ok).toBe(true);
    expect(v.text).toMatch(/Objectives: (\d+)\/\1 pass/);
  });

  it('goes on after an answer that renames a device', () => {
    const run = broken();
    const bench = new Workbench({ topology: run.topology });
    bench.survey('PC1 PC2');
    const renamed = '```SW1\nconfigure terminal\nhostname ACCESS\nend\n```\n' + REPAIR;
    expect(bench.run(renamed, 'PC1 PC2')).not.toContain('not run');
    const v = bench.verify(renamed, 'PC1 PC2');
    expect(v).toMatchObject({ tried: true, ok: true, refused: [] });
    expect(v.after).toBeGreaterThan(v.before);
    expect(run.device('SW1').hostname).toBe('SW1');
  });

  it('refuses what never ends, shortens a configuration, and shows no password', () => {
    const run = solved('router-on-a-stick');
    ios(run.device('R1'), 'username admin password 0 Geheim123', 'enable password Geheim123');
    const bench = new Workbench({ topology: run.topology });
    const out = bench.run('PC1: ping -t 10.0.0.1\nR1: reload\nR1: show running-config');
    expect(out.match(/Not available on the workbench/g)?.length).toBeGreaterThanOrEqual(2);
    expect(out).toContain('GigabitEthernet0/0.10');
    expect(out).not.toMatch(/Geheim123|duplex auto/);
    expect(out.length).toBeLessThanOrEqual(11_500);
  });

  it('finds the device of a block that is not named in the usual way', () => {
    const names = ['R1', 'SW1'];
    expect(commandBlocks('```r1\nshow ip route\n```', names)).toEqual([{ device: 'R1', commands: ['show ip route'] }]);
    expect(commandBlocks('Trên **SW1**:\n```\nshow vlan\n```', names)[0]!.device).toBe('SW1');
    expect(commandBlocks('```text\nhello\n```', names)).toEqual([]);
  });
});

describe('faults that break no ping yet', () => {
  it('sees a second active gateway, a shut interface with an address and a mask that differs', () => {
    const run = solved('hsrp-basic');
    expect(networkFindings(run.topology).filter((f) => f.severity === 'error')).toEqual([]);
    const routers = [...run.topology.devices.values()].filter((d) => d.kind === 'router' && d.interfaces.some((i) => i.hsrp?.groups.length));
    const lan = routers[0]!.interfaces.find((i) => i.hsrp?.groups.length)!;
    ios(routers[0]!, `interface ${lan.name}`, `ip address ${lan.ip!.address} 255.255.255.128`, 'interface Loopback9', 'ip address 10.99.9.1 255.255.255.0', 'shutdown');
    run.settle(30);
    const found = networkFindings(run.topology).map((f) => f.message).join('\n');
    expect(found).toMatch(/Mask mismatch in one network/);
    expect(found).toContain('Loopback9 has the address 10.99.9.1/24 but is shut down');
  });
});

describe('a question in rounds', () => {
  const question: NoriQuestion = { place: 'lab', action: 'diagnose', language: 'vi', question: '', context: 'SW1', history: [] };
  /** A server that says one thing after the other. */
  const server = (...rounds: object[][]) => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      const next = rounds.shift();
      return next ? new Response(next.map((f) => `data: ${JSON.stringify(f)}\n\n`).join(''), { headers: { 'Content-Type': 'text/event-stream' } }) : Response.json({ code: 'NORI_FAILED', message: '' }, { status: 502 });
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  };
  const ask = async (s: ReturnType<typeof server>, verdicts: { ok: boolean; tried?: boolean }[]) => {
    let shown = '';
    const steps: string[] = [];
    const ran: string[] = [];
    const res = await askNori(question, {
      apiBase: '/api/v1',
      fetchImpl: s.fetchImpl,
      onText: (t) => (shown += t),
      onRestart: () => (shown = ''),
      onStep: (x) => steps.push(x),
      bench: {
        run: (script) => (ran.push(script), 'it works now'),
        verify: () => ({ tried: true, before: 0, after: 2, pairs: 2, text: 'what still fails', ...verdicts.shift()! }),
      },
    });
    return { res, shown, steps, ran };
  };

  it('runs what Nori asks for, checks the answer, and shows one text', async () => {
    const s = server([{ run: 'path PC1 PC2', turn: 'abc' }], [{ t: 'Cổng đang tắt.' }, { done: true, remaining: 9, turn: 'abc' }]);
    const { res, shown, steps, ran } = await ask(s, [{ ok: true }]);
    expect(res).toMatchObject({ ok: true, remaining: 9, tried: { ok: true, before: 0, after: 2, pairs: 2 } });
    expect(shown).toBe('Cổng đang tắt.');
    expect(ran).toEqual(['path PC1 PC2']);
    expect(steps).toEqual(['trying', 'writing', 'checking']);
    expect(s.calls.map((c) => c.url)).toEqual(['/api/v1/ai/chat', '/api/v1/ai/chat/abc']);
    expect(s.calls[0]!.body.workbench).toBe(true);
    expect(s.calls[1]!.body).toEqual({ result: 'it works now' });
  });

  it('gives an answer that does not work back once, and keeps the first one when that fails', async () => {
    const first = [{ t: 'Một.' }, { done: true, remaining: 9, turn: 'abc' }];
    const good = await ask(server(first, [{ t: 'Hai.' }, { done: true, remaining: 9 }]), [{ ok: false }, { ok: true }]);
    expect(good).toMatchObject({ shown: 'Hai.', res: { ok: true, tried: { ok: true } } });
    const s = server(first);
    const bad = await ask(s, [{ ok: false }]);
    expect(bad).toMatchObject({ shown: 'Một.', res: { ok: true, remaining: 9, tried: { ok: false } } });
    expect(s.calls[1]!.body).toEqual({ result: 'what still fails', check: true });
  });

  it('keeps the answer when the workbench itself breaks down', async () => {
    const broke = { run: () => { throw new Error('boom'); }, verify: () => { throw new Error('boom'); } };
    const s = server([{ run: 'survey', turn: 'abc' }], [{ t: 'Một.' }, { done: true, remaining: 9, turn: 'def' }]);
    const shown: string[] = [];
    const res = await askNori(question, { apiBase: '/api/v1', fetchImpl: s.fetchImpl, bench: broke, onText: (t) => shown.push(t) });
    expect(res).toMatchObject({ ok: true, remaining: 9 });
    expect(shown.join('')).toBe('Một.');
    expect(s.calls[1]!.body.result).toContain('broke down');
  });

  it('asks for the commands when an answer forgot them', async () => {
    const s = server([{ t: 'Đã sửa.' }, { done: true, remaining: 9, turn: 'abc' }], [{ t: 'Lệnh đây.' }, { done: true, remaining: 9 }]);
    const { shown, res } = await ask(s, [{ ok: false, tried: false }, { ok: true }]);
    expect(shown).toBe('Lệnh đây.');
    expect(res).toMatchObject({ ok: true, tried: { ok: true } });
  });
});
