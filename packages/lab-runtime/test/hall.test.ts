import { beforeAll, describe, expect, it } from 'vitest';
import { IosDevice, createShell, type Pc, type Server } from '@ccna-sim/engine';
import { LabSessionRuntime } from '../src';

describe('the room of three cabinets', () => {
  let rt: LabSessionRuntime;
  const engine = (id: string) => rt.engineAdapter.getEngineDevice(id)!;
  const wait = (seconds: number) => {
    for (let k = 0; k < seconds; k++) rt.tick(1000);
  };
  const replies = (from: string, to: string) => {
    const shell = createShell(engine(from));
    shell.execute(`ping ${to}`);
    return shell.execute(`ping ${to}`).match(/Reply from [\d.]+: bytes|bytes from/g)?.length ?? 0;
  };
  const cli = (deviceId: string, ...lines: string[]) => {
    let out = '';
    for (const line of ['end', 'enable', ...lines]) out = rt.execute({ type: 'cli.execute', deviceId, sessionId: 'console', line }).cli?.output ?? '';
    return out;
  };
  beforeAll(() => {
    rt = LabSessionRuntime.createHall('s-hall');
    wait(60);
  });

  it('gives everybody an address and a way to the Internet', () => {
    for (const id of ['pc1', 'pc2', 'pc3', 'laptop1', 'phone1', 'phone2', 'phone3', 'ap1', 'ap2']) expect((engine(id) as Pc).nic.ip?.address, id).toMatch(/^10\.10\./);
    for (const to of ['10.10.40.10', '10.10.200.10', '192.0.2.1', '10.10.60.11', '10.10.30.14']) expect(replies('pc1', to), to).toBe(4);
    expect(replies('laptop1', '192.0.2.1')).toBe(4);
  });

  it('has phones that found their switchboard, each with a number', () => {
    const phones = ['phone1', 'phone2', 'phone3'].map((id) => (engine(id) as Pc).voipConfig!);
    expect(phones.map((p) => [p.registered, p.callManagerIp])).toEqual(Array(3).fill([true, '10.10.20.5']));
    expect(phones.map((p) => p.extension).sort()).toEqual(['1001', '1002', '1003']);
  });

  it('starts with three things left to do', () => {
    const left = rt.grade().results.filter((r) => r.status !== 'pass').map((r) => r.objectiveId);
    expect(left).toEqual(['hall-power', 'hall-guest', 'hall-nat']);
  });

  it('has everything saved, so a power cut costs nothing', () => {
    for (const d of rt.engineAdapter.topology.devices.values()) if (d instanceof IosDevice) expect(d.startupConfig, d.hostname).toBeTruthy();
    expect(rt.getProjection().undoDepth).toBe(0);
  });
});
