import { it, expect } from 'vitest';
import { LabRun, type LabDefinition, Pc, USER_DIR, summarize, mediaFault, fitOptic } from '../src';
import sample from '../../../docs/examples/office-hardware.cnetlab.json';
function setup() {
  const run = new LabRun(sample as LabDefinition);
  const host = (id: string) => run.device(id) as Pc;
  return { run, pc: host('PC1'), laptop: host('LAPTOP1'), mfp: host('MFP1'), scanner: host('SCAN1'), dst: '192.168.10.60' };
}
const job = { op: 'print', file: { name: 'Report.txt', content: 'Report' }, copies: 2, duplex: true } as const;
it('carries IPP, raw print and scanner data from routed WLAN clients to the office VLAN', () => {
  const { run, pc, laptop, mfp, scanner, dst } = setup();
  expect(laptop.wifi?.connected).toBe(true);
  expect(laptop.office.request(dst, job)).toMatchObject({ ok: true, paper: 83, jobs: 1 });
  expect(pc.office.request(dst, { ...job, raw: true })).toMatchObject({ ok: true, jobs: 2 });
  expect(mfp.office.output[0]?.file.content).toBe('Report');
  const ip = scanner.nic.ip!.address;
  expect(pc.office.request(ip, { op: 'scan' })).toEqual({ ok: false, error: 'empty' });
  scanner.office.setDocument('Scan input');
  expect(laptop.office.request(ip, { op: 'scan' })).toMatchObject({ ok: true, saved: 'Scan-001.txt' });
  expect(laptop.office.request(ip, { op: 'scan' })).toMatchObject({ ok: true, saved: 'Scan-002.txt' });
  expect(laptop.shares.directory(USER_DIR + '\\Documents')!.files[0]?.content).toBe('Scan input');
  expect(pc.office.request(ip, job).ok).toBe(false);
  expect(pc.office.request(ip, { op: 'status' })).toMatchObject({ ok: true, scannerOnly: true });
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  scanner.office.setDocument(image);
  expect(pc.office.request(ip, { op: 'scan' })).toMatchObject({ ok: true, saved: 'Scan-001.png', scan: image });
  expect(run.topology.trace.map((e) => summarize(e.frame).protocol)).toEqual(expect.arrayContaining(['IPP', 'JetDirect', 'eSCL']));
});
it('does not commit jobs on missing paper, invalid requests, paused printer or unplug', () => {
  const { run, pc, mfp, dst } = setup();
  mfp.office.pause(true);
  expect(pc.office.request(dst, job).ok).toBe(false);
  mfp.office.pause(false);
  expect(pc.office.request(dst, { ...job, copies: -1 }).ok).toBe(false);
  mfp.printerConfig!.paperTrayPercent = 1;
  expect(pc.office.request(dst, job)).toEqual({ ok: false, error: 'paper' });
  mfp.office.refill();
  run.topology.disconnect(mfp.nic.link!);
  expect(pc.office.request(dst, job).ok).toBe(false);
  expect(mfp.printerConfig!.jobsCompleted).toBe(0);
});
it('keeps the voice VLAN separate and drops wired office access when the SFP DAC is removed', () => {
  const { run, laptop, dst } = setup();
  const first = run.device('PHONE1') as Pc,
    second = run.device('PHONE2') as Pc;
  expect(first.phone!.config.extension).toBe('1001');
  first.phone!.dial('1002');
  expect(second.phone!.state).toBe('ringing');
  second.phone!.signal('OnHook');
  expect(first.phone!.state).toBe('idle');
  first.phone!.dial('1002');
  second.phone!.signal('Answer');
  first.phone!.sendTone('5');
  expect(second.phone!.lastTone?.digit).toBe('5');
  second.phone!.signal('OnHook');
  expect(second.phone!.lastTone).toBeUndefined();
  const cable = run.topology.links.find((l) => l.cable === 'sfp-dac')!;
  expect(cable.a.isUp).toBe(true);
  fitOptic(cable.a, 'mm');
  expect(mediaFault(cable)).toContain('Remove');
  expect(cable.a.isUp).toBe(false);
  fitOptic(cable.a);
  expect(laptop.office.request(dst, { op: 'status' }).ok).toBe(true);
  run.topology.disconnect(cable);
  run.topology.converge();
  expect(laptop.office.request(dst, job).ok).toBe(false);
});

it('restores VLANs before AP discovery even if access switches come last', () => {
  const spec = JSON.parse(JSON.stringify(sample)) as LabDefinition;
  spec.topology.devices.sort((a, b) => Number(a.kind === 'switch') - Number(b.kind === 'switch'));
  const run = new LabRun(spec);
  expect((run.device('LAPTOP1') as Pc).wifi?.connected).toBe(true);
});

it('validates page ranges on receipt, counts duplex per copy and saves the selected job settings', () => {
  const { pc, mfp, dst } = setup();
  const file = { name: 'Pages.txt', content: Array.from({ length: 71 }, (_, n) => 'Row ' + n).join('\n') };
  const request = { ...job, file, landscape: true, monochrome: true, raw: true, first: 2, last: 4 };
  expect(pc.office.request(dst, { ...request, last: 5 })).toEqual({ ok: false, error: 'invalid' });
  expect(pc.office.request(dst, { ...request, first: 2.5 })).toEqual({ ok: false, error: 'invalid' });
  expect(mfp.office.output).toHaveLength(0);
  expect(pc.office.request(dst, request)).toMatchObject({ ok: true, sheets: 4, paper: 81 });
  expect(mfp.office.output[0]).toMatchObject({ first: 2, last: 4, sheets: 4, raw: true, landscape: true, monochrome: true });
});
it('limits scan paths and keeps each copy under the selected folder', () => {
  const { pc, scanner } = setup();
  const ip = scanner.nic.ip!.address;
  scanner.office.setDocument('Page 1');
  const a = { op: 'scan', folder: 'Pictures', prefix: 'Phiếu' } as const;
  expect(pc.office.request(ip, { ...a, prefix: '../test' })).toMatchObject({ ok: false, error: 'invalid' });
  expect(pc.office.request(ip, a)).toMatchObject({ saved: 'Phiếu-001.txt' });
  expect(pc.office.request(ip, a)).toMatchObject({ saved: 'Phiếu-002.txt' });
  expect(pc.shares.directory(USER_DIR + '\\Pictures')?.files).toHaveLength(2);
});
