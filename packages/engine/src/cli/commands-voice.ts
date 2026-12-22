import { EXEC, int, ip, INVALID, requireRouter, type Command, type Session } from './common';
import { phoneMac } from '../services/cme';

const cme = (s: Session) => requireRouter(s).cme;
const dn = (s: Session) => cme(s).dns.get(s.voiceId!)!;
const phone = (s: Session) => cme(s).phones.get(s.voiceId!)!;

export const VOICE_COMMANDS: Command[] = [
  { syntax: 'option 150 ip <address>', modes: ['dhcp-config'], help: 'Phone TFTP server', run: (s, [v]) => void (s.currentPool!.option150 = ip(v)) },
  { syntax: 'no option 150', modes: ['dhcp-config'], help: 'Remove phone TFTP server', run: (s) => void (s.currentPool!.option150 = undefined) },
  {
    syntax: 'telephony-service',
    modes: ['config'],
    help: 'Configure CME',
    run: (s) => {
      cme(s).enabled = true;
      s.mode = 'config-telephony';
    },
  },
  { syntax: 'max-ephones <count>', modes: ['config-telephony'], help: 'Phone capacity', run: (s, [v]) => void (cme(s).maxPhones = int(v, 1, 256)) },
  { syntax: 'max-dn <count>', modes: ['config-telephony'], help: 'Directory capacity', run: (s, [v]) => void (cme(s).maxDn = int(v, 1, 256)) },
  {
    syntax: 'ip source-address <address> port 2000',
    modes: ['config-telephony'],
    help: 'SCCP source address',
    run: (s, [v]) => void (cme(s).source = ip(v)),
  },
  {
    syntax: 'auto assign <first> to <last>',
    modes: ['config-telephony'],
    help: 'Assign free DNs',
    run: (s, [a, b]) => {
      const first = int(a, 1, cme(s).maxDn);
      cme(s).auto = [first, int(b, first, cme(s).maxDn)];
    },
  },
  { syntax: 'create cnf-files', modes: ['config-telephony'], help: 'Serve SEP device profiles', run: (s) => void (cme(s).ready = true) },
  {
    syntax: 'ephone-dn <tag>',
    modes: ['config'],
    help: 'Directory number',
    run: (s, [v]) => {
      const d = cme(s);
      const id = int(v, 1, d.maxDn);
      if (!d.dns.has(id)) d.dns.set(id, {});
      s.voiceId = id;
      s.mode = 'config-ephone-dn';
    },
  },
  {
    syntax: 'number <digits>',
    modes: ['config-ephone-dn'],
    help: 'Extension',
    run: (s, [v]) => {
      if (!/^\d{1,16}$/.test(v!) || [...cme(s).dns.values()].some((d) => d !== dn(s) && d.number === v)) throw new Error(INVALID);
      dn(s).number = v;
    },
  },
  { syntax: 'name <text...>', modes: ['config-ephone-dn'], help: 'Display name', run: (s, [v]) => void (dn(s).name = v) },
  {
    syntax: 'ephone <tag>',
    modes: ['config'],
    help: 'Phone definition',
    run: (s, [v]) => {
      const d = cme(s);
      const id = int(v, 1, d.maxPhones);
      if (!d.phones.has(id)) d.phones.set(id, {});
      s.voiceId = id;
      s.mode = 'config-ephone';
    },
  },
  {
    syntax: 'mac-address <mac>',
    modes: ['config-ephone'],
    help: 'Phone MAC',
    run: (s, [v]) => {
      const mac = phoneMac(v!);
      if (!/^[A-F0-9]{12}$/.test(mac)) throw new Error(INVALID);
      phone(s).mac = mac;
    },
  },
  { syntax: 'type <model>', modes: ['config-ephone'], help: 'Handset model', run: (s, [v]) => void (phone(s).type = v) },
  {
    syntax: 'button <mapping>',
    modes: ['config-ephone'],
    help: 'Line 1:DN',
    run: (s, [v]) => {
      if (!/^1:\d+$/.test(v!)) throw new Error(INVALID);
      phone(s).dn = int(v!.slice(2), 1, cme(s).maxDn);
    },
  },
  { syntax: 'show ephone', modes: EXEC, help: 'Handsets', run: (s) => cme(s).show() },
  { syntax: 'show ephone registered', modes: EXEC, help: 'Registered handsets', run: (s) => cme(s).show(true) },
  { syntax: 'show telephony-service', modes: EXEC, help: 'CME configuration', run: (s) => cme(s).config().join('\n') },
];
