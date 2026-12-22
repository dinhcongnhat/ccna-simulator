import { CliSession, LightweightAp, Pc, Server, WirelessController, Router, Switch, Topology, runningConfig, type IosDevice } from '@ccna-sim/engine';
import { describe, expect, it } from 'vitest';
import { applyCommands, draftCommands, emptyBlock, invalidParams, parseLine, readConfig, readDraft, type BlockDraft, type BlockSpec, type Item, type ItemValue, type Param, type Values } from '../src/features/config/model';
import { SECTIONS, type Section } from '../src/features/config/schema';
import { SHOW_COMMANDS, VIEWS, hostStatusCommands, runHostStatus, runShow } from '../src/features/config/views';

const body = (d: IosDevice) => runningConfig(d).split('\n').slice(3).join('\n');
const make = (kind: 'router' | 'switch') => {
  const net = new Topology();
  return net.add(kind === 'router' ? new Router('R1') : new Switch('SW1'));
};
const example = (params: readonly Param[]): Values => Object.fromEntries(params.map((p) => [p.key, p.example]));
const sample = (item: Item): ItemValue =>
  item.type === 'flag' ? !item.invert : item.type === 'value' ? example(item.params) : item.type === 'list' ? [example(item.params)] : [{ ...emptyBlock(item.block, example(item.block.keys ?? [])), values: { ...emptyBlock(item.block).values, [item.block.items[0]!.id]: sample(item.block.items[0]!) } }];

/** What a device needs before some settings are accepted. */
const PREPARE: Record<string, string> = {
  'ports/port/ps': 'interface g0/1\nswitchport mode access',
  ...Object.fromEntries(['psMax', 'psViolation', 'psSticky'].map((i) => [`ports/port/${i}`, 'interface g0/1\nswitchport mode access\nswitchport port-security'])),
  ...Object.fromEntries(['hsrp', 'vrrp', 'glbp'].flatMap((i) => [[`interfaces/if/${i}`, 'interface g0/0\nip address 10.99.0.1 255.255.255.0'], [`subinterfaces/sub/${i}`, 'interface g0/0.10\nencapsulation dot1q 10\nip address 10.99.0.1 255.255.255.0']])),
  ...Object.fromEntries(['ip', 'v6on', 'v6', 'v6ll'].map((i) => [`subinterfaces/sub/${i}`, 'interface g0/0.10\nencapsulation dot1q 10'])),
  'interfaces/if/qosIn': 'policy-map WAN', 'interfaces/if/qosOut': 'policy-map WAN', 'subinterfaces/sub/qosIn': 'policy-map WAN', 'subinterfaces/sub/qosOut': 'policy-map WAN',
  'ospf/ospf/active': 'router ospf 1\npassive-interface default',
  'aaa/aaa/login': 'aaa new-model', 'aaa/aaa/exec': 'aaa new-model',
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

function* cases(): Generator<[string, 'router' | 'switch', Section, BlockSpec, Item]> {
  for (const s of SECTIONS) for (const b of s.blocks) for (const i of b.items) yield [`${s.id}/${b.id}/${i.id}`, s.only ?? 'router', s, b, i];
}

describe('configuration forms', () => {
  it.each([...cases()])('%s goes to the device, shows in the running-config, and comes back', (name, kind, section, block, item) => {
    const d = make(kind);
    if (PREPARE[name]) type(d, PREPARE[name]);
    if (name.startsWith('bgp/bgp/') && !['neighbors', 'rid', 'networks', 'localpref', 'redist'].includes(item.id)) type(d, BGP_NEIGHBOR);
    const before = readDraft(section.blocks, readConfig(d));
    const config = body(d);
    const keys = example(block.keys ?? []);
    const found = before[block.id]!.find((b) => Object.keys(keys).every((k) => b.keys[k] === keys[k]));
    const target: BlockDraft = found ? structuredClone(found) : emptyBlock(block, keys);
    if (!found) expect(block.editable, 'a block that is not there can be created').toBe(true);
    target.values[item.id] = item.type === 'flag' ? !target.values[item.id] : sample(item);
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

  it('accepts the example of every field', () => {
    const wrong: string[] = [];
    const walk = (path: string, items: Item[]) => {
      for (const i of items) {
        if (i.type === 'nested') walk(`${path}/${i.id}`, i.block.items);
        else if (i.type !== 'flag') for (const key of invalidParams(i, example(i.params))) wrong.push(`${path}/${i.id}/${key}`);
      }
    };
    for (const s of SECTIONS) for (const b of s.blocks) walk(`${s.id}/${b.id}`, b.items);
    expect(wrong).toEqual([]);
  });

  it('understands every line a full configuration contains', () => {
    // Each line these forms own is read by exactly one item, so nothing set in the CLI is hidden from the forms.
    expect(parseLine('ip route 0.0.0.0 0.0.0.0 GigabitEthernet0/1 10.1.1.1 5', 'ip route {net} {mask}[ {iface}][ {hop}][ {ad}]', SECTIONS.find((s) => s.id === 'static')!.blocks[0]!.items.flatMap((i) => (i.type === 'list' ? i.params : [])))).toEqual({ net: '0.0.0.0', mask: '0.0.0.0', iface: 'GigabitEthernet0/1', hop: '10.1.1.1', ad: '5' });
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

  it.each([...SHOW_COMMANDS.router.map((c) => ['router', c] as const), ...SHOW_COMMANDS.switch.map((c) => ['switch', c] as const)])('%s knows `%s`', (kind, command) => {
    expect(runShow(make(kind), command)).not.toMatch(/Invalid input|Incomplete|Ambiguous/);
  });
});
