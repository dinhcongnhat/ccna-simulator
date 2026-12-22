import { expect, it } from 'vitest';
import { Pc, Topology, summarize } from '../src';

const dest = '\\\\10.0.0.2\\Public';
const file = { name: 'note.txt', content: 'Xin chào' };
const settings = { enabled: true, writable: false, folder: 'Public' };
function setup() {
  const net = new Topology();
  const client = net.add(new Pc('PC1'));
  const server = net.add(new Pc('PC2'));
  net.connect(client.nic, server.nic);
  client.configure('10.0.0.1', 24);
  server.configure('10.0.0.2', 24);
  return { net, client, server };
}
it('uses TCP for every operation and enforces access at the serving PC', () => {
  const { net, client, server } = setup();
  const list = () => client.shares.request(dest, { op: 'list' });
  const upload = () => client.shares.request(dest, { op: 'write', ...file });
  expect(list()).toEqual({ ok: false, error: 'closed' });
  server.shares.configure(settings);
  expect(upload()).toEqual({ ok: false, error: 'readonly' });
  server.shares.configure({ ...settings, writable: true });
  expect(upload().ok).toBe(true);
  expect(upload()).toEqual({ ok: false, error: 'exists' });
  expect(list()).toMatchObject({ names: [file.name] });
  expect(client.shares.request(dest, { op: 'read', name: file.name })).toMatchObject({ file });
  expect(net.trace.map((e) => summarize(e.frame).info)).toContain('READ');
  server.shares.configure({ ...settings, folder: 'Data' });
  expect(list()).toEqual({ ok: false, error: 'missing' });
  server.shares.configure({ ...settings, enabled: false });
  expect(list()).toEqual({ ok: false, error: 'closed' });
  server.shares.configure(settings);
  net.disconnect(net.links[0]!);
  expect(list().ok).toBe(false);
});
it('bounds the file store and restores only valid snapshots', () => {
  const { server, client } = setup();
  server.shares.configure(settings);
  server.shares.save(file);
  const config = server.shares.snapshot();
  expect(client.shares.restore(config)).toBe(true);
  expect(client.shares.restore({ ...config, files: [{ ...file, name: '../notes' }] })).toBe(false);
  expect(client.shares.save({ ...file, content: 'a'.repeat(4097) }, true).ok).toBe(false);
  expect(client.shares.snapshot()).toEqual(config);
});
