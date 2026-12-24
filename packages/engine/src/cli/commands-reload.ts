import { stackVersion } from './commands-stack';
import { IosDevice, portInventory, type ScheduledReload } from '../devices/ios-device';
import { Router } from '../devices/router';
import { Switch } from '../devices/switch';
import { EXEC, INVALID, requireIos, type Command, type Session } from './common';
import { saveConfig } from './commands-files';

export { saveConfig };

/**
 * Reloading: `reload`, `reload in`/`at`/`cancel`, `show reload`, the configuration register and
 * `boot system`. The reload itself happens in `IosDevice.reload`; the session prints the boot.
 */

const MINUTE = 60_000;
/** IOS refuses to schedule a reload more than 24 days out. */
const MAX_DELAY_MS = 24 * 24 * 60 * MINUTE;


/** "5" (minutes) or "1:30" (hours and minutes) after `reload in`. */
function parseDelay(text: string): number {
  const m = /^(?:(\d{1,3}):)?(\d{1,3})$/.exec(text);
  if (!m) throw new Error(INVALID);
  const hours = m[1] ? Number(m[1]) : 0;
  const minutes = Number(m[2]);
  if (m[1] && minutes > 59) throw new Error(INVALID);
  const ms = (hours * 60 + minutes) * MINUTE;
  if (ms <= 0 || ms > MAX_DELAY_MS) throw new Error('Reload must be scheduled no more than 24 days ahead');
  return ms;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** `reload at hh:mm [day month | month day] [reason]`: the delay until then on the device clock (local time). */
function delayUntil(d: IosDevice, hhmm: string, rest: string[]): { ms: number; reason: string[] } {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(INVALID);
  const zone = d.ntp.zoneOffsetMs;
  const nowLocal = new Date(d.ntp.time + zone);
  const target = new Date(nowLocal);
  target.setUTCHours(Number(m[1]), Number(m[2]), 0, 0);
  let reason = rest;
  const [a = '', b = ''] = rest;
  const month = (w: string) => MONTHS.findIndex((x) => w.toLowerCase().startsWith(x));
  const date = /^\d{1,2}$/.test(a) && month(b) >= 0 ? [Number(a), month(b)] : /^\d{1,2}$/.test(b) && month(a) >= 0 ? [Number(b), month(a)] : undefined;
  if (date) {
    target.setUTCMonth(date[1]!, date[0]);
    if (target <= nowLocal) target.setUTCFullYear(target.getUTCFullYear() + 1);
    reason = rest.slice(2);
  } else if (target <= nowLocal) target.setUTCDate(target.getUTCDate() + 1);
  const ms = target.getTime() - nowLocal.getTime();
  if (ms > MAX_DELAY_MS) throw new Error('Reload must be scheduled no more than 24 days ahead');
  return { ms, reason };
}

/** "4 minutes and 59 seconds", "1 hour and 30 minutes". */
function span(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const parts: [number, string][] = [
    [Math.floor(total / 86_400), 'day'],
    [Math.floor(total / 3600) % 24, 'hour'],
    [Math.floor(total / 60) % 60, 'minute'],
    [total % 60, 'second'],
  ];
  const shown = parts.filter(([n]) => n > 0).map(([n, unit]) => `${n} ${unit}${n === 1 ? '' : 's'}`);
  if (!shown.length) return '0 seconds';
  return shown.length === 1 ? shown[0]! : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

function who(s: Session): string {
  return s.remote ? 'vty0' : 'console';
}

/** "Reload scheduled for 10:20:00 UTC Mon Mar 1 1993 (in 5 minutes) by console". */
function describeSchedule(d: IosDevice, r: ScheduledReload): string {
  const now = d.network?.scheduler.now ?? 0;
  const lines = [`Reload scheduled for ${d.ntp.format(d.ntp.time + (r.at - now))} (in ${span(r.at - now)}) by ${r.by}`];
  if (r.reason) lines.push(`Reload reason: ${r.reason}`);
  return lines.join('\n');
}

/**
 * The questions `reload` asks: save a modified configuration, then confirm. `go` runs once the
 * answers allow it and returns what to print.
 */
function confirmReload(s: Session, d: IosDevice, go: () => string, before = ''): string {
  const confirm = (): void =>
    s.io.ask('Proceed with reload? [confirm]', (answer) => {
      const a = answer.toLowerCase();
      return a === '' || a === 'y' || a === 'yes' ? go() : '';
    });
  if (!d.configDirty) {
    confirm();
    return before;
  }
  const save = (answer: string): string => {
    const a = answer.toLowerCase();
    if (a === 'yes' || a === 'y') {
      saveConfig(d);
      confirm();
      return ['Building configuration...\n[OK]', before].filter(Boolean).join('\n');
    }
    if (a === 'no' || a === 'n') {
      confirm();
      return before;
    }
    s.io.ask('System configuration has been modified. Save? [yes/no]: ', save);
    return "% Please answer 'yes' or 'no'.";
  };
  s.io.ask('System configuration has been modified. Save? [yes/no]: ', save);
  return '';
}

function schedule(s: Session, ms: number, reason: string[]): string {
  const d = requireIos(s);
  const now = d.network?.scheduler.now ?? 0;
  const pending: ScheduledReload = { at: now + ms, by: who(s), reason: reason.join(' ') || undefined };
  // IOS prints the schedule after the save question and before asking to proceed.
  return confirmReload(
    s,
    d,
    () => {
      d.scheduledReload = pending;
      return '';
    },
    describeSchedule(d, pending),
  );
}

function configRegister(text: string): number {
  if (!/^0x[0-9a-f]{1,4}$/i.test(text)) throw new Error(INVALID);
  return parseInt(text, 16);
}

function routerHardware(d: IosDevice): string[] {
  return [
    `${d.platform} (revision 1.0) with 491520K/32768K bytes of memory.`,
    `Processor board ID ${d.serialNumber}`,
    ...portInventory(d),
    '1 terminal line',
    'DRAM configuration is 64 bits wide with parity disabled.',
    '255K bytes of non-volatile configuration memory.',
    '250880K bytes of ATA System CompactFlash 0 (Read/Write)',
    ...(d.kind === 'router'
      ? [
          '',
          'License UDI:',
          '',
          '-------------------------------------------------',
          'Device#   PID                   SN',
          '-------------------------------------------------',
          `*0        ${d.partNumber.padEnd(22)}${d.serialNumber}`,
          '',
          "Technology Package License Information for Module:'c2900'",
          '',
          '-----------------------------------------------------------------',
          'Technology    Technology-package           Technology-package',
          '              Current       Type           Next reboot',
          '------------------------------------------------------------------',
          ...LICENSES.map(([tech, pkg]) => `${tech.padEnd(14)}${pkg.padEnd(14)}${'Permanent'.padEnd(15)}${pkg}`),
        ]
      : []),
  ];
}

/** The technology packages of a router: this one has them all. */
export const LICENSES: readonly [technology: string, pkg: string][] = [['ipbase', 'ipbasek9'], ['security', 'securityk9'], ['uc', 'uck9'], ['data', 'datak9']];

function switchHardware(d: Switch): string[] {
  const ports = d.interfaces.filter((i) => i.kind === 'physical').length;
  const [processor, memory] = d.stack ? ['MIPS', '4194304K'] : ['PowerPC405', '65536K'];
  return [
    `${d.platform} (${processor}) processor with ${memory} bytes of memory.`,
    `Processor board ID ${d.serialNumber}`,
    `Last reset from ${d.lastReloadReason === 'power-on' ? 'power-on' : 'reload'}`,
    `${d.interfaces.filter((i) => i.kind === 'svi').length} Virtual Ethernet interface`,
    ...portInventory(d),
    'The password-recovery mechanism is enabled.',
    '',
    `${d.stack ? '2048K' : '64K'} bytes of flash-simulated non-volatile configuration memory.`,
    `Base ethernet MAC Address       : ${d.bridgeMac}`,
    `Model number                    : ${d.partNumber}`,
    `System serial number            : ${d.serialNumber}`,
    ...(d.stack
      ? stackVersion(d)
      : ['', 'Switch Ports Model              SW Version            SW Image', '------ ----- -----              ----------            ----------', `*${'1'.padStart(5)} ${String(ports).padEnd(5)} ${d.partNumber.padEnd(18)} ${d.softwareVersion.padEnd(21)} C2960-LANBASEK9-M`]),
  ];
}

/** `show version`: software, uptime, why it last reloaded, the image and the configuration register. */
function showVersion(d: IosDevice): string {
  const now = d.network?.scheduler.now ?? 0;
  const uptime = Math.max(60_000, now - d.bootedAt);
  const register = IosDevice.register(d.configRegister);
  const next = d.nextConfigRegister !== d.configRegister ? ` (will be ${IosDevice.register(d.nextConfigRegister)} at next reload)` : '';
  const stack = d instanceof Switch && d.stack !== undefined;
  return [
    d.software,
    'Technical Support: http://www.cisco.com/techsupport',
    'Copyright (c) 1986-2018 by Cisco Systems, Inc.',
    '',
    ...(d instanceof Switch
      ? [`ROM: ${stack ? 'IOS-XE ROMMON' : 'Bootstrap program is C2960 boot loader'}`, `BOOTLDR: ${stack ? 'CAT3K_CAA Boot Loader (CAT3K_CAA-HBOOT-M) Version 1.2, RELEASE SOFTWARE (P)' : 'C2960 Boot Loader (C2960-HBOOT-M) Version 12.2(53r)SEY3, RELEASE SOFTWARE (fc1)'}`]
      : ['ROM: System Bootstrap, Version 15.0(1r)M15, RELEASE SOFTWARE (fc1)']),
    '',
    `${d.hostname} uptime is ${span(uptime).replace(/,? and \d+ seconds?$/, '').replace(/^\d+ seconds?$/, '1 minute')}`,
    `System returned to ROM by ${d.lastReloadReason === 'power-on' ? 'power-on' : 'reload'}`,
    `System image file is "flash:${d.bootImage ?? d.imageName}"`,
    ...(d instanceof Router ? ['Last reload type: Normal Reload'] : []),
    `Last reload reason: ${d.lastReloadReason === 'power-on' ? 'PowerOn' : d.lastReloadReason}`,
    '',
    ...(d instanceof Switch ? switchHardware(d) : routerHardware(d)),
    '',
    `Configuration register is ${register}${next}`,
  ].join('\n');
}

export const RELOAD_COMMANDS: Command[] = [
  { syntax: 'reload', modes: ['privileged'], help: 'Halt and perform a cold restart', run: (s) => {
    const d = requireIos(s);
    return confirmReload(s, d, () => {
      s.reloadRequested = 'Reload Command';
      return '';
    });
  } },
  { syntax: 'reload in <mmm|hhh:mm>', modes: ['privileged'], help: 'Reload after a time interval', run: (s, [t]) => schedule(s, parseDelay(t!), []) },
  { syntax: 'reload in <mmm|hhh:mm> <reason...>', modes: ['privileged'], help: 'Reload after a time interval, with a reason', run: (s, [t, reason]) => schedule(s, parseDelay(t!), reason!.split(/\s+/)) },
  { syntax: 'reload at <hh:mm>', modes: ['privileged'], help: 'Reload at a specific time', run: (s, [t]) => schedule(s, delayUntil(requireIos(s), t!, []).ms, []) },
  { syntax: 'reload at <hh:mm> <day-month-reason...>', modes: ['privileged'], help: 'Reload at a time and date, with a reason', run: (s, [t, rest]) => {
    const { ms, reason } = delayUntil(requireIos(s), t!, rest!.split(/\s+/));
    return schedule(s, ms, reason);
  } },
  { syntax: 'reload cancel', modes: ['privileged'], help: 'Cancel a scheduled reload', run: (s) => {
    const d = requireIos(s);
    if (!d.scheduledReload) return '%No reload is scheduled.';
    d.scheduledReload = undefined;
    return '\n\n***\n*** --- SHUTDOWN ABORTED ---\n***';
  } },
  { syntax: 'show reload', modes: EXEC, help: 'Scheduled reload information', run: (s) => {
    const d = requireIos(s);
    return d.scheduledReload ? describeSchedule(d, d.scheduledReload) : 'No reload is scheduled.';
  } },
  { syntax: 'show version', modes: EXEC, help: 'System hardware and software status', run: (s) => showVersion(requireIos(s)) },
  { syntax: 'config-register <value>', modes: ['config'], help: '0x2102 loads the startup-config, 0x2142 ignores it (password recovery)', run: (s, [v]) => {
    requireIos(s).nextConfigRegister = configRegister(v!);
  } },
  { syntax: 'boot system <file>', modes: ['config'], help: 'flash:<file>: the system image to boot', run: (s, [file]) => {
    const d = requireIos(s);
    const name = file!.replace(/^flash:\/?/i, '');
    if (!/^flash:/i.test(file!)) throw new Error(INVALID);
    if (!d.bootSystem.includes(name)) d.bootSystem.push(name);
  } },
  { syntax: 'boot system flash <file>', modes: ['config'], help: 'The system image to boot from flash', run: (s, [file]) => {
    const d = requireIos(s);
    const name = file!.replace(/^\//, '');
    if (!d.bootSystem.includes(name)) d.bootSystem.push(name);
  } },
  { syntax: 'no boot system', modes: ['config'], help: 'Boot the first image in flash', run: (s) => void (requireIos(s).bootSystem = []) },
];
