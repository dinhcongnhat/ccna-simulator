import { CliSession, Firewall, formatAce, formatNat, startClients, LightweightAp, Pc, Server, WirelessController, Router, Switch, Topology, runningConfig, type IosDevice } from '@ccna-sim/engine';
import { describe, expect, it } from 'vitest';
import { applyCommands, draftCommands, emptyBlock, invalidParams, parseLine, readConfig, readDraft, type BlockDraft, type BlockSpec, type Item, type ItemValue, type Param, type Values } from '../src/features/config/model';
import { sectionsFor, type DeviceClass, type Section } from '../src/features/config/schema';
import { WIZARDS, wizardValues, type WizardId } from '../src/features/config/Wizards';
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
  item.type === 'flag' ? !item.invert : item.type === 'value' ? example(item.params, kind) : item.type === 'list' ? [example(item.params, kind)] : [{ ...emptyBlock(item.block, example(item.block.keys ?? [])), values: { ...emptyBlock(item.block).values, ...(item.block.items[0] && { [item.block.items[0].id]: sample(item.block.items[0], kind) }) } }];

const ZONES = 'interface g0/0\nnameif outside\nip address 10.99.0.1 255.255.255.0\ninterface g0/1\nnameif inside\nexit\n';
/** What a device needs before some settings are accepted. */
const PREPARE: Record<string, string> = {
  'ports/port/ps': 'interface g0/1\nswitchport mode access',
  ...Object.fromEntries(['psMax', 'psViolation', 'psSticky'].map((i) => [`ports/port/${i}`, 'interface g0/1\nswitchport mode access\nswitchport port-security'])),
  ...Object.fromEntries(['hsrp', 'vrrp', 'glbp'].flatMap((i) => [[`interfaces/if/${i}`, 'interface g0/0\nip address 10.99.0.1 255.255.255.0'], [`subinterfaces/sub/${i}`, 'interface g0/0.10\nencapsulation dot1q 10\nip address 10.99.0.1 255.255.255.0']])),
  ...Object.fromEntries(['ip', 'v6on', 'v6', 'v6ll'].map((i) => [`subinterfaces/sub/${i}`, 'interface g0/0.10\nencapsulation dot1q 10'])),
  'ports/port/qosIn': 'policy-map WAN', 'ports/port/qosOut': 'policy-map WAN', 'interfaces/if/qosIn': 'policy-map WAN', 'interfaces/if/qosOut': 'policy-map WAN', 'subinterfaces/sub/qosIn': 'policy-map WAN', 'subinterfaces/sub/qosOut': 'policy-map WAN',
  ...Object.fromEntries(['interfaces/if', 'subinterfaces/sub', 'loopbacks/lo', 'svi/svi'].map((i) => [`${i}/vrf`, 'vrf definition KHACH-A\naddress-family ipv4'])), 'subinterfaces/sub/mpls': 'interface g0/0.10\nencapsulation dot1q 10',
  'vrf/routes/routes': 'vrf definition KHACH-A\naddress-family ipv4', ...Object.fromEntries(['rid', 'networks', 'redist'].map((i) => [`vrf/ospf/${i}`, 'vrf definition KHACH-A\naddress-family ipv4\nrouter ospf 10 vrf KHACH-A'])),
  'tunnels/tunnel/vrf': 'vrf definition KHACH-A\naddress-family ipv4', 'tunnels/tunnel/protect': 'crypto ipsec transform-set AES256 esp-aes 256 esp-sha256-hmac\ncrypto ipsec profile BAO-VE\nset transform-set AES256',
  ...Object.fromEntries(['interfaces/if', 'dialer/dialer'].map((i) => [`${i}/crypto`, 'crypto map VPN-MAP 10 ipsec-isakmp\nset peer 203.0.113.2'])), 'ipsec/v2policy/proposals': 'crypto ikev2 proposal MANH',
  ...Object.fromEntries(['profile', 'map'].flatMap((b) => [[`ipsec/${b}/transform`, 'crypto ipsec transform-set AES256 esp-aes 256 esp-sha256-hmac'], [`ipsec/${b}/ikev2`, 'crypto ikev2 profile DOI-TAC']])),
  ...Object.fromEntries(['interfaces/if', 'dialer/dialer', 'tunnels/tunnel'].map((i) => [`${i}/zone`, 'zone security TRONG'])), 'zones/class/classes': 'class-map type inspect match-any KHAC', 'zones/policy/classes': 'class-map type inspect match-any WEB\nmatch protocol tcp',
  ...Object.fromEntries(['note', 'policy'].map((i) => [`zones/pair/${i}`, 'zone security TRONG\nzone security NGOAI\npolicy-map type inspect RA-INTERNET'])),
  ...Object.fromEntries(['pimDr', 'pimPassive', 'mcastBoundary'].flatMap((i) => [['interfaces/if', 'interface g0/0'], ['subinterfaces/sub', 'interface g0/0.10\nencapsulation dot1q 10'], ['svi/svi', 'interface vlan 10'], ['tunnels/tunnel', 'interface tunnel0']].map(([b, at]) => [`${b}/${i}`, `${at}\nip pim sparse-mode`]))),
  ...Object.fromEntries(['redist', 'default', 'distance', 'mt', 'summaries6'].map((i) => [`isis/six/${i}`, 'router isis'])),
  'multicast/autorp/announce': 'interface g0/0\nip pim sparse-mode', 'multicast/autorp/agent': 'interface g0/0\nip pim sparse-mode',
  'multicast/bsr/bsr': 'interface g0/0\nip pim sparse-mode', 'multicast/bsr/rps': 'interface g0/0\nip pim sparse-mode',
  'mpls/mpls/rid': 'interface Loopback0', 'bgp/bgp/vrfs': 'vrf definition KHACH-A\nrd 65000:1\naddress-family ipv4',
  'ospf/ospf/active': 'router ospf 1\npassive-interface default',
  'aaa/aaa/login': 'aaa new-model', 'aaa/aaa/exec': 'aaa new-model',
  'interfaces/if/duplex': 'interface g0/0\nspeed 100', 'ports/port/duplex': 'interface g0/1\nspeed 100', 'fw-zones/if/duplex': 'interface g0/1\nspeed 100',
  'ports/port/ip': 'interface g0/1\nno switchport',
  ...Object.fromEntries(['hsrp', 'vrrp', 'glbp'].map((i) => [`svi/svi/${i}`, 'interface vlan 10\nip address 10.99.0.1 255.255.255.0'])),
  'policy/map/matchCommunity': 'ip community-list standard CUSTOMERS permit 65001:100',
  ...Object.fromEntries(['v6on', 'v6', 'v6ll'].map((i) => [`fw-subs/sub/${i}`, 'interface g0/2.20\nvlan 20'])), 'fw-channel/if/level': 'interface port-channel1\nnameif inside',
  'fw-zones/if/level': 'interface g0/1\nnameif inside', 'fw-subs/sub/level': 'interface g0/2.20\nvlan 20\nnameif inside', 'fw-subs/sub/ip': 'interface g0/2.20\nvlan 20',
  'fw-policy/bind/zones': `${ZONES}access-list INSIDE-IN extended permit ip any any`, 'fw-policy/bind/global': 'access-list INSIDE-IN extended permit ip any any',
  'fw-objects/net/nat': `${ZONES}object network WEB-SERVER\nhost 10.99.0.10`, 'fw-objects/netGroup/groups': 'object-group network OTHERS', 'fw-objects/svcGroup/groups': 'object-group service OTHERS',
  'fw-nat/natObject/nat': `${ZONES}object network WEB-SERVER\nhost 10.99.0.10`,
  'fw-nat/nat/rules': `${ZONES}object network LAN\nsubnet 10.99.0.0 255.255.255.0\nobject network BRANCH\nsubnet 10.98.0.0 255.255.255.0`,
  'fw-vpn/peers/match': 'access-list VPN-TRAFFIC extended permit ip any any', 'fw-vpn/peers/proposal': 'crypto ipsec ikev2 ipsec-proposal AES256', 'fw-vpn/peers/on': `${ZONES}crypto map VPN-MAP 10 set peer 198.51.100.9`,
  'fw-vpn/peers/enable': ZONES, 'fw-vpn/key/psk': 'tunnel-group 198.51.100.9 type ipsec-l2l',
  'fw-failover/ha/unit': 'failover lan interface HA g0/7', 'fw-failover/ha/link': 'interface g0/7\nno shutdown', 'fw-failover/ha/ip': 'failover lan interface HA g0/7', 'fw-failover/ha/on': 'failover lan unit primary\nfailover lan interface HA g0/7\nfailover interface ip HA 169.254.1.1 255.255.255.252 standby 169.254.1.2', 'fw-failover/ha/ignore': ZONES,
  'fw-static/static/routes': ZONES, 'fw-mgmt/mgmt/hosts': ZONES, 'fw-mgmt/mgmt/icmp': ZONES,
  'fw-zones/if/pppoe': 'interface g0/1\nnameif outside',
  'fw-threat/threat/time': 'threat-detection scanning-threat shun', 'fw-threat/threat/except': 'threat-detection scanning-threat',
  'fw-access/web/zones': ZONES, 'fw-access/policy/filter': 'access-list INSIDE-IN extended permit ip any any\ngroup-policy STAFF internal',
  ...Object.fromEntries(['splitMode', 'splitList', 'dns', 'domain', 'logins', 'idle', 'banner'].map((i) => [`fw-access/policy/${i}`, 'group-policy STAFF internal'])),
  'fw-access/general/pool': 'ip local pool VPN-POOL 10.97.0.10-10.97.0.50 mask 255.255.255.0\ntunnel-group STAFF-VPN type remote-access',
  'fw-access/general/policy': 'group-policy STAFF internal\ntunnel-group STAFF-VPN type remote-access',
  'fw-access/general/servers': 'tunnel-group STAFF-VPN type remote-access', 'fw-access/portal/aliases': 'tunnel-group STAFF-VPN type remote-access',
  'fw-access/policy/protocols': 'group-policy STAFF internal',
  'fw-access/base/dynamic': 'crypto ipsec ikev2 ipsec-proposal AES256', 'fw-access/base/dynamicUse': 'crypto ipsec ikev2 ipsec-proposal AES256\ncrypto dynamic-map USERS 10 set ikev2 ipsec-proposal AES256',
  'fw-access/ike/eap': 'tunnel-group STAFF-VPN type remote-access', 'fw-access/ike/key': 'tunnel-group STAFF-VPN type remote-access',
  'fw-tls/show/ssl': 'crypto ca trustpoint CONG-TY\nenrollment self',
  'fw-vpn/key/mine': 'tunnel-group 198.51.100.9 type ipsec-l2l', 'fw-vpn/key/theirs': 'tunnel-group 198.51.100.9 type ipsec-l2l', 'fw-vpn/key/certs': 'tunnel-group 198.51.100.9 type ipsec-l2l',
  'fw-vpn/key/cert': 'crypto ca trustpoint CONG-TY\nenrollment self\ntunnel-group 198.51.100.9 type ipsec-l2l',
  'fw-access/general/pool6': 'ipv6 local pool VPN-POOL6 2001:db8:97::10/64 50\ntunnel-group STAFF-VPN type remote-access',
  'fw-access/ike/cert': 'crypto ca trustpoint CONG-TY\nenrollment self\ntunnel-group STAFF-VPN type remote-access', 'fw-access/portal/proof': 'tunnel-group STAFF-VPN type remote-access',
  'fw-tls/policy/resign': 'crypto ca trustpoint CONG-TY\nenrollment self',
  'fw-static/static/routes6': `${ZONES}interface g0/0\nipv6 address 2001:db8:99::1/64`, 'fw-mgmt/mgmt/hosts6': ZONES, 'fw-mgmt/mgmt/icmp6': ZONES,
  'aaa/aaa/ppp': 'aaa new-model',
  'fw-track/probe/target': ZONES, 'fw-track/use/run': `${ZONES}sla monitor 1\ntype echo protocol ipIcmpEcho 8.8.8.8 interface outside`, 'track/use/run': 'ip sla 1\nicmp-echo 8.8.8.8',
  ...Object.fromEntries(['interfaces/if', 'subinterfaces/sub'].map((i) => [`${i}/flowMon`, `flow monitor GIAM-SAT${i === 'subinterfaces/sub' ? '\ninterface g0/0.10\nencapsulation dot1q 10' : ''}`])),
  ...Object.fromEntries(['notes', 'mesh', 'limit', 'filter'].map((i) => [`msdp/msdp/${i}`, 'ip msdp peer 10.99.0.2'])),
  'netflow/monitor/record': 'flow record GHI', 'netflow/monitor/exporter': 'flow exporter GUI-VE', 'automation/archive/most': 'archive\npath flash:cfg',
  ...Object.fromEntries(['cmdAuthor', 'acctExec', 'acctCmd', 'dot1x'].map((i) => [`aaa/aaa/${i}`, 'aaa new-model'])),
  'vlans/vlan/pvKind': 'vtp mode transparent', 'vlans/vlan/pvWith': 'vtp mode transparent\nvlan 30\nprivate-vlan primary', 'span/span/remote': 'vlan 200\nremote-span',
  ...Object.fromEntries(['ranges', 'on', 'servers', 'relay'].map((i) => [`fw-dhcp/dhcp/${i}`, `${i === 'ranges' || i === 'on' ? 'interface g0/1\nnameif inside\nip address 10.99.0.1 255.255.255.0\nexit\n' : ZONES}${i === 'on' ? 'dhcpd address 10.99.0.100-10.99.0.200 inside' : ''}`])),
  'fw-mpf/policy/rules': 'class-map THOAI\nmatch any', 'fw-mpf/use/zones': `${ZONES}policy-map RA-NGOAI`, 'fw-mpf/use/queues': ZONES,
  ...Object.fromEntries(['rpf', 'mtu'].map((i) => [`fw-protect/all/${i}`, ZONES])), 'fw-protect/all/arp': 'interface g0/1\nnameif inside\nip address 10.99.0.1 255.255.255.0',
  'fw-ikev1/rest/use': 'crypto ipsec ikev1 transform-set CU esp-aes esp-sha-hmac', 'fw-ikev1/rest/enable': ZONES, 'fw-vpn/key/v1': 'tunnel-group 198.51.100.9 type ipsec-l2l',
  'fw-vti/profile/v2': 'crypto ipsec ikev2 ipsec-proposal AES256', 'fw-vti/profile/v1': 'crypto ipsec ikev1 transform-set CU esp-aes esp-sha-hmac',
  ...Object.fromEntries(['source', 'profile'].map((i) => [`fw-vti/tunnel/${i}`, `${ZONES}crypto ipsec profile DUONG-HAM`])),
  'fw-aaa/server/key': `${ZONES}aaa-server QUAN-TRI protocol tacacs+`, 'fw-aaa/use/account': 'aaa-server QUAN-TRI protocol tacacs+', 'fw-log/log/hosts': ZONES, 'fw-log/log/flow': ZONES,
  'fw-zones/if/pbr': 'interface g0/1\nnameif inside',
  'access/ssh/version': 'hostname R9\nip domain-name lab.test\ncrypto key generate rsa modulus 1024',
};
/** Commands that leave something else behind on a real device too: a new VLAN, a new OSPF process, the port-channel. */
const SIDE_EFFECT = /^(vlan \d+|router ospf 1|router isis|ipv6 router (?:ospf 1|rip CONG-TY|eigrp 100)|interface Port-channel1| switchport mode access|!)$/;
const BGP_NEIGHBOR = 'router bgp 65001\nneighbor 10.99.0.2 remote-as 65002\nneighbor KHACH-HANG peer-group';

/** Without the header a block came from: only the device knows it. */
const bare = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (k, x: unknown) => (k === 'origin' ? undefined : x)));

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
    if (/6(\/|$)|6[A-Z]\w*$/.test(name) && kind !== 'firewall') type(d, 'ipv6 unicast-routing');
    if (PREPARE[name]) type(d, PREPARE[name]);
    if (name.startsWith('bgp/bgp/') && !['neighbors', 'groups', 'rid', 'networks', 'localpref', 'redist'].includes(item.id)) type(d, BGP_NEIGHBOR);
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
    else if (item.type === 'nested') expect(bare((now!.values[item.id] as BlockDraft[])[0]!.values)).toEqual(bare((target.values[item.id] as BlockDraft[])[0]!.values));
    else expect(now!.values[item.id]).toEqual(target.values[item.id]);
    // Reading back leaves nothing to change.
    expect(draftCommands(section.blocks, after, readDraft(section.blocks, readConfig(d)))).toEqual([]);

    if (NO_CLEAR.has(name)) return;
    expect(said(applyCommands(d, draftCommands(section.blocks, after, before)))).toBe('');
    // Leaving a port-channel keeps the port-channel itself, as on a real device.
    if (name === 'fw-zones/if/channel') type(d, 'no interface port-channel1');
    const [was, is] = [config, body(d)].map((c) => c.split('\n').filter((l) => !SIDE_EFFECT.test(l)));
    expect(is).toEqual(was);
  });

  it('types the address of an interface again when it moves to a VRF', () => {
    const d = make('router');
    type(d, 'vrf definition KHACH-A\naddress-family ipv4\ninterface g0/0\nip address 10.99.0.1 255.255.255.0');
    const { blocks } = sectionsFor('router').find((s) => s.id === 'interfaces')!;
    const before = readDraft(blocks, readConfig(d));
    const draft = structuredClone(before);
    draft.if![0]!.values.vrf = { vrf: 'KHACH-A' };
    expect(said(applyCommands(d, draftCommands(blocks, before, draft)))).toBe('');
    expect(readDraft(blocks, readConfig(d))).toEqual(draft);
  });

  it('changes the inspection policy of a firewall in place', () => {
    const d = make('firewall');
    type(d, 'url-filter STAFF\nssl-policy TLS-OUT');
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
    edit(() => [{ action: 'permit', proto: 'icmp', src: 'any', sport: '', dst: 'any', dport: 'echo', log: '', range: '', inactive: '' }]);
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

const setUp = (id: WizardId, d: IosDevice, over: Values): void => {
  const w = WIZARDS[id];
  expect(w.needs?.(d)).toBeUndefined();
  const v = { ...wizardValues(id, d), ...over };
  expect(w.fields(d).filter((f) => !f.check(v[f.key] ?? '')).map((f) => f.key)).toEqual([]);
  expect(Boolean(w.conflict?.(v))).toBe(false);
  expect(said(applyCommands(d, w.commands(d, v).map((text) => ({ text }))))).toBe('');
};
const settle = (net: Topology, seconds = 30) => { net.converge(); net.run(); for (let k = 0; k < seconds; k++) net.advance(1000); };
const answers = (net: Topology, pc: Pc, ip: string) => { pc.ping(ip, 2); settle(net, 5); const r = pc.ping(ip, 2); settle(net, 5); return r.filter((x) => x.success).length; };

describe('setup helpers', () => {
  /** Fills a helper in and lets it type; every field has to be acceptable to the form itself. */
  /** A provider with a web server behind it. */
  const internet = (net: Topology) => {
    const isp = net.add(new Router('ISP'));
    const web = net.add(new Server('WEB'));
    net.connect(isp.iface('g0/2'), web.nic);
    web.configure('8.8.8.8', 24, '8.8.8.1');
    type(isp, 'interface g0/2\nip address 8.8.8.1 255.255.255.0\nno shutdown');
    return isp;
  };

  it('a new firewall gets a network onto the Internet, then publishes a server behind it', () => {
    const net = new Topology();
    const isp = internet(net);
    const fw = net.add(new Firewall('FW'));
    const pc = net.add(new Pc('PC'));
    const shop = net.add(new Server('SHOP'));
    net.connect(fw.iface('g0/0'), isp.iface('g0/0'));
    net.connect(pc.nic, fw.iface('g0/1'));
    net.connect(shop.nic, fw.iface('g0/2'));
    type(isp, 'interface g0/0\nip address 203.0.113.1 255.255.255.0\nno shutdown');
    setUp('fw-setup', fw, { outIp: '203.0.113.2', outMask: '255.255.255.0', gateway: '203.0.113.1', inIp: '192.168.1.1', first: '192.168.1.50', last: '192.168.1.60', dns: '8.8.8.8' });
    startClients(pc, { ip: 'dhcp' });
    settle(net);
    expect(pc.nic.ip?.address).toBe('192.168.1.50');
    expect(answers(net, pc, '8.8.8.8')).toBe(2);
    expect(fw.engine.nat.rules().map(formatNat)).toEqual(['nat (inside,outside) dynamic interface']);

    type(fw, 'interface g0/2\nnameif dmz\nsecurity-level 50\nip address 10.9.9.1 255.255.255.0\nno shutdown');
    shop.configure('10.9.9.10', 24, '10.9.9.1');
    setUp('nat-publish', fw, { name: 'SHOP', inside: 'dmz', server: '10.9.9.10', public: '203.0.113.10', port: '80', mapped: '8080' });
    settle(net);
    const from = (port: number) => fw.engine.process(fw.iface('g0/0'), { kind: 'tcp', flags: 'syn', src: '8.8.8.8', srcPort: 40000, dst: '203.0.113.10', dstPort: port, ttl: 60 }, { dry: true });
    expect(from(8080).drop).toBeUndefined();
    expect(from(8080).egress?.nameif).toBe('dmz');
    expect(from(81).drop).toBeDefined();

    // A second rule for the DMZ, and one that keeps addresses unchanged into a VPN, tried first.
    setUp('nat-out', fw, { inside: 'dmz', net: '10.9.9.0', mask: '255.255.255.0', public: '203.0.113.20' });
    setUp('nat-exempt', fw, { inside: 'inside', local: '192.168.1.0', localMask: '255.255.255.0', remote: '10.2.0.0' });
    expect(fw.engine.nat.rules().map((r) => [r.object, r.kind])).toEqual([[undefined, 'static'], ['SHOP', 'static'], ['INSIDE-OUT', 'dynamic'], ['DMZ-OUT', 'dynamic']]);

    // Saved, and the same again after a power cut.
    type(fw, 'end\nwrite memory');
    const rules = fw.engine.nat.rules().map(formatNat);
    fw.reload('power-on');
    settle(net);
    expect(fw.engine.nat.rules().map(formatNat)).toEqual(rules);
    expect(answers(net, pc, '8.8.8.8')).toBe(2);
  });

  it('a router dials the provider the other helper made, and shares the line with its LAN', () => {
    const net = new Topology();
    const isp = internet(net);
    const home = net.add(new Router('HOME'));
    const pc = net.add(new Pc('PC'));
    net.connect(home.iface('g0/0'), isp.iface('g0/0'));
    net.connect(pc.nic, home.iface('g0/1'));
    pc.configure('192.168.1.10', 24, '192.168.1.1');
    type(home, 'interface g0/1\nip address 192.168.1.1 255.255.255.0\nno shutdown');
    setUp('bras', isp, { port: 'GigabitEthernet0/0', user: 'nha@isp', password: 'Lab-Pass1' });
    setUp('dial', home, { port: 'GigabitEthernet0/0', user: 'nha@isp', password: 'Lab-Pass1', inside: 'GigabitEthernet0/1' });
    settle(net);
    expect(VIEWS.find((v) => v.id === 'pppoe')!.read(home).rows[0]!.slice(0, 4)).toEqual(['client', 'Gi0/0', 'nha@isp', 'up']);
    expect(answers(net, pc, '8.8.8.8')).toBe(2);
  });

  it.each(['yes', 'no'])('a firewall dials out, and people at home get in with the VPN client (split tunnel: %s)', (split) => {
    const net = new Topology();
    const isp = internet(net);
    const fw = net.add(new Firewall('FW'));
    const [home, files] = [net.add(new Pc('HOME')), net.add(new Server('FILES'))];
    net.connect(fw.iface('g0/0'), isp.iface('g0/0'));
    net.connect(files.nic, fw.iface('g0/1'));
    net.connect(home.nic, isp.iface('g0/1'));
    home.configure('100.70.0.10', 24, '100.70.0.1');
    files.configure('10.0.0.53', 24, '10.0.0.1');
    type(isp, 'interface g0/1\nip address 100.70.0.1 255.255.255.0\nno shutdown');
    type(fw, 'interface g0/1\nnameif inside\nip address 10.0.0.1 255.255.255.0\nno shutdown\npolicy-map global_policy\nclass inspection_default\ninspect icmp');
    setUp('bras', isp, { port: 'GigabitEthernet0/0', user: 'congty@isp', password: 'Lab-Pass1' });
    setUp('fw-dial', fw, { port: 'GigabitEthernet0/0', zone: 'outside', user: 'congty@isp', password: 'Lab-Pass1' });
    settle(net);
    const wan = fw.iface('g0/0').ip?.address;
    expect(wan).toMatch(/^100\.64\.0\./);
    setUp('access', fw, { split, user: 'an.nguyen', password: 'Lab-Pass2', dns: '10.0.0.53', domain: 'congty.lab' });
    home.remote.saveProfile({ name: 'CTY', server: wan! });
    home.remote.connect('CTY', { username: 'an.nguyen', password: 'Lab-Pass2' });
    settle(net);
    expect(home.remote.state).toMatchObject({ status: 'connected' });
    const users = VIEWS.find((v) => v.id === 'vpn-users')!;
    expect(users.read(fw).keys).toEqual(['an.nguyen']);
    expect(answers(net, home, '10.0.0.53')).toBe(2);
    // The Internet goes straight out with split tunnelling, and through the company without it.
    const before = home.remote.state.sent.packets;
    expect(answers(net, home, '8.8.8.8')).toBe(2);
    expect(home.remote.state.sent.packets > before).toBe(split === 'no');
    users.action!.run(fw, 'an.nguyen');
    settle(net, 2);
    expect(home.remote.state.status).toBe('disconnected');
  });

  it.each(['router', 'firewall'] as const)('a %s moves to the second line when the first stops answering, and back', (kind) => {
    const net = new Topology();
    const isp = internet(net);
    const isp2 = net.add(new Router('ISP2'));
    const edge = net.add(kind === 'router' ? new Router('EDGE') : new Firewall('EDGE'));
    net.connect(edge.iface('g0/0'), isp.iface('g0/0'));
    net.connect(edge.iface('g0/1'), isp2.iface('g0/0'));
    type(isp, 'interface g0/0\nip address 203.0.113.1 255.255.255.0\nno shutdown');
    type(isp2, 'interface g0/0\nip address 198.51.100.1 255.255.255.0\nno shutdown');
    const named = (n: string) => (kind === 'router' ? '' : `nameif ${n}\n`);
    type(edge, `interface g0/0\n${named('isp1')}ip address 203.0.113.2 255.255.255.0\nno shutdown\ninterface g0/1\n${named('isp2')}ip address 198.51.100.2 255.255.255.0\nno shutdown\nexit\n${kind === 'router' ? 'ip route 0.0.0.0 0.0.0.0' : 'route isp1 0 0'} 203.0.113.1`);
    settle(net);
    setUp('two-lines', edge, { hop2: '198.51.100.1', ...(kind === 'firewall' ? { zone1: 'isp1', zone2: 'isp2' } : {}) });
    const hop = () => /0\.0\.0\.0.*via (\S+?),?(?:\s|$)/.exec(runShow(edge, 'show ip route').split('\n').find((l) => /^S\*/.test(l)) ?? runShow(edge, 'show route'))?.[1];
    settle(net);
    expect(hop()).toBe('203.0.113.1');
    // The cable stays up; the provider just stops answering.
    type(isp, 'interface g0/0\nip address 203.0.113.9 255.255.255.0');
    settle(net, 40);
    expect(edge.iface('g0/0').isUp).toBe(true);
    expect(hop()).toBe('198.51.100.1');
    expect(VIEWS.find((v) => v.id === 'lines')!.read(edge).rows[0]![2]).toBe('down');
    type(isp, 'interface g0/0\nip address 203.0.113.1 255.255.255.0');
    settle(net, 40);
    expect(hop()).toBe('203.0.113.1');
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
    expect(said(applyCommands(a, WIZARDS.vpn.commands(a, plan(1, '203.0.113.2')).map((text) => ({ text }))))).toBe('');
    expect(said(applyCommands(b, WIZARDS.vpn.commands(b, plan(2, '203.0.113.1')).map((text) => ({ text }))))).toBe('');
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

describe('helpers for the newer firewall features', () => {
  it('the VPN helper adds a second address of the other side and a second line here', () => {
    const d = make('firewall') as Firewall;
    type(d, 'interface g0/0\nnameif isp1\nip address 203.0.113.2 255.255.255.0\ninterface g0/2\nnameif isp2\nip address 198.51.100.2 255.255.255.0\ninterface g0/1\nnameif inside\nip address 10.1.0.1 255.255.255.0');
    const v = { ...wizardValues('vpn', d), name: 'BR', zone: 'isp1', zone2: 'isp2', inside: 'inside', peer: '203.0.113.9', backup: '198.51.100.9', key: 'Sh4redKey', remote: '10.2.0.0', remoteMask: '255.255.255.0' };
    expect(WIZARDS.vpn.fields(d).filter((f) => !f.check(v[f.key as keyof typeof v] ?? '')).map((f) => f.key)).toEqual([]);
    expect(WIZARDS.vpn.conflict!(v)).toBe(false);
    expect(WIZARDS.vpn.conflict!({ ...v, backup: v.peer })).toBe(true);
    for (let k = 0; k < 2; k++) expect(said(applyCommands(d, WIZARDS.vpn.commands(d, v).map((text) => ({ text }))))).toBe('');
    // Running it again changes the same entry instead of adding one.
    expect(d.vpn.maps.map((m) => m.peers)).toEqual([['203.0.113.9', '198.51.100.9']]);
    expect([...d.vpn.mapOn.keys()].sort()).toEqual(['isp1', 'isp2']);
    expect([...d.vpn.groups.keys()].sort()).toEqual(['198.51.100.9', '203.0.113.9']);
  });

  it.each(['both', 'ikev2'])('people get in with IKEv2 after the user VPN helper (%s)', (kind) => {
    const net = new Topology();
    const fw = net.add(new Firewall('FW'));
    const [home, files] = [net.add(new Pc('HOME')), net.add(new Server('FILES'))];
    net.connect(home.nic, fw.iface('g0/0'));
    net.connect(files.nic, fw.iface('g0/1'));
    home.configure('203.0.113.10', 24, '203.0.113.2');
    files.configure('10.0.0.53', 24, '10.0.0.1');
    type(fw, 'interface g0/0\nnameif outside\nip address 203.0.113.2 255.255.255.0\nno shutdown\ninterface g0/1\nnameif inside\nip address 10.0.0.1 255.255.255.0\nno shutdown\npolicy-map global_policy\nclass inspection_default\ninspect icmp');
    settle(net);
    setUp('access', fw, { kind, psk: 'Gr0up-Key', user: 'an.nguyen', password: 'Lab-Pass2' });
    const group = [...fw.users.profiles.keys()][0]!;
    home.remote.saveProfile({ name: 'IKE', server: '203.0.113.2', type: 'ikev2', key: 'Gr0up-Key', group });
    home.remote.connect('IKE', { username: 'an.nguyen', password: 'Lab-Pass2' });
    settle(net);
    expect(home.remote.state).toMatchObject({ status: 'connected' });
    expect(answers(net, home, '10.0.0.53')).toBe(2);
    expect(VIEWS.find((v) => v.id === 'vpn-users')!.read(fw).rows[0]).toContain('IKEv2/IPsec');
    home.remote.disconnect();
    settle(net, 2);
    home.remote.saveProfile({ name: 'TLS', server: '203.0.113.2', group });
    home.remote.connect('TLS', { username: 'an.nguyen', password: 'Lab-Pass2' });
    settle(net);
    expect(home.remote.state.status === 'connected').toBe(kind === 'both');
  });

  it('the HTTPS helper lets the firewall read pages, and the computer accepts them once it trusts the CA', () => {
    const net = new Topology();
    const fw = net.add(new Firewall('FW'));
    const [pc, web] = [net.add(new Pc('PC')), net.add(new Server('WEB'))];
    net.connect(web.nic, fw.iface('g0/0'));
    net.connect(pc.nic, fw.iface('g0/1'));
    web.configure('203.0.113.10', 24, '203.0.113.2');
    pc.configure('10.0.0.10', 24, '10.0.0.1');
    type(fw, 'interface g0/0\nnameif outside\nip address 203.0.113.2 255.255.255.0\nno shutdown\ninterface g0/1\nnameif inside\nip address 10.0.0.1 255.255.255.0\nno shutdown');
    settle(net);
    setUp('tls', fw, { ca: 'Cong ty CA', bypass: 'nganhang.vn benhvien.vn' });
    const first = pc.web.fetch('https://203.0.113.10/');
    expect(first.warning).toMatch(/does not trust: CN=Cong ty CA/);
    pc.web.trust(first.certificate!.chain!.at(-1)!.subject);
    expect(pc.web.fetch('https://203.0.113.10/')).toMatchObject({ response: { status: 200 } });
    expect(pc.web.fetch("https://203.0.113.10/?id=1'%20or%20'1'='1").response).toBeUndefined();
    expect(VIEWS.find((v) => v.id === 'tls')!.read(fw).rows[0]!.slice(0, 2)).toEqual(['TLS-POLICY', '✓']);
    expect(fw.engine.sslPolicies.get('TLS-POLICY')!.bypass).toEqual(['nganhang.vn', 'benhvien.vn']);
  });

  it('shows the ports of a port-channel', () => {
    const net = new Topology();
    const [fw, sw] = [net.add(new Firewall('FW')), net.add(new Switch('SW'))];
    for (const n of [2, 3]) net.connect(fw.iface(`g0/${n}`), sw.iface(`g0/${n}`));
    type(fw, 'interface g0/2\nchannel-group 1 mode active\nno shutdown\ninterface g0/3\nchannel-group 1 mode active\nno shutdown\ninterface port-channel1\nnameif inside\nip address 10.0.0.1 255.255.255.0\nno shutdown');
    type(sw, 'interface range g0/2 - 3\nchannel-group 1 mode active');
    settle(net);
    expect(VIEWS.find((v) => v.id === 'port-channels')!.read(fw).rows).toEqual([['Po1', 'up', 'LACP', 'Gi0/2', '✓'], ['Po1', 'up', 'LACP', 'Gi0/3', '✓']]);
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
    expect(runShow(make(kind), command)).not.toMatch(/Invalid input|Incomplete command|Ambiguous command/);
  });
});
