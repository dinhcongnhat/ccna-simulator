import { expect, it } from 'vitest';
import { DATA_LIMIT, DRIVE_CAPACITY, LAB_CAPACITY, Pc, Server, TEXT_LIMIT, Topology, dataType, isDataFile, isRasterFile, labUsage, summarize, typeOfFile } from '../src';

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
  expect(client.shares.save({ ...file, content: 'a'.repeat(TEXT_LIMIT + 1) }, true).ok).toBe(false);
  expect(client.shares.snapshot()).toEqual(config);
});

it('holds whole sites: 1 MB of text and 2 MB pictures, 5 MB a drive, and says when the lab is full', () => {
  const { net, client, server } = setup();
  const image = 'data:image/png;base64,' + 'A'.repeat(DATA_LIMIT - 200);
  const page = { name: 'big.html', content: '<p>đẹp</p>'.repeat(100_000) };
  expect(client.shares.save(page).ok).toBe(true);
  expect(client.shares.save({ name: 'a.png', content: image }).ok).toBe(true);
  // Only what really is a picture, a font or a sound may be longer than text.
  expect(client.shares.save({ name: 'b.png', content: image + '<' })).toEqual({ ok: false, error: 'invalid' });
  expect(client.shares.save({ name: 'c.exe', content: image.replace('image/png', 'application/x-msdownload') })).toEqual({ ok: false, error: 'invalid' });
  expect(client.shares.save({ name: 'b.png', content: image })).toEqual({ ok: false, error: 'limit' });
  expect(client.shares.usage('C:')).toBeLessThanOrEqual(DRIVE_CAPACITY);
  expect(client.shares.save({ name: 'b.png', content: image }, false, 'D:').ok).toBe(true);

  // Over the network, whole.
  server.shares.configure({ ...settings, writable: true });
  expect(client.shares.request(dest, { op: 'write', name: 'a.png', content: image }).ok).toBe(true);
  expect(client.shares.request(dest, { op: 'read', name: 'a.png' })).toMatchObject({ file: { content: image } });

  // What web servers of the lab hold counts as well.
  const web = net.add(new Server('WEB'));
  web.web.defaultSite.files.set('/x.png', { body: image, contentType: 'image/png' });
  expect(labUsage(client)).toBeGreaterThan(LAB_CAPACITY);
  expect(server.shares.save({ name: 'x.txt', content: 'x' }, false, 'D:')).toEqual({ ok: false, error: 'quota' });
  // A saved lab opens even so.
  expect(client.shares.restore(client.shares.snapshot())).toBe(true);
});
it('knows files by their name and by what is in them', () => {
  expect(typeOfFile('Trang chủ.HTML')).toBe('text/html');
  expect(typeOfFile('app.js')).toBe('text/javascript');
  expect(typeOfFile('logo.svg')).toBe('image/svg+xml');
  expect(typeOfFile('note')).toBe('text/plain');
  expect(typeOfFile('photo.png', 'data:image/webp;base64,AAAA')).toBe('image/webp');
  expect(dataType('data:image/png;base64,AA==')).toBe('image/png');
  expect(isRasterFile('data:image/png;base64,A A')).toBe(false);
  expect(isRasterFile('data:image/svg+xml;base64,AAAA')).toBe(false);
  expect(isDataFile('data:font/woff2;base64,AAAA')).toBe(true);
});
