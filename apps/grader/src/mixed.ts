import {
  captureDevice,
  Switch,
  ExamConsole,
  Router,
  IosDevice,
  configFile,
  evaluate,
  ipToInt,
  type Check,
  type AclEntry,
  type ConsoleAction,
} from '@ccna-sim/engine';

function ordered(entries: AclEntry[]) {
  const rules = entries.filter((r) => r.action !== 'remark');
  const first = rules[0],
    last = rules.at(-1);
  const service = (r: AclEntry) => r.dst?.address === '192.168.20.30' && r.dst.wildcard === '0.0.0.0';
  if (
    !first ||
    !last ||
    rules.some((r) => r.fragments || r.timeRange || r.icmpType || r.dscp != null || r.precedence != null) ||
    first.protocol !== 'icmp' ||
    first.action !== 'permit' ||
    first.src.address !== '192.168.10.20' ||
    first.src.wildcard !== '0.0.0.0' ||
    !service(first) ||
    last.protocol !== 'ip' ||
    last.action !== 'permit' ||
    last.src.wildcard !== '255.255.255.255' ||
    last.dst?.wildcard !== '255.255.255.255'
  )
    return false;
  const covered = new Set<number>();
  for (const rule of rules.slice(1, -1)) {
    const mask = ipToInt(rule.src.wildcard);
    if (
      rule.action !== 'deny' ||
      rule.protocol !== 'ip' ||
      !service(rule) ||
      mask > 255 ||
      (mask & (mask + 1)) !== 0 ||
      !rule.src.address.startsWith('192.168.10.')
    )
      return false;
    const start = ipToInt(rule.src.address) & 255 & ~mask;
    for (let i = start; i <= start + mask; i++) {
      if (covered.has(i)) return false;
      covered.add(i);
    }
  }
  return covered.size === 256;
}

export function gradeConsole(id: string, raw: unknown) {
  if (
    !Array.isArray(raw) ||
    raw.length > 500 ||
    raw.some((a) => !a || typeof a.device !== 'string' || typeof a.line !== 'string' || a.line.length > 256)
  )
    throw Error('Invalid command log');
  const session = new ExamConsole(id, raw as ConsoleAction[]);
  if (session.log.length !== raw.length) throw Error('Rejected console command');
  const { run } = session;
  run.topology.converge();
  run.settle(4);
  // Endpoints are available for verification. Changing their addressing cannot earn credit.
  const pristine = new ExamConsole(id).run;
  const endpoints = session.spec.devices
    .filter((d) => d.kind === 'pc')
    .every(
      ({ hostname }) => JSON.stringify(captureDevice(run.device(hostname))) === JSON.stringify(captureDevice(pristine.device(hostname))),
    );
  const results: { label: string; ok: boolean; weight: number }[] = [];
  const mark = (label: string, ok: boolean, weight: number) => results.push({ label, ok, weight });
  const check = (test: Check) => evaluate(test, (n) => run.device(n)).pass;
  const ping = (from: string, to: string, expect: 'success' | 'fail' = 'success') => check({ type: 'ping', from, to, expect });
  const saved = (...devices: string[]) =>
    devices.every((n) => {
      const d = run.device(n);
      return d instanceof IosDevice && d.startupConfig === configFile(d);
    });
  const access = (device: string, port: string, vlan: number) =>
    !(run.device(device) as Switch).iface(port).dtp &&
    check({ type: 'accessVlan', device, interface: port, vlan }) &&
    check({ type: 'interfaceUp', device, interface: port });
  if (id === 'exam-office') {
    mark('VLAN 30 SALES', check({ type: 'vlan', device: 'SW1', id: 30, name: 'SALES' }), 0.25);
    mark('Gi0/1 + Gi0/2 · access VLAN 30', access('SW1', 'Gi0/1', 30) && access('SW1', 'Gi0/2', 30), 0.35);
    mark('PC-A → PC-B', ping('PC-A', '192.168.10.20'), 0.2);
    mark('startup-config', saved('SW1'), 0.2);
  } else if (id === 'exam-branch') {
    for (const [port, address] of [
      ['Gi0/0', '192.168.10.1'],
      ['Gi0/1', '192.168.20.1'],
    ] as const)
      mark(
        port + ' · ' + address + '/24',
        check({ type: 'interfaceIp', device: 'R1', interface: port, address, prefix: 24 }) &&
          check({ type: 'interfaceUp', device: 'R1', interface: port }),
        0.25,
      );
    mark('PC-A ↔ PC-B', ping('PC-A', '192.168.20.20') && ping('PC-B', '192.168.10.10'), 0.3);
    mark('startup-config', saved('R1'), 0.2);
  } else if (id === 'exam-trunk') {
    const owners = ['SW1', 'SW2'];
    mark(
      'Gi0/1 · access VLAN 10',
      owners.every((d) => access(d, 'Gi0/1', 10)),
      0.25,
    );
    mark(
      'Gi0/8 · 802.1Q 10,20 · native 999',
      owners.every(
        (device) =>
          !(run.device(device) as Switch).tagNative &&
          !(run.device(device) as Switch).iface('g0/8').dtp &&
          [10, 20, 999].every((v) => check({ type: 'vlan', id: v, device })) &&
          check({ type: 'interfaceUp', device, interface: 'Gi0/8' }) &&
          check({ type: 'trunk', device, interface: 'Gi0/8', nativeVlan: 999, allowed: [10, 20] }),
      ),
      0.25,
    );
    mark('PC-A ↔ PC-B', ping('PC-A', '192.168.10.20') && ping('PC-B', '192.168.10.10'), 0.25);
    mark('startup-config', saved(...owners) && results.every((r) => r.ok), 0.25);
  } else if (id === 'exam-ipv6') {
    const baseline = (d: Router) =>
      configFile(d)
        .split('\n')
        .filter((l) => !/^(hostname |ipv6 (unicast-routing|route )|!)/.test(l))
        .join('\n');
    mark(
      'IPv6 forwarding · baseline',
      ['R1', 'R2'].every(
        (device) =>
          check({ type: 'ipv6Routing', device }) && baseline(run.device(device) as Router) === baseline(pristine.device(device) as Router),
      ),
      0.2,
    );
    for (const [device, network, prefix, nextHop] of [
      ['R1', '2001:db8:32::', 64, 'fe80::2'],
      ['R2', '2001:db8:31::10', 128, '2001:db8:312::1'],
    ] as const) {
      const d = run.device(device) as Router;
      mark(
        device + ' · ' + network + '/' + prefix,
        d.ipv6.statics.length === 1 &&
          d.ipv6.statics[0]?.ad === 1 &&
          !d.staticRoutes.length &&
          (device !== 'R1' || !!d.ipv6.statics[0]?.exitInterface) &&
          check({ type: 'ipv6Route', device, network, prefix, code: 'S', nextHop }),
        0.2,
      );
    }
    mark('PC-A ↔ PC-B IPv6', ping('PC-A', '2001:db8:32::20') && ping('PC-B', '2001:db8:31::10'), 0.2);
    mark('startup-config', saved('R1', 'R2') && results.every((r) => r.ok), 0.2);
  } else if (id === 'exam-acl') {
    const r = run.device('R1') as Router;
    const acl = r.acls.get(r.iface('g0/0').accessGroup?.in ?? '');

    const clean = (d: Router) =>
      configFile(d)
        .split('\n')
        .filter((l) => !/(?:access-group|access-list|^\s*(?:\d+ )?(?:permit|deny|remark) |^!)/.test(l))
        .join('\n');
    const fixed =
      clean(r) === clean(pristine.device('R1') as Router) &&
      configFile(run.device('S1') as IosDevice) === configFile(pristine.device('S1') as IosDevice);
    mark('ACL · ICMP exception /24 deny / permit any', !!acl && ordered(acl.entries), 0.25);
    mark(
      'R1 Gi0/0 in · ACL 99',
      !!acl &&
        acl.type === 'extended' &&
        r.acls.size === 2 &&
        JSON.stringify(r.acls.get('99')?.entries) === JSON.stringify((pristine.device('R1') as Router).acls.get('99')?.entries) &&
        r.interfaces.filter((i) => i.accessGroup?.in).length === 1 &&
        !r.interfaces.some((i) => i.accessGroup?.out),
      0.15,
    );
    mark(
      'PC-A / PC-B → SERVICE + gateway',
      ping('PC-A', '192.168.20.30', 'fail') &&
        ping('PC-B', '192.168.20.30') &&
        ping('PC-A', '192.168.10.1') &&
        ping('PC-B', '192.168.10.1'),
      0.25,
    );
    mark('R1 / S1 · baseline', fixed, 0.15);
    mark('startup-config', saved('R1') && results.every((r) => r.ok), 0.2);
  } else throw Error('Unknown scenario');
  if (!endpoints) {
    results.push({ label: 'PC configuration changed', ok: false, weight: 0 });
    return { maxPoints: 1, earnedPoints: 0, results };
  }
  return { maxPoints: 1, earnedPoints: Math.round(results.reduce((s, r) => s + (r.ok ? r.weight : 0), 0) * 100) / 100, results };
}
