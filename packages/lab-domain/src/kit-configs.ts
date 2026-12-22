import type { RackKit } from './workbench';

/**
 * What the devices of a ready-made rack are configured with, by the key they have in the kit.
 * Every address is inside 10.<100 + site>.0.0/16 (and the outside of the firewalls in a /24 per
 * site), so two kits with different site numbers can be cabled together.
 */
type Specs = Record<string, Record<string, unknown>>;

const MASK = '255.255.255.0';
const cfg = (text: string) => `configure terminal\n${text.trim()}\nend`;
const vlans = (...list: [number, string][]) => list.map(([id, name]) => `vlan ${id}\n name ${name}\n exit`).join('\n');
const access = (port: string, vlan: number, description: string) =>
  `interface ${port}\n description ${description}\n switchport mode access\n switchport access vlan ${vlan}\n spanning-tree portfast\n exit`;
const trunk = (port: string, allowed: string, description: string) =>
  `interface ${port}\n description ${description}\n switchport mode trunk\n switchport trunk allowed vlan ${allowed}\n exit`;
const routed = (port: string, ip: string, mask: string, description: string, onSwitch = false) =>
  `interface ${port}\n description ${description}\n${onSwitch ? ' no switchport\n' : ''} ip address ${ip} ${mask}\n no shutdown\n exit`;
const pool = (net: string, name: string, dns?: string) =>
  `ip dhcp excluded-address ${net}.1 ${net}.99\nip dhcp pool ${name}\n network ${net}.0 ${MASK}\n default-router ${net}.1\n${dns ? ` dns-server ${dns}\n` : ''} exit`;
const mgmt = (ip: string, gateway: string) => `interface vlan 99\n ip address ${ip} ${MASK}\n no shutdown\n exit\nip default-gateway ${gateway}`;
const P2P = '255.255.255.252';

function smallOffice(net: string): Specs {
  const sub = (vlan: number, name: string) => `interface Gi0/0.${vlan}\n description ${name}\n encapsulation dot1Q ${vlan}\n ip address ${net}.${vlan}.1 ${MASK}\n exit`;
  return {
    r: {
      config: cfg(
        [`interface Gi0/0\n description OFFICE-SWITCH\n no shutdown\n exit`, sub(10, 'STAFF'), sub(99, 'MGMT'), pool(`${net}.10`, 'STAFF'), pool(`${net}.99`, 'MGMT')].join('\n'),
      ),
    },
    sw: {
      config: cfg(
        [vlans([10, 'STAFF'], [99, 'MGMT']), access('Gi0/1', 10, 'PC'), access('Gi0/2', 10, 'PC'), access('Gi0/3', 99, 'AP'), trunk('Gi0/24', '10,99', 'ROUTER'), mgmt(`${net}.99.2`, `${net}.99.1`)].join('\n'),
      ),
    },
    pc1: { ip: 'dhcp' },
    pc2: { ip: 'dhcp' },
    ap: { ip: 'dhcp' },
  };
}

function floor(net: string): Specs {
  const names: [number, string][] = [[10, 'STAFF'], [20, 'FINANCE'], [30, 'VOICE'], [99, 'MGMT']];
  return {
    dist: {
      config: cfg(
        [
          vlans(...names),
          'ip routing\nspanning-tree vlan 10,20,30,99 priority 4096',
          routed('Gi0/1', `${net}.0.2`, P2P, 'ROUTER', true),
          trunk('Gi0/25', '10,30,99', 'ACCESS-1'),
          trunk('Gi0/26', '20,99', 'ACCESS-2'),
          ...names.map(([v, n]) => `interface vlan ${v}\n description ${n}\n ip address ${net}.${v}.1 ${MASK}\n no shutdown\n exit`),
          pool(`${net}.10`, 'STAFF'),
          pool(`${net}.20`, 'FINANCE'),
          pool(`${net}.30`, 'VOICE'),
          `router ospf 1\n router-id ${net}.0.2\n passive-interface default\n no passive-interface Gi0/1\n network ${net}.0.0 0.0.255.255 area 0\n exit`,
        ].join('\n'),
      ),
    },
    acc1: { config: cfg([vlans([10, 'STAFF'], [30, 'VOICE'], [99, 'MGMT']), access('Gi0/1', 10, 'PC'), access('Gi0/2', 30, 'PHONE'), trunk('Gi0/25', '10,30,99', 'DISTRIBUTION'), mgmt(`${net}.99.11`, `${net}.99.1`)].join('\n')) },
    acc2: { config: cfg([vlans([20, 'FINANCE'], [99, 'MGMT']), access('Gi0/1', 20, 'PC'), trunk('Gi0/25', '20,99', 'DISTRIBUTION'), mgmt(`${net}.99.12`, `${net}.99.1`)].join('\n')) },
    r: {
      config: cfg(
        [
          routed('Gi0/0', `${net}.0.1`, P2P, 'DISTRIBUTION'),
          `interface Loopback0\n ip address ${net}.255.1 255.255.255.255\n exit`,
          `router ospf 1\n router-id ${net}.255.1\n network ${net}.0.0 0.0.255.255 area 0\n exit`,
        ].join('\n'),
      ),
    },
    pc1: { ip: 'dhcp' },
    pc2: { ip: 'dhcp' },
    phone: { ip: 'dhcp' },
  };
}

function core(net: string): Specs {
  const ospf = (id: string) => `router ospf 1\n router-id ${id}\n network ${net}.0.0 0.0.255.255 area 0\n exit`;
  const loop = (n: number) => `interface Loopback0\n ip address ${net}.255.${n} 255.255.255.255\n exit`;
  const coreSwitch = (n: 1 | 2) => {
    const svi = (vlan: number, name: string) =>
      `interface vlan ${vlan}\n description ${name}\n ip address ${net}.${vlan}.${n + 1} ${MASK}\n standby ${vlan} ip ${net}.${vlan}.1\n standby ${vlan} priority ${n === 1 ? 120 : 100}\n standby ${vlan} preempt\n no shutdown\n exit`;
    return cfg(
      [
        vlans([40, 'SERVERS'], [99, 'MGMT']),
        `ip routing\nspanning-tree vlan 40,99 priority ${n === 1 ? 4096 : 8192}`,
        routed('Gi0/1', `${net}.0.${n === 1 ? 2 : 6}`, P2P, `ROUTER-${n}`, true),
        access('Gi0/5', 40, 'SERVER'),
        trunk('Gi0/23', '40,99', 'DISTRIBUTION-1'),
        trunk('Gi0/24', '40,99', 'DISTRIBUTION-2'),
        trunk('Gi0/25', '40,99', `CORE-${3 - n}`),
        svi(40, 'SERVERS'),
        svi(99, 'MGMT'),
        ospf(`${net}.0.${n === 1 ? 2 : 6}`),
      ].join('\n'),
    );
  };
  const router = (n: 1 | 2) =>
    cfg([routed('Gi0/0', `${net}.0.${n === 1 ? 1 : 5}`, P2P, `CORE-${n}`), routed('Gi0/1', `${net}.0.${n === 1 ? 9 : 10}`, P2P, `ROUTER-${3 - n}`), loop(n), ospf(`${net}.255.${n}`)].join('\n'));
  const dist = (n: 1 | 2) => cfg([vlans([40, 'SERVERS'], [99, 'MGMT']), trunk('Gi0/23', '40,99', 'CORE-1'), trunk('Gi0/24', '40,99', 'CORE-2'), mgmt(`${net}.99.1${n}`, `${net}.99.1`)].join('\n'));
  const server = (n: 1 | 2) => ({ ip: `${net}.40.1${n}/24`, gateway: `${net}.40.1` });
  return {
    r1: { config: router(1) },
    r2: { config: router(2) },
    core1: { config: coreSwitch(1) },
    core2: { config: coreSwitch(2) },
    dist1: { config: dist(1) },
    dist2: { config: dist(2) },
    srv1: server(1),
    srv2: server(2),
  };
}

function security(net: string, site: number): Specs {
  const out = `203.0.${site}`;
  const zone = (port: string, name: string, level: number, subnet: string) =>
    `interface ${port}\n nameif ${name}\n security-level ${level}\n ip address ${subnet}.${name === 'outside' ? 2 : 1} ${MASK} standby ${subnet}.${name === 'outside' ? 3 : 2}\n no shutdown\n exit`;
  const pair = (unit: string) =>
    `failover lan unit ${unit}\nfailover lan interface FO Gi0/7\nfailover interface ip FO 169.254.${site}.1 ${P2P} standby 169.254.${site}.2\ninterface Gi0/7\n description FAILOVER\n no shutdown\n exit\nfailover`;
  return {
    edge: {
      // Loopback0 stands for a host on the Internet, to have something to reach out there.
      config: cfg([routed('Gi0/0', `${out}.1`, MASK, 'FIREWALLS'), `interface Loopback0\n description INTERNET\n ip address 198.51.${site}.1 255.255.255.255\n exit`].join('\n')),
    },
    osw: { config: cfg([vlans([200, 'OUTSIDE']), access('Gi0/1', 200, 'EDGE'), access('Gi0/2', 200, 'FIREWALL-1'), access('Gi0/3', 200, 'FIREWALL-2')].join('\n')) },
    dsw: { config: cfg([vlans([210, 'DMZ']), access('Gi0/1', 210, 'FIREWALL-1'), access('Gi0/2', 210, 'FIREWALL-2'), access('Gi0/3', 210, 'WEB-SERVER')].join('\n')) },
    core: {
      config: cfg(
        [
          vlans([10, 'STAFF'], [100, 'FIREWALL']),
          'ip routing',
          access('Gi0/1', 100, 'FIREWALL-1'),
          access('Gi0/2', 100, 'FIREWALL-2'),
          access('Gi0/5', 10, 'PC'),
          `interface vlan 10\n description STAFF\n ip address ${net}.10.1 ${MASK}\n no shutdown\n exit`,
          `interface vlan 100\n description FIREWALL\n ip address ${net}.100.3 ${MASK}\n no shutdown\n exit`,
          pool(`${net}.10`, 'STAFF'),
          `ip route 0.0.0.0 0.0.0.0 ${net}.100.1`,
        ].join('\n'),
      ),
    },
    fw1: {
      config: cfg(
        [
          zone('Gi0/0', 'outside', 0, out),
          zone('Gi0/1', 'inside', 100, `${net}.100`),
          zone('Gi0/2', 'dmz', 50, `${net}.200`),
          `route outside 0 0 ${out}.1`,
          `route inside ${net}.10.0 ${MASK} ${net}.100.3`,
          `object network STAFF\n subnet ${net}.10.0 ${MASK}\n nat (inside,outside) dynamic interface\n exit`,
          `object network WEB\n host ${net}.200.10\n nat (dmz,outside) static ${out}.10\n exit`,
          'object-group service WEB-PORTS tcp\n port-object eq 80\n port-object eq 443\n exit',
          'access-list OUTSIDE-IN extended permit tcp any object WEB object-group WEB-PORTS\naccess-list OUTSIDE-IN extended deny ip any any log\naccess-group OUTSIDE-IN in interface outside',
          'policy-map global_policy\n class inspection_default\n  inspect icmp\n  exit\n exit',
          'icmp deny any outside',
          pair('primary'),
        ].join('\n'),
      ),
    },
    fw2: { config: cfg(pair('secondary')) },
    web: { ip: `${net}.200.10/24`, gateway: `${net}.200.1` },
    pc: { ip: 'dhcp' },
  };
}

/** Site numbers go up to this, to stay inside one byte everywhere. */
export const MAX_KIT_SITE = 150;

export function kitConfigs(kit: RackKit, site: number): Specs {
  if (!Number.isInteger(site) || site < 1 || site > MAX_KIT_SITE) throw new Error(`Site number ${site} is outside 1-${MAX_KIT_SITE}`);
  const net = `10.${100 + site}`;
  return { 'small-office': smallOffice, floor, core, security }[kit](net, site);
}
