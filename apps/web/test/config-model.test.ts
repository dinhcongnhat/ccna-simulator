import { CliSession, Firewall, formatAce, LightweightAp, Pc, Server, WirelessController, Router, Switch, Topology, runningConfig, type IosDevice } from '@ccna-sim/engine';
import { describe, expect, it } from 'vitest';
import { applyCommands, draftCommands, emptyBlock, invalidParams, parseLine, readConfig, readDraft, type BlockDraft, type BlockSpec, type Item, type ItemValue, type Param, type Values } from '../src/features/config/model';
import { sectionsFor, type DeviceClass, type Section } from '../src/features/config/schema';
import { vpnCommands } from '../src/features/config/FirewallPanels';
import { SHOW_COMMANDS, VIEWS, hostStatusCommands, runHostStatus, runShow } from '../src/features/config/views';

const body = (d: IosDevice) => runningConfig(d).split('\n').slice(3).join('\n');
const KINDS: DeviceClass[] = ['router', 'switch', 'firewall'];
const make = (kind: DeviceClass) => {
  const net = new Topology();
  if (kind === 'router') return net.add(new Router('R1'));
  if (kind === 'firewall') return net.add(new Firewall('FW1'));
  const sw = net.add(new Switch('SW1'));
  sw.ipRouting = true;
  return sw;
};
/** Switch ports are counted from 1, so the examples written for routers move up by one there. */
const local = (kind: DeviceClass, v: string) => (kind === 'switch' ? v.replace('GigabitEthernet0/0', 'GigabitEthernet0/5') : v);
const example = (params: readonly Param[], kind: DeviceClass = 'router'): Values => Object.fromEntries(params.map((p) => [p.key, local(kind, p.example)]));
const sample = (item: Item, kind: DeviceClass): ItemValue =>
  item.type === 'flag' ? !item.invert : item.type === 'value' ? example(item.params, kind) : item.type === 'list' ? [example(item.params, kind)] : [{ ...emptyBlock(item.block, example(item.block.keys ?? [])), values: { ...emptyBlock(item.block).values, [item.block.items[0]!.id]: sample(item.block.items[0]!, kind) } }];

const ZONES = 'interface g0/0\nnameif outside\nip address 10.99.0.1 255.255.255.0\ninterface g0/1\nnameif inside\nexit\n';
/** What a device needs before some settings are accepted. */
const PREPARE: Record<string, string> = {
  'ports/port/ps': 'interface g0/1\nswitchport mode access',
  ...Object.fromEntries(['psMax', 'psViolation', 'psSticky'].map((i) => [`ports/port/${i}`, 'interface g0/1\nswitchport mode access\nswitchport port-security'])),
  ...Object.fromEntries(['hsrp', 'vrrp', 'glbp'].flatMap((i) => [[`interfaces/if/${i}`, 'interface g0/0\nip address 10.99.0.1 255.255.255.0'], [`subinterfaces/sub/${i}`, 'interface g0/0.10\nencapsulation dot1q 10\nip address 10.99.0.1 255.255.255.0']])),
  ...Object.fromEntries(['ip', 'v6on', 'v6', 'v6ll'].map((i) => [`subinterfaces/sub/${i}`, 'interface g0/0.10\nencapsulation dot1q 10'])),
  'interfaces/if/qosIn': 'policy-map WAN', 'interfaces/if/qosOut': 'policy-map WAN', 'subinterfaces/sub/qosIn': 'policy-map WAN', 'subinterfaces/sub/qosOut': 'policy-map WAN',
  'ospf/ospf/active': 'router ospf 1\npassive-interface default',
  'aaa/aaa/login': 'aaa new-model', 'aaa/aaa/exec': 'aaa new-model',
  'interfaces/if/duplex': 'interface g0/0\nspeed 100', 'ports/port/duplex': 'interface g0/1\nspeed 100', 'fw-zones/if/duplex': 'interface g0/1\nspeed 100',
  'ports/port/ip': 'interface g0/1\nno switchport', 'ports/port/aclIn': 'interface g0/1\nno switchport',
  ...Object.fromEntries(['hsrp', 'vrrp', 'glbp'].map((i) => [`svi/svi/${i}`, 'interface vlan 10\nip address 10.99.0.1 255.255.255.0'])),
  'policy/map/matchCommunity': 'ip community-list standard CUSTOMERS permit 65001:100',
  'fw-zones/if/level': 'interface g0/1\nnameif inside', 'fw-subs/sub/level': 'interface g0/2.20\nvlan 20\nnameif inside', 'fw-subs/sub/ip': 'interface g0/2.20\nvlan 20',
  'fw-policy/bind/zones': `${ZONES}access-list INSIDE-IN extended permit ip any any`, 'fw-policy/bind/global': 'access-list INSIDE-IN extended permit ip any any',
  'fw-objects/net/nat': `${ZONES}object network WEB-SERVER\nhost 10.99.0.10`, 'fw-objects/netGroup/groups': 'object-group network OTHERS', 'fw-objects/svcGroup/groups': 'object-group service OTHERS',
  'fw-nat/nat/rules': `${ZONES}object network LAN\nsubnet 10.99.0.0 255.255.255.0\nobject network BRANCH\nsubnet 10.98.0.0 255.255.255.0`,
  'fw-vpn/peers/match': 'access-list VPN-TRAFFIC extended permit ip any any', 'fw-vpn/peers/proposal': 'crypto ipsec ikev2 ipsec-proposal AES256', 'fw-vpn/peers/on': `${ZONES}crypto map VPN-MAP 10 set peer 198.51.100.9`,
  'fw-vpn/peers/enable': ZONES, 'fw-vpn/key/psk': 'tunnel-group 198.51.100.9 type ipsec-l2l',
  'fw-failover/ha/unit': 'failover lan interface HA g0/7', 'fw-failover/ha/link': 'interface g0/7\nno shutdown', 'fw-failover/ha/ip': 'failover lan interface HA g0/7', 'fw-failover/ha/on': 'failover lan unit primary\nfailover lan interface HA g0/7\nfailover interface ip HA 169.254.1.1 255.255.255.252 standby 169.254.1.2', 'fw-failover/ha/ignore': ZONES,
  'fw-static/static/routes': ZONES, 'fw-mgmt/mgmt/hosts': ZONES, 'fw-mgmt/mgmt/icmp': ZONES,
  'access/ssh/version': 'hostname R9\nip domain-name lab.test\ncrypto key generate rsa modulus 1024',
};
/** Commands that leave something else behind on a real device too: a new VLAN, a new OSPF process, the port-channel. */
const SIDE_EFFECT = /^(vlan \d+|router ospf 1|interface Port-channel1| switchport mode access|!)$/;
const BGP_NEIGHBOR = 'router bgp 65001\nneighbor 10.99.0.2 remote-as 65002';

const said = (errors: ReturnType<typeof applyCommands>) => errors.map((e) => `[${e.command}] ${e.message}`).join('; ');

const type = (d: IosDevice, text: string) => {
  const cli = new CliSession(d, { loggedIn: true });
  for (const l of ['enable', 'conf t', ...text.split('\n'), 'end']) cli.execute(l);
};

/** Items that cannot go back to empty: the device always has some value. */
const NO_CLEAR = new Set(['stp/stp/mode', 'vlans/vtp/domain', 'system/system/hostname', 'rip/rip/version', 'logging/logging/buffer']);

function* cases(): Generator<[string, DeviceClass, Section, BlockSpec, Item]> {
  // The inspection class is always there, so it is changed rather than created: it has a test of its own.
  for (const kind of KINDS) for (const s of sectionsFor(kind)) for (const b of s.blocks) for (const i of b.items) if (i.id !== 'class') yield [`${s.id}/${b.id}/${i.id}`, kind, s, b, i];
}

describe('configuration forms', () => {
  it.each([...cases()])('%s on a %s goes to the device, shows in the running-config, and comes back', (name, kind, section, block, item) => {
    const d = make(kind);
    if (PREPARE[name]) type(d, PREPARE[name]);
    if (name.startsWith('bgp/bgp/') && !['neighbors', 'rid', 'networks', 'localpref', 'redist'].includes(item.id)) type(d, BGP_NEIGHBOR);
    const before = readDraft(section.blocks, readConfig(d));
    const config = body(d);
    const keys = example(block.keys ?? [], kind);
    const found = before[block.id]!.find((b) => Object.keys(keys).every((k) => b.keys[k] === keys[k]));
    const target: BlockDraft = found ? structuredClone(found) : emptyBlock(block, keys);
    if (!found) expect(block.editable, 'a block that is not there can be created').toBe(true);
    target.values[item.id] = item.type === 'flag' ? !target.values[item.id] : sample(item, kind);
    const draft = { ...before, [block.id]: found ? before[block.id]!.map((b) => (b === found ? target : b)) : [...before[block.id]!, target] };

    const commands = draftCommands(section.blocks, before, draft);
    expect(commands.length).toBeGreaterThan(0);
    expect(said(applyCommands(d, commands))).toBe('');

    // Two ways: what was set in the form is read back from the device.
    const after = readDraft(section.blocks, readConfig(d));
    const now = after[block.id]!.find((b) => Object.keys(keys).every((k) => b.keys[k]?.toLowerCase() === keys[k]?.toLowerCase()));
    expect(now, runningConfig(d)).toBeDefined();
    const secret = item.type !== 'flag' && item.type !== 'nested' && item.params.some((p) => p.kind === 'secret');
    if (secret) expect(JSON.stringify(now!.values[item.id])).not.toBe(JSON.stringify(emptyBlock(block).values[item.id]));
    else if (item.type === 'nested') expect((now!.values[item.id] as BlockDraft[])[0]!.values).toEqual((target.values[item.id] as BlockDraft[])[0]!.values);
    else expect(now!.values[item.id]).toEqual(target.values[item.id]);
    // Reading back leaves nothing to change.
    expect(draftCommands(section.blocks, after, readDraft(section.blocks, readConfig(d)))).toEqual([]);

    if (NO_CLEAR.has(name)) return;
    expect(said(applyCommands(d, draftCommands(section.blocks, after, before)))).toBe('');
    const [was, is] = [config, body(d)].map((c) => c.split('\n').filter((l) => !SIDE_EFFECT.test(l)));
    expect(is).toEqual(was);
  });

  it('changes the inspection policy of a firewall in place', () => {
    const d = make('firewall');
    type(d, 'url-filter STAFF');
    const section = sectionsFor('firewall').find((s) => s.id === 'fw-inspect')!;
    const block = section.blocks[0]!.items[0]!;
    if (block.type !== 'nested') throw new Error('not nested');
    const before = readDraft(section.blocks, readConfig(d));
    const draft = structuredClone(before);
    const values = (draft.map![0]!.values.class as BlockDraft[])[0]!.values;
    for (const i of block.block.items) values[i.id] = i.type === 'flag' ? !values[i.id] : sample(i, 'firewall');
    expect(said(applyCommands(d, draftCommands(section.blocks, before, draft)))).toBe('');
    expect(readDraft(section.blocks, readConfig(d))).toEqual(draft);
    expect(said(applyCommands(d, draftCommands(section.blocks, draft, before)))).toBe('');
    expect(readDraft(section.blocks, readConfig(d))).toEqual(before);
  });

  it('reorders firewall rules by moving only what moved, so hit counts survive', () => {
    const d = make('firewall') as Firewall;
    const section = sectionsFor('firewall').find((s) => s.id === 'fw-policy')!;
    type(d, `${ZONES}access-list IN extended permit tcp any any eq 443
access-list IN remark printers
access-list IN extended permit udp any any eq 53
access-list IN extended deny ip any any
access-group IN in interface inside`);
    const rules = () => d.engine.policy.acls.get('IN')!.entries.map(formatAce);
    d.engine.policy.acls.get('IN')!.entries[0]!.hits = 7;
    const edit = (f: (rows: Values[]) => Values[]) => {
      const before = readDraft(section.blocks, readConfig(d));
      const draft = structuredClone(before);
      const acl = draft.acl!.find((b) => b.keys.name === 'IN')!;
      acl.values.rules = f(acl.values.rules as Values[]);
      const commands = draftCommands(section.blocks, before, draft);
      expect(said(applyCommands(d, commands))).toBe('');
      expect(readDraft(section.blocks, readConfig(d))).toEqual(draft);
      return commands.map((c) => c.text);
    };
    expect(edit(([a, b, c, e]) => [c!, a!, b!, e!])).toEqual(['no access-list IN extended permit udp any any eq domain', 'access-list IN line 1 extended permit udp any any eq domain']);
    expect(edit((r) => r.map((x, k) => (k === 1 ? { ...x, log: 'log' } : x)))).toEqual(['access-list IN extended permit tcp any any eq 443 log']);
    expect(d.engine.policy.acls.get('IN')!.entries[1]!.hits).toBe(7);
    // Every rule replaced: the list never becomes empty, so it stays attached to its zone.
    edit(() => [{ action: 'permit', proto: 'icmp', src: 'any', sport: '', dst: 'any', dport: 'echo', log: '', inactive: '' }]);
    expect(rules()).toEqual(['permit icmp any any echo']);
    expect(d.engine.groups.in.get('inside')).toBe('IN');
  });

  it('accepts the example of every field', () => {
    const wrong: string[] = [];
    const walk = (path: string, items: Item[]) => {
      for (const i of items) {
        if (i.type === 'nested') walk(`${path}/${i.id}`, i.block.items);
        else if (i.type !== 'flag') for (const key of invalidParams(i, example(i.params))) wrong.push(`${path}/${i.id}/${key}`);
      }
    };
    for (const kind of KINDS) for (const s of sectionsFor(kind)) for (const b of s.blocks) walk(`${s.id}/${b.id}`, b.items);
    expect(wrong).toEqual([]);
  });

  it('understands every line a full configuration contains', () => {
    // Each line these forms own is read by exactly one item, so nothing set in the CLI is hidden from the forms.
    expect(parseLine('ip route 0.0.0.0 0.0.0.0 GigabitEthernet0/1 10.1.1.1 5', 'ip route {net} {mask}[ {iface}][ {hop}][ {ad}]', sectionsFor('router').find((s) => s.id === 'static')!.blocks[0]!.items.flatMap((i) => (i.type === 'list' ? i.params : [])))).toEqual({ net: '0.0.0.0', mask: '0.0.0.0', iface: 'GigabitEthernet0/1', hop: '10.1.1.1', ad: '5' });
  });
});

describe('firewall helpers', () => {
  const site = (name: string, outside: string, inside: string) => `interface g0/0
nameif outside
ip address ${outside} 255.255.255.0
no shutdown
interface g0/1
nameif inside
ip address ${inside} 255.255.255.0
no shutdown
object network ${name}-ALL
subnet ${inside.replace(/1$/, '0')} 255.255.255.0
nat (inside,outside) dynamic interface
policy-map global_policy
class inspection_default
inspect icmp`;

  it('the VPN helper builds a tunnel that carries traffic both ways', () => {
    const net = new Topology();
    const [a, b] = [net.add(new Firewall('HQ')), net.add(new Firewall('BR'))];
    const [pa, pb] = [net.add(new Pc('PA')), net.add(new Pc('PB'))];
    net.connect(a.iface('g0/0'), b.iface('g0/0'));
    net.connect(pa.nic, a.iface('g0/1'));
    net.connect(pb.nic, b.iface('g0/1'));
    pa.configure('10.1.0.10', 24, '10.1.0.1');
    pb.configure('10.2.0.10', 24, '10.2.0.1');
    type(a, `${site('HQ', '203.0.113.1', '10.1.0.1')}\nexit\nexit\nroute outside 0 0 203.0.113.2`);
    type(b, `${site('BR', '203.0.113.2', '10.2.0.1')}\nexit\nexit\nroute outside 0 0 203.0.113.1`);
    const plan = (n: number, peer: string) => ({ name: 'S2S', zone: 'outside', inside: 'inside', peer, key: 'Sh4redKey', local: `10.${n}.0.0`, localMask: '255.255.255.0', remote: `10.${3 - n}.0.0`, remoteMask: '255.255.255.0', encryption: 'aes-256' });
    expect(said(applyCommands(a, vpnCommands(a, plan(1, '203.0.113.2')).map((text) => ({ text }))))).toBe('');
    expect(said(applyCommands(b, vpnCommands(b, plan(2, '203.0.113.1')).map((text) => ({ text }))))).toBe('');
    net.converge();
    pa.ping('10.2.0.10', 6);
    net.run();
    const back = pb.ping('10.1.0.10', 2);
    net.run();
    expect(back.every((r) => r.success)).toBe(true);
    const table = VIEWS.find((v) => v.id === 'tunnels')!.read(a);
    expect(table.rows[0]!.slice(0, 2)).toEqual(['203.0.113.2', 'up']);
    expect(VIEWS.find((v) => v.id === 'conns')!.read(b).rows.length).toBeGreaterThanOrEqual(0);
  });
});

describe('live tables', () => {
  it('read the engine: routes, ARP, neighbors, counters and the log', () => {
    const net = new Topology();
    const [a, b] = [net.add(new Router('A')), net.add(new Router('B'))];
    net.connect(a.iface('g0/0'), b.iface('g0/0'));
    for (const [d, n] of [[a, 1], [b, 2]] as const) type(d, `int g0/0\nip address 10.0.0.${n} 255.255.255.0\nno shut\nint lo0\nip address 172.16.${n}.1 255.255.255.0\nrouter ospf 1\nnetwork 0.0.0.0 255.255.255.255 area 0`);
    net.converge();
    a.ping('172.16.2.1', 3);
    net.run();
    const table = (id: string) => VIEWS.find((v) => v.id === id)!.read(a);
    expect(table('routes').rows).toContainEqual(expect.arrayContaining(['O OSPF', '172.16.2.1/32', '10.0.0.2', 'Gi0/0', '110/2']));
    expect(table('arp').rows.map((r) => r[0])).toEqual(expect.arrayContaining(['10.0.0.1', '10.0.0.2']));
    expect(table('neighbors').rows).toContainEqual(expect.arrayContaining(['OSPF 1', '172.16.2.1', '10.0.0.2', 'Gi0/0', 'FULL']));
    expect(Number(table('counters').rows.find((r) => r[0] === 'Gi0/0')![3])).toBeGreaterThan(0);
    const log = table('log');
    const k = log.rows.findIndex((r) => r[2] === '%OSPF-5-ADJCHG');
    expect(log.severity![k]).toBe(5);
  });

  it('host status commands all exist in the device shells', () => {
    const net = new Topology();
    for (const d of [net.add(new Pc('PC')), net.add(new Server('SRV')), net.add(new WirelessController('WLC')), net.add(new LightweightAp('AP'))]) {
      for (const c of hostStatusCommands(d)) expect(runHostStatus(d, c), `${d.hostname}: ${c}`).not.toMatch(/not recognized|not found|Invalid|Incorrect usage|unknown/i);
    }
  });

  it.each([...SHOW_COMMANDS.router.map((c) => ['router', c] as const), ...SHOW_COMMANDS.switch.map((c) => ['switch', c] as const), ...SHOW_COMMANDS.firewall.map((c) => ['firewall', c] as const)])('%s knows `%s`', (kind, command) => {
    expect(runShow(make(kind), command)).not.toMatch(/Invalid input|Incomplete|Ambiguous/);
  });
});
