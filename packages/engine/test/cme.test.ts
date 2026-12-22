import { expect, it } from 'vitest';
import { Pc, Router, Switch, Topology, dissect, runTraffic, summarize } from '../src';
import { ios } from './helpers';

it('boots phones over tagged CDP voice VLAN, provisions over TFTP and carries SCCP and EF media', () => {
  const net = new Topology();
  const r = net.add(new Router('R1')),
    sw = net.add(new Switch('SW'));
  const a = net.add(new Pc('A', { voip: true })),
    b = net.add(new Pc('B', { voip: true }));
  net.connect(r.iface('g0/0'), sw.iface('g0/1'));
  net.connect(a.nic, sw.iface('g0/2'));
  net.connect(b.nic, sw.iface('g0/3'));
  ios(
    sw,
    `conf t
 vlan 100
 int g0/1
 switchport mode access
 switchport access vlan 100
 int range g0/2 - 3
 switchport mode access
 switchport voice vlan 100
 power inline auto`,
  );
  ios(
    r,
    `conf t
 int g0/0
 ip address 10.0.0.1 255.255.255.0
 no shut
 ip dhcp pool PHONES
 network 10.0.0.0 255.255.255.0
 default-router 10.0.0.1
 option 150 ip 10.0.0.1
 telephony-service
 max-ephones 2
 max-dn 2
 ip source-address 10.0.0.1 port 2000
 auto assign 1 to 2
 ephone-dn 1
 number 1001
 name Alice
 ephone-dn 2
 number 1002
 ephone 1
 mac-address ${a.nic.mac}
 type 7960
 button 1:1
 telephony-service
 create cnf-files`,
  );
  net.converge();
  expect(a.lease?.option150).toBe('10.0.0.1');
  expect(a.voipConfig?.registered).toBe(true);
  expect(b.voipConfig?.registered).toBe(true);
  expect(ios(r, 'show ephone registered')).toContain('1002');
  expect(ios(r, 'show run')).toContain('button 1:1');
  const x = a.phone!,
    y = b.phone!;
  x.dial('9999');
  expect(x.state).toBe('unknown-number');
  x.dial('1001');
  expect(x.state).toBe('busy');
  x.dial('1002');
  expect(y.state).toBe('ringing');
  net.advance(31000);
  net.run();
  expect(x.state).toBe('no-answer');
  x.dial('1002');
  y.signal('Answer');
  expect(x.state).toBe('active');
  expect(runTraffic(net, { seconds: 1 }).flows.filter((f) => f.deliveredBps > 0)).toHaveLength(2);
  expect(net.trace.map((e) => summarize(e.frame).protocol)).toEqual(expect.arrayContaining(['TFTP', 'SCCP', 'RTP']));
  const layers = net.trace.flatMap(({ frame }) => dissect(frame));
  const fields = layers.flatMap((layer) => layer.fields);
  expect(fields).toEqual(expect.arrayContaining([
    ['Voice VLAN', '100'],
    ['TFTP Server Address (150)', '10.0.0.1'],
    ['Message', 'RegisterAck'],
    ['Message', 'Answer'],
    ['DSCP', '46'],
  ]));
  for (const phone of [a, b])
    expect(
      net.trace.some(
        ({ frame: f }) => f.vlan === 100 && f.payload.kind === 'udp' && f.payload.rtp && f.payload.dscp === 46 && f.payload.src === phone.nic.ip?.address,
      ),
    ).toBe(true);
  y.signal('OnHook');
  expect(x.state).toBe('idle');
  ios(sw, 'conf t\nint g0/2\npower inline never');
  expect(a.voipConfig!.registered).toBe(false);
  expect(a.voipConfig!.extension).toBe('');
  for (let i = 0; i < 4; i++) {
    net.advance(30000);
    net.run();
  }
  expect(ios(r, 'show ephone registered')).not.toContain('1001');
  expect(ios(r, 'show ephone registered')).toContain('1002');
});
