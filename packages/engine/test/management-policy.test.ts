import { describe, expect, it } from 'vitest';
import { CliSession, Router, Server, Topology } from '../src/index';
import { roundTrip, settle, show, type } from './kit';

/** Two routers on one link, with a server behind the second. */
function net() {
  const t = new Topology();
  const r1 = t.add(new Router('R1', 4));
  const r2 = t.add(new Router('R2', 4));
  const srv = t.add(new Server('SRV'));
  t.connect(r1.iface('g0/0'), r2.iface('g0/0'));
  t.connect(r2.iface('g0/1'), srv.nic);
  expect(type(r1, ['interface g0/0', 'ip address 10.0.0.1 255.255.255.252', 'no shutdown', 'exit', 'ip route 0.0.0.0 0.0.0.0 10.0.0.2'])).toEqual([]);
  expect(type(r2, ['interface g0/0', 'ip address 10.0.0.2 255.255.255.252', 'no shutdown', 'interface g0/1', 'ip address 10.0.1.1 255.255.255.0', 'no shutdown'])).toEqual([]);
  srv.configure('10.0.1.10', 24, '10.0.1.1');
  settle(t, 3, 1000);
  return { t, r1, r2, srv };
}

/** A session opened over telnet; answers are typed in order. */
function telnet(from: Router, to: string, answers: string[]): CliSession {
  const s = new CliSession(from, { loggedIn: true, privilege: 15 });
  s.execute(`telnet ${to}`);
  for (const a of answers) s.execute(a);
  return s;
}

describe('IP SLA and track objects', () => {
  it('measures jitter to a responder and stops when it is gone', () => {
    const { t, r1, r2 } = net();
    type(r2, ['ip sla responder']);
    expect(type(r1, ['ip sla 5', 'udp-jitter 10.0.0.2 16384 codec g711ulaw', 'frequency 10', 'exit', 'ip sla schedule 5 life forever start-time now'])).toEqual([]);
    settle(t, 6, 10_000);
    expect(show(r1, 'show ip sla statistics 5')).toMatch(/Number Of RTT: 10/);
    expect(show(r1, 'show ip sla summary')).toMatch(/\*5\s+udp-jitter\s+10\.0\.0\.2\s+RTT=\d+\s+OK/);
    type(r2, ['no ip sla responder']);
    settle(t, 4, 10_000);
    expect(show(r1, 'show ip sla summary')).toMatch(/Timeout/);
  });

  it('opens a TCP connection, and reports a reaction', () => {
    const { t, r1, r2 } = net();
    type(r1, ['ip sla 6', 'tcp-connect 10.0.0.2 23', 'frequency 10', 'exit', 'ip sla reaction-configuration 6 react timeout action-type trapOnly', 'ip sla schedule 6 life forever start-time now']);
    settle(t, 4, 10_000);
    expect(show(r1, 'show ip sla summary')).toMatch(/OK/);
    type(r2, ['line vty 0 4', 'transport input none']);
    settle(t, 4, 10_000);
    expect(r1.log.join('\n')).toMatch(/IPSLATHRESHOLD.*Occurred for timeout/);
  });

  it('combines objects in lists and waits for the delay', () => {
    const { t, r1, r2 } = net();
    expect(type(r1, ['track 1 interface g0/0 ip routing', 'track 2 ip route 10.0.0.0 255.255.255.252 reachability', 'track 3 list boolean and', 'object 1', 'object 2', 'exit', 'track 4 list boolean or', 'object 1 not', 'track 5 interface g0/0 line-protocol', 'delay down 30'])).toEqual([]);
    settle(t, 3, 1000);
    expect(show(r1, 'show track brief')).toMatch(/3\s+list\s+boolean\s+Up/);
    expect(show(r1, 'show track brief')).toMatch(/4\s+list\s+boolean\s+Down/);
    type(r2, ['interface g0/0', 'shutdown']);
    settle(t, 2, 1000);
    expect(r1.tracking.tracks.get(3)!.up).toBe(false);
    expect(r1.tracking.tracks.get(4)!.up).toBe(true);
    expect(r1.tracking.tracks.get(5)!.up).toBe(true);
    settle(t, 5, 10_000);
    expect(r1.tracking.tracks.get(5)!.up).toBe(false);
    roundTrip(r1, new Router('R1', 4));
  });
});

describe('who may type what', () => {
  it('lends commands to a privilege level', () => {
    const { r1, r2 } = net();
    expect(type(r2, ['enable secret Boss99', 'username noc privilege 5 secret Noc123', 'privilege exec level 5 show running-config', 'line vty 0 4', 'login local'])).toEqual([]);
    const s = telnet(r1, '10.0.0.2', ['noc', 'Noc123']);
    expect(s.prompt).toBe('R2#');
    expect(s.execute('show privilege')).toMatch(/level is 5/);
    expect(s.execute('show running-config')).toMatch(/hostname R2/);
    expect(s.execute('configure terminal')).toMatch(/Invalid input/);
    s.execute('enable');
    s.execute('Boss99');
    expect(s.execute('show privilege')).toMatch(/level is 15/);
    expect(s.execute('configure terminal')).toMatch(/Enter configuration/);
  });

  it('shows a view only what it includes', () => {
    const { r1 } = net();
    expect(type(r1, ['enable secret Root1', 'aaa new-model', 'parser view HELPDESK', 'secret Help1', 'commands exec include show ip interface', 'commands exec include ping'])).toEqual([]);
    const s = new CliSession(r1, { loggedIn: true });
    s.execute('enable view HELPDESK');
    s.execute('Help1');
    expect(s.execute('show ip interface brief')).toMatch(/GigabitEthernet0\/0/);
    expect(s.execute('show running-config')).toMatch(/Invalid input/);
    expect(s.execute('show parser view')).toMatch(/HELPDESK/);
    roundTrip(r1, new Router('R1', 4));
  });

  it('expands aliases', () => {
    const { r1 } = net();
    type(r1, ['alias exec sib show ip interface brief', 'alias configure ho hostname']);
    expect(show(r1, 'sib')).toMatch(/10\.0\.0\.1/);
    type(r1, ['ho EDGE']);
    expect(r1.hostname).toBe('EDGE');
    expect(show(r1, 'show aliases')).toMatch(/sib\s+show ip interface brief/);
  });

  it('asks a TACACS+ server about each command and tells it what was typed', () => {
    const { t, r1, r2, srv } = net();
    srv.aaa.clients.set('10.0.1.1', { address: '10.0.1.1', key: 'k1' });
    srv.aaa.users.set('an', { name: 'an', password: 'An123', privilege: 15, denied: ['reload', 'write erase'] });
    expect(type(r2, ['aaa new-model', 'tacacs server T1', 'address ipv4 10.0.1.10', 'key k1', 'exit', 'aaa authentication login default group tacacs+ local', 'aaa authorization exec default group tacacs+', 'aaa authorization commands 15 default group tacacs+ if-authenticated', 'aaa accounting commands 15 default start-stop group tacacs+'])).toEqual([]);
    settle(t, 2, 1000);
    const s = telnet(r1, '10.0.0.2', ['an', 'An123']);
    expect(s.execute('configure terminal')).toMatch(/Enter configuration/);
    s.execute('end');
    expect(s.execute('write erase')).toMatch(/authorization failed/);
    settle(t, 1, 1000);
    expect(srv.aaa.log.join('\n')).toMatch(/an ran "configure terminal"/);
  });
});

describe('login protection', () => {
  it('blocks logins after too many wrong passwords, except from the quiet-mode ACL', () => {
    const { t, r1, r2 } = net();
    type(r2, ['username an secret An123', 'line vty 0 4', 'login local', 'exit', 'login block-for 60 attempts 3 within 60']);
    for (let k = 0; k < 3; k++) telnet(r1, '10.0.0.2', ['an', 'wrong']);
    expect(r2.log.join('\n')).toMatch(/QUIET_MODE_ON/);
    const s = new CliSession(r1, { loggedIn: true, privilege: 15 });
    expect(s.execute('telnet 10.0.0.2')).toMatch(/refused by remote host/);
    expect(show(r2, 'show login failures')).toMatch(/an\s+10\.0\.0\.1\s+23\s+3/);
    type(r2, ['access-list 5 permit 10.0.0.1', 'login quiet-mode access-class 5']);
    expect(s.execute('telnet 10.0.0.2')).toMatch(/Username|User Access/);
    type(r2, ['no login quiet-mode access-class']);
    settle(t, 8, 10_000);
    const late = new CliSession(r1, { loggedIn: true, privilege: 15 });
    expect(late.execute('telnet 10.0.0.2')).toMatch(/User Access/);
  });

  it('locks a local user', () => {
    const { r1, r2 } = net();
    type(r2, ['username an secret An123', 'aaa new-model', 'aaa local authentication attempts max-fail 2']);
    for (let k = 0; k < 2; k++) telnet(r1, '10.0.0.2', ['an', 'wrong']);
    expect(show(r2, 'show aaa local user lockout')).toMatch(/an/);
    expect(telnet(r1, '10.0.0.2', ['an', 'An123']).prompt).toBe('R1#');
    const s = new CliSession(r2, { loggedIn: true, privilege: 15 });
    s.execute('clear aaa local user lockout username an');
    expect(telnet(r1, '10.0.0.2', ['an', 'An123']).prompt).toBe('R2>');
  });
});

describe('NTP and syslog', () => {
  it('believes only a server that knows the trusted key', () => {
    const { t, r1, r2 } = net();
    type(r2, ['ntp master 3', 'ntp authentication-key 7 md5 Tick']);
    expect(type(r1, ['ntp authenticate', 'ntp authentication-key 7 md5 Wrong', 'ntp trusted-key 7', 'ntp server 10.0.0.2 key 7 prefer'])).toEqual([]);
    settle(t, 3, 1000);
    expect(show(r1, 'show ntp status')).toMatch(/unsynchronized/);
    type(r1, ['ntp authentication-key 7 md5 Tick']);
    settle(t, 3, 1000);
    expect(show(r1, 'show ntp status')).toMatch(/is synchronized, stratum 4/);
    roundTrip(r1, new Router('R1', 4));
  });

  it('sends syslog with another facility and the origin', () => {
    const { t, r1, srv } = net();
    type(r1, ['logging facility local3', 'logging origin-id string HN-EDGE', 'logging host 10.0.1.10']);
    type(r1, ['interface loopback 0']);
    settle(t, 3, 1000);
    // The first one is lost while the path asks for MAC addresses.
    show(r1, 'send log 4 second message');
    settle(t, 3, 1000);
    expect(srv.syslogLog.join('\n')).toMatch(/<15[0-9]>.*HN-EDGE: .*second message/);
    roundTrip(r1, new Router('R1', 4));
  });
});
