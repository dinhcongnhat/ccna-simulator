import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/storage/academyDb', () => ({ loadLabDraft: async () => undefined, saveLabDraft: async () => ({ ok: true, savedAt: 1 }) }));
import { cardFor, fitPorts, fitText, PORT_KINDS } from '../src/features/rack/portDrop';
import { useStudio } from '../src/state/studio';

const s = () => useStudio.getState();
const device = (id: string) => s().runtime.currentPhysical.devices.find((d) => d.id === id)!;
const byProfile = (part: string) => s().runtime.currentPhysical.devices.find((d) => d.profileId.includes(part))!.id;

describe('ports out of the catalog', () => {
  beforeEach(async () => void (await s().openRoom('hall', { fresh: true })));

  it('go into servers, switches and routers of the hall, and can be undone', () => {
    const server = byProfile('server');
    const before = s().projection.devices.find((d) => d.id === server)!.ports.length;
    expect(fitPorts(server, 'sfp+')).toBe(true);
    expect(device(server).modules).toEqual(['2sfp+']);
    expect(s().projection.devices.find((d) => d.id === server)!.ports).toHaveLength(before + 2);
    expect(s().selectedDeviceId).toBe(server);
    expect(s().statusNotice).toBeTruthy();
    s().dispatch({ type: 'history.undo' });
    expect(device(server).modules ?? []).toEqual([]);
    expect(fitPorts(byProfile('router'), 'ge')).toBe(true);
  });

  it('say why they do not go in, before and after letting go', () => {
    const pdu = byProfile('pdu');
    expect(cardFor(pdu, 'ge').ok).toBe(false);
    expect(fitText({ deviceId: pdu, kind: 'ge' }, true)).toMatchObject({ ok: false, text: expect.stringContaining('không có khe') });
    expect(fitPorts(pdu, 'ge')).toBe(false);
    expect(s().lastError?.message).toMatch(/no slot/);

    const server = byProfile('server');
    let fitted = 0;
    while (cardFor(server, 'ge').ok) expect(fitPorts(server, 'ge'), String(++fitted)).toBe(true);
    expect(fitted).toBe(4);
    expect(fitText({ deviceId: server, kind: 'ge' }, true)).toMatchObject({ ok: false, text: expect.stringContaining('hết chỗ') });
    for (const kind of PORT_KINDS) expect(cardFor(server, kind).ok).toBe(false);
  });
});
