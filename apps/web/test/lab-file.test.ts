import { describe, expect, it } from 'vitest';
import task from '../../../docs/examples/kiem-thu-tong-hop.cnetlab.json';
import { labFileName, readLabFile } from '../src/state/myLabs';

const read = (topology: unknown) => readLabFile(JSON.stringify({ title: 'x', topology }), true);
const device = (hostname: string, kind = 'router') => ({ kind, hostname, at: [0, 0] });

describe('lab files', () => {
  it('keeps every Vietnamese letter of the title readable', () => {
    expect(labFileName('Kiểm thử tổng hợp · Đề bài')).toBe('kiem-thu-tong-hop-de-bai.onenetlab.json');
    expect(labFileName('···')).toBe('my-lab.onenetlab.json');
  });

  it('takes a lab that was exported, and one without the optional parts', () => {
    expect('lab' in readLabFile(JSON.stringify(task), true)).toBe(true);
    expect(read({ devices: [device('R1')], links: [] })).toMatchObject({ lab: { objectives: [], blueprint: [] } });
  });

  it('says what is wrong instead of saving a lab that cannot open', () => {
    const devices = [device('R1'), device('R2')];
    const error = (t: unknown) => (read(t) as { error?: string }).error;
    expect((readLabFile('{', true) as { error: string }).error).toContain('không phải JSON');
    expect(error(undefined)).toContain('topology.devices');
    expect(error({ devices, links: [{ from: 'R1', to: 'R2' }] })).toContain('dây nối thứ 1');
    expect(error({ devices, links: [['R1 Gi0/0', 'R9 Gi0/0']] })).toContain('R9');
    expect(error({ devices: [device('R1'), device('r1')], links: [] })).toContain('hai thiết bị');
    expect(error({ devices: [{ kind: 'router', hostname: 'R1' }], links: [] })).toContain('vị trí');
    expect(error({ devices: [device('R1', 'toaster')], links: [] })).toContain('loại lạ');
    expect(error({ devices, links: [['R1 Gi9/9', 'R2 Gi0/0']] })).toContain('không dựng được mạng');
  });
});
