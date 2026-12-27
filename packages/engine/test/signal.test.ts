import { describe, expect, it } from 'vitest';
import { CliSession, Pc, Router, Switch, Topology, fitOptic, linkConditions, mediaFault, opticSpecs, opticsFor, signalOf, takesExecEverywhere, type CableType, type LinkConditions, type Optic } from '../src';
import { ios } from './helpers';

function run(optic: Optic | undefined, cable: CableType, conditions?: LinkConditions, layout = '1ge+1sfp+') {
  const net = new Topology();
  const [a, b] = [net.add(new Switch('A', layout)), net.add(new Switch('B', layout))];
  const [pa, pb] = [a, b].map((s) => s.ports.at(cable === 'crossover' ? 0 : -1)!) as [typeof a.ports[0], typeof a.ports[0]];
  if (optic) for (const p of [pa, pb]) fitOptic(p!, optic);
  const link = net.connect(pa!, pb!, cable);
  link.conditions = linkConditions(conditions);
  net.converge();
  return { net, a, b, link, up: pa!.isUp && pb!.isUp, s: signalOf(link)! };
}

describe('light', () => {
  it('adds up cable, connectors, splices and attenuator as Cisco TAC document 27042 does', () => {
    // Its example: 20.5 km at 1310 nm with two connectors and four splices is 9.39 dB, and 12.39 with 3 dB to spare.
    const { s } = run('sm', 'fiber-sm', { cableM: 20_500, splices: 4 });
    expect(s.loss).toEqual({ cable: 7.79, connectors: 1.2, splices: 0.4, attenuator: 0, total: 9.39 });
    // And at 1550 nm: 5.41 dB, or 8.41 with the margin.
    expect(run('er', 'fiber-sm', { cableM: 20_500, splices: 4 }).s.loss.total).toBe(5.41);
    expect(run('sm', 'fiber-sm', { cableM: 1_000, couplers: 2, attenuatorDb: 5 }).s.loss.total).toBe(7.78);
  });

  it('gives each end what the other sends less the loss, and shows the same on the CLI', () => {
    const { a, s } = run('sm', 'fiber-sm', { cableM: 5_000 });
    expect(s.rx![0]).toBeCloseTo(s.tx![1] - s.loss.total, 0);
    expect(s.budget).toBe(6.2);
    expect(s.margin).toBeCloseTo(6.2 - 3.1, 5);
    expect(s.state).toBe('ok');
    const row = /^Te0\/2 +\S+ +\S+ +(\S+) +(\S+)$/m.exec(ios(a, 'show interfaces te0/2 transceiver'))!;
    expect([Number(row[1]), Number(row[2])]).toEqual([s.tx![0], s.rx![0]]);
  });

  it('takes the port down when too little light arrives, and up again with a stronger module', () => {
    const far = run('sm', 'fiber-sm', { cableM: 60_000 });
    expect([far.up, far.s.state, far.s.why]).toEqual([false, 'down', 'weak']);
    expect(mediaFault(far.link)).toMatch(/^Loss of light: -2\d\.\d dBm \(-14\.4 dBm at least\)$/);
    expect(ios(far.a, 'show interfaces te0/2 status')).toMatch(/notconnect/);
    // The module still reads what little there is, and flags it.
    expect(ios(far.a, 'show interfaces te0/2 transceiver')).toMatch(/-2\d\.\d {2}--$/m);
    expect(run('zr', 'fiber-sm', { cableM: 60_000 }).up).toBe(true);
    expect(run('er', 'fiber-sm', { cableM: 38_000 }).up).toBe(true);
  });

  it('blinds a long-haul module over a short cable until an attenuator goes in', () => {
    const near = run('zr', 'fiber-sm');
    expect([near.up, near.s.why]).toEqual([false, 'strong']);
    expect(run('zr', 'fiber-sm', { attenuatorDb: 15 }).up).toBe(true);
    expect(run('zr@1000', 'fiber-sm').up).toBe(false);
  });

  it('holds multimode to its distance and breaks frames near the limit', () => {
    expect(run('mm', 'fiber-mm', { cableM: 300 }).s).toMatchObject({ state: 'thin', errorPct: 0 });
    expect(run('mm', 'fiber-mm', { cableM: 360 }).s).toMatchObject({ state: 'errors', why: 'long' });
    expect(run('mm', 'fiber-mm', { cableM: 500 }).up).toBe(false);
    // The same glass at 1G.
    expect(run('mm@1000', 'fiber-mm', { cableM: 500 }).up).toBe(true);
  });

  it('knows the figures of every optical module, and each works over a patch cord or with an attenuator', () => {
    for (const cage of ['sfp', 'sfp+', 'sfp28', 'qsfp28'] as const)
      for (const { optic, module } of opticsFor(cage)) {
        if (module.fiber === 't') continue;
        expect(opticSpecs(module.type), module.type).toBeDefined();
        const need = signalOf(run(optic, `fiber-${module.fiber}` as CableType, undefined, `1ge+1${cage}`).link)!;
        const attenuatorDb = need.why === 'strong' && need.state === 'down' ? (optic.startsWith('zr') ? 15 : 5) : 0;
        // An ER module is on the edge over a patch cord: some pairs work, others do not.
        if (module.type !== '10GBASE-ER') expect(attenuatorDb > 0, module.type).toBe(['1000BASE-ZX', '10GBASE-ZR', '40GBASE-ER4', '100GBASE-ER4L'].includes(module.type));
        const fixed = run(optic, `fiber-${module.fiber}` as CableType, { attenuatorDb }, `1ge+1${cage}`);
        expect(fixed.up, module.type).toBe(true);
        // And at the distance the data sheet promises.
        expect(run(optic, `fiber-${module.fiber}` as CableType, { cableM: opticSpecs(module.type)!.reachM }, `1ge+1${cage}`).up, `${module.type} at full length`).toBe(true);
      }
  });
});

describe('copper', () => {
  it('works to 100 m, breaks frames a little beyond, and then goes down', () => {
    expect(run(undefined, 'crossover', { cableM: 100 }).s).toMatchObject({ state: 'ok', loss: { total: 22.8 }, margin: 1.2 });
    const long = run(undefined, 'crossover', { cableM: 115 });
    expect([long.up, long.s.state]).toEqual([true, 'errors']);
    expect(run(undefined, 'crossover', { cableM: 180 }).up).toBe(false);
    expect(mediaFault(run(undefined, 'crossover', { cableM: 180 }).link)).toBe('Cable too long: 180 m (100 m at most)');
  });

  it('counts the broken frames as CRC errors where they arrive', () => {
    const net = new Topology();
    const [pc, r] = [net.add(new Pc('PC')), net.add(new Router('R1'))];
    const link = net.connect(pc.nic, r.interfaces[0]!);
    pc.configure('10.0.0.2', 24);
    ios(r, 'conf t\nint g0/0\nip address 10.0.0.1 255.255.255.0\nno shutdown\nend');
    link.conditions = linkConditions({ cableM: 125 });
    net.converge();
    const replies = pc.ping('10.0.0.1', 100);
    net.run();
    expect(replies.filter((p) => !p.success).length).toBeGreaterThan(3);
    expect(Number(/(\d+) CRC/.exec(ios(r, 'show interfaces g0/0'))![1])).toBeGreaterThan(0);
  });

  it('leaves a leased line alone: the carrier repeats its signal', () => {
    const { up } = run(undefined, 'crossover', { distanceKm: 3_000 });
    expect(up).toBe(true);
    expect(run('sm', 'fiber-sm', { distanceKm: 900 }).up).toBe(true);
  });
});

it('has no direct attach cable longer than they are made', () => {
  expect(run(undefined, 'sfp-dac', { cableM: 7 }).up).toBe(true);
  expect(run(undefined, 'sfp-dac', { cableM: 12 }).up).toBe(false);
  expect(run(undefined, 'sfp-dac', { cableM: 7 }, '1ge+1qsfp28').up).toBe(false);
});

describe('EXEC commands in configuration mode', () => {
  const at = (direct: boolean) => {
    const r = new Topology().add(new Router('R1'));
    const cli = new CliSession(r, { loggedIn: true, privilege: 15 });
    if (direct) takesExecEverywhere(cli);
    cli.execute('configure terminal');
    return cli;
  };

  it('needs `do`, as on IOS and IOS XE', () => {
    const cli = at(false);
    expect(cli.execute('show ip route')).toMatch(/Invalid input/);
    expect(cli.elsewhere('show ip route')).toBe('exec');
    expect(cli.execute('do show ip route')).toMatch(/Gateway of last resort/);
  });

  it('runs them as they are on a console set to it, in every sub-mode, and says what IOS wants', () => {
    const cli = at(true);
    for (const mode of ['', 'interface g0/0', 'router ospf 1', 'line vty 0 4', 'ip access-list extended A', 'ip dhcp pool P']) {
      if (mode) cli.execute(mode);
      const prompt = cli.prompt;
      expect(cli.execute('show ip route'), mode).toMatch(/Gateway of last resort/);
      expect(cli.elsewhere('show ip route')).toBe('do');
      expect(cli.execute('sh ip int br | include Gig'), mode).toMatch(/^GigabitEthernet0\/0/);
      expect(cli.execute('do show ip interface'), mode).toMatch(/line protocol/);
      expect(cli.elsewhere('do show ip interface')).toBeUndefined();
      expect(cli.prompt).toBe(prompt);
    }
    expect(cli.execute('write memory')).toMatch(/\[OK\]/);
    // What leaves or restarts still wants `do` or `end`, and `sh` on an interface is still `shutdown`.
    expect(cli.execute('reload')).toMatch(/Invalid input/);
    expect(cli.execute('show ip rout x y z')).toMatch(/Invalid input/);
    cli.execute('interface g0/0');
    cli.execute('no shutdown');
    cli.execute('shut');
    expect(cli.device.interfaces[0]!.adminUp).toBe(false);
  });

  it('completes and explains them there too', () => {
    const cli = at(true);
    expect(cli.complete('show ip rou')).toBe('show ip route ');
    expect(cli.execute('show ip ?')).toMatch(/route/);
    expect(cli.execute('?')).toMatch(/^ {2}show /m);
  });

  it('puts the caret under the wrong word of the line as typed', () => {
    const cli = at(true);
    const lines = cli.execute('show ip bogus').split('\n');
    expect(lines[0]!.indexOf('^')).toBe('R1(config)#show ip '.length);
  });
});

it('shows one network of the table, neighbors of one port, and packets by path', () => {
  const net = new Topology();
  const [a, b] = [net.add(new Router('R1')), net.add(new Router('R2'))];
  net.connect(a.interfaces[0]!, b.interfaces[0]!);
  for (const [r, n] of [[a, 1], [b, 2]] as const) ios(r, `conf t\nint g0/0\nip address 10.0.0.${n} 255.255.255.0\nno shutdown\nend`);
  net.converge();
  expect(ios(a, 'show ip route 10.0.0.0 255.255.255.0')).toMatch(/^Routing entry for 10\.0\.0\.0\/24/);
  expect(new CliSession(a, { loggedIn: true, privilege: 15 }).execute('show ip route 10.0.0.0 255.255.0.0')).toBe('% Subnet not in table');
  expect(ios(a, 'show cdp neighbors g0/0 detail')).toMatch(/Device ID: R2/);
  expect(ios(a, 'show cdp neighbors g0/1')).not.toMatch(/R2/);
  expect(ios(a, 'show interfaces g0/0 stats')).toMatch(/Switching path +Pkts In +Chars In +Pkts Out +Chars Out\n +Processor/);
});
