import { describe, expect, it } from 'vitest';
import { CliSession, Router, Switch, Topology } from '../src';

/**
 * What IOS says to a wrong line. `~` stands just before the word the ^ marker must sit under;
 * a line that ends in … is cut short and must be answered as incomplete.
 */
const CASES: Record<string, { device: 'router' | 'switch'; enter: string[]; lines: string }> = {
  'router, user mode': {
    device: 'router',
    enter: ['disable'],
    lines: `
~configure terminal
~copy running-config startup-config
~debug ip icmp
~write memory
show ~bogus
show ~runing-config
show ip ~bogus
show ip interface ~breif
show version ~extra
ping 10.0.0.1 ~bogus
terminal ~lenght 0`,
  },
  'router, privileged': {
    device: 'router',
    enter: [],
    lines: `
~interface g0/0
~hostname R9
~router ospf 1
~ip route 0.0.0.0 0.0.0.0 10.0.0.1
~vlan 10
show ~interfcaes
show ~runn1ng
show ~startup-confg
show ip ~rout3
show ip route ~osfp
show ip route ~bogus
show ip route ~10.0.0.300 x
show ip route 10.0.0.0 ~x
show ip ospf ~nieghbor
show ip ospf neighbor ~deetail
show ip ospf interface ~brif
show ip eigrp ~neighbours1
show ip bgp ~sumary
show ip rip ~databse
show ip nat ~translation1
show ip nat ~statistic5
show ip dhcp ~bindings
show ip dhcp ~poool
show ip interface ~briefly
show ip protocols ~all
show ip ~access-list5
show ~acess-lists
show cdp ~neighbor5
show cdp neighbors ~detial
show lldp ~neighbros
show interfaces ~g9/9
show interfaces g0/0 ~bogus
show interfaces ~descripton
show arp ~bogus
show clock ~now
show logging ~bogus
show ntp ~stats
show ntp associations ~more
show standby ~breif
show users ~x
show processes ~cpuu
show memory ~statistic5
show flash: ~bogus
show ipv6 ~rout3
show ipv6 interface ~breif
show ipv6 ~neighbor5
show snmp ~comunity
show privilege ~x
clear ~countres
clear ip ~natt translation *
clear ip nat ~translations5 *
clear ip ~rout3 *
clear ~arpx
clear ~loging
debug ip ~icpm
debug ~bogus
debug ip ~osfp events
copy ~runing-config startup-config
copy running-config ~startup-confg
configure ~termnal
erase ~startup-confg
terminal ~lenght 0
terminal length ~abc
terminal ~moniter
undebug ~al1
clock ~sett 10:00:00 1 Jan 2026
show ip…
show interfaces g0/0 | include…`,
  },
  'router, global': {
    device: 'router',
    enter: ['configure terminal'],
    lines: `
~show ip route
~ping 10.0.0.1
~hostnme R1
~interfcae g0/0
interface ~g9/9
interface ~gigabit0/99
interface ~bogus0/0
interface loopback ~abc
~rotuer ospf 1
router ~osfp 1
router ~bogus
router ospf ~abc
router ospf ~0
router ospf ~99999
router eigrp ~1abc
router bgp ~abc
router rip ~5
ip ~rute 10.0.0.0 255.0.0.0 10.1.1.1
ip route ~10.0.0.300 255.0.0.0 10.1.1.1
ip route 10.0.0.0 ~255.0.0 10.1.1.1
ip route 10.0.0.0 255.0.0.0 10.1.1.1 ~999
ip ~domain-namx lab.local
ip ~name-servr 8.8.8.8
ip dhcp ~pooll LAN
ip dhcp ~exclude-address 10.0.0.1
ip dhcp excluded-address ~10.0.0.999
ip ~acces-list standard X
ip access-list ~standerd X
ip access-list ~bogus X
ip nat ~insde source list 1 interface g0/0 overload
ip nat inside ~sorce list 1 interface g0/0 overload
ip nat inside source ~lst 1 interface g0/0 overload
access-list ~abc permit any
access-list 1 ~premit any
access-list 1 permit ~10.0.0.999
access-list 100 permit ~tpc any any
access-list 100 permit tcp any any ~equal 80
access-list 100 permit tcp any any eq ~htttp
~enabel secret x
enable ~secrt x
~usrname admin secret x
username admin ~secrt x
username admin privilege ~99 secret x
~linne console 0
line ~consle 0
line vty ~abc
line vty 0 ~99999
~banenr motd #x#
banner ~mottd #x#
~servce password-encryption
service ~pasword-encryption
~loging host 10.0.0.1
logging ~hots 10.0.0.1
logging trap ~bogus
~ntpp server 10.0.0.1
ntp ~sever 10.0.0.1
~snmp-servr community x ro
crypto key ~genrate rsa
crypto key generate ~rsaa
~cdpp run
cdp ~rnu
lldp ~rnu
no ~hostnme R1
no ip ~rute 10.0.0.0 255.0.0.0 10.1.1.1
no router ~osfp 1
do show ip ~bogus
do show ~bogus
hostname…
router ospf…
router…
ip route…
ip route 10.0.0.0 255.0.0.0…
username…
access-list…
access-list 100 permit tcp any…
banner motd…
ip dhcp pool…
ip access-list…
ntp server…`,
  },
  'router, interface': {
    device: 'router',
    enter: ['configure terminal', 'interface g0/0'],
    lines: `
ip ~adress 10.0.0.1 255.255.255.0
ip address ~10.0.0.999 255.255.255.0
ip address 10.0.0.1 ~255.255.255
ip address 10.0.0.1 255.255.255.0 ~secondry
ip ~natt inside
ip nat ~insidde
ip ospf ~cots 10
ip ospf cost ~abc
ip ospf cost ~0
ip ospf ~prioriy 1
ip ospf priority ~256
ip ospf network ~point2point
ip ~acess-group 1 in
ip access-group 1 ~inn
ip ~helper-adress 10.0.0.1
ip helper-address ~10.0.0.999
~shutdwn
no ~shutdwn
~descripton x
~sped 100
speed ~abc
duplex ~ful1
~bandwith 100
bandwidth ~abc
~standbye 1 ip 10.0.0.254
standby 1 ~pri0rity 110
standby 1 priority ~abc
standby 1 ip ~10.0.0.999
~encapsulatin dot1q 10
~mttu 1500
ip address…
ip address 10.0.0.1…
ip ospf cost…
ip helper-address…
standby 1…
bandwidth…
description…`,
  },
  'router, routing process': {
    device: 'router',
    enter: ['configure terminal', 'router ospf 1'],
    lines: `
~netwrk 10.0.0.0 0.0.0.255 area 0
network ~10.0.0.999 0.0.0.255 area 0
network 10.0.0.0 0.0.0.255 ~aera 0
~router-idd 1.1.1.1
router-id ~1.1.1
~pasive-interface g0/0
passive-interface ~g9/9
~default-infomation originate
default-information ~orignate
~redistribbute static
redistribute ~statc
~auto-cots reference-bandwidth 1000
network…
network 10.0.0.0 0.0.0.255…
router-id…
passive-interface…
redistribute…`,
  },
  'switch, global and ports': {
    device: 'switch',
    enter: ['configure terminal', 'interface g0/1'],
    lines: `
~swichport mode access
switchport ~moode access
switchport mode ~acess
switchport access ~vln 10
switchport access vlan ~abc
switchport access vlan ~5000
switchport trunk ~alowed vlan 10
switchport trunk ~natve vlan 99
switchport trunk native vlan ~abc
switchport port-security ~maximun 2
switchport port-security maximum ~abc
switchport port-security violation ~shutt
switchport port-security ~mac-adress sticky
spanning-tree ~portfst
spanning-tree ~bpdugaurd enable
spanning-tree cost ~abc
channel-group ~abc mode active
channel-group 1 ~moode active
channel-group 1 mode ~activ3
~chanel-group 1 mode active
~vlna 10
interface range ~g0/1-99
spanning-tree mode ~rappid
spanning-tree vlan 10 ~prioriti 4096
~vtpp mode client
vtp mode ~clientt
switchport access vlan…
switchport trunk native vlan…
channel-group 1 mode…
channel-group 1…`,
  },
};

describe('IOS error messages, case by case', () => {
  let total = 0;
  for (const [where, { device, enter, lines }] of Object.entries(CASES)) {
    const cases = lines.trim().split('\n');
    total += cases.length;
    it(`${where}: ${cases.length} lines`, () => {
      const wrong: string[] = [];
      for (const c of cases) {
        const cli = new CliSession(new Topology().add(device === 'router' ? new Router('R1') : new Switch('SW1')), { loggedIn: true, privilege: 15 });
        for (const l of enter) cli.execute(l);
        const prompt = cli.prompt;
        const mark = c.indexOf('~');
        const line = c.replace(/[~…]/g, '');
        const out = cli.execute(line);
        if (mark < 0) {
          if (!/^% Incomplete command\.|^% Type "/.test(out)) wrong.push(`${line} → ${JSON.stringify(out.slice(0, 90))}, not incomplete`);
          continue;
        }
        const caret = out.split('\n')[0]!.indexOf('^');
        if (!out.includes("% Invalid input detected at '^' marker.")) wrong.push(`${line} → ${JSON.stringify(out.slice(0, 90))}`);
        else if (caret !== prompt.length + mark) wrong.push(`${line} → ^ under "${`${prompt}${line}`.slice(caret).split(' ')[0]}", not "${line.slice(mark).split(' ')[0]}"`);
      }
      expect(wrong.join("\n")).toBe("");
    });
  }
  it('covers at least 150 lines', () => expect(total).toBeGreaterThanOrEqual(150));
});
