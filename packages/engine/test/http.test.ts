import { expect, it } from 'vitest';
import { Pc, PcShell, Server, Topology, createSite, summarize } from '../src';

function setup() {
  const net = new Topology();
  const client = net.add(new Pc('PC'));
  const server = net.add(new Server('web'));
  net.connect(client.nic, server.nic);
  client.configure('10.0.0.1', 24);
  server.configure('10.0.0.2', 24);
  client.dnsServer = '10.0.0.2';
  server.files.set('onenetlab.local.zone', '$TTL 30\n@ IN SOA ns. admin. 1 3600 600 86400 60\n@ IN NS ns.\nwww IN A 10.0.0.2');
  return { net, server, client, shell: new PcShell(client) };
}

it('uses the remote page, emits GET and 200, and refuses disabled HTTP', () => {
  const { server, shell, net } = setup();
  server.httpBody = '<h1>Edited server page</h1>';
  expect(shell.execute('curl http://www.onenetlab.local')).toBe(server.httpBody);
  expect(net.trace.map((e) => summarize(e.frame).info)).toEqual(expect.arrayContaining(['GET / HTTP/1.1', 'HTTP/1.1 200 OK']));
  server.httpEnabled = false;
  expect(shell.execute('curl 10.0.0.2')).toContain('Connection refused');
  expect(shell.execute('curl https://10.0.0.2')).toBe(server.httpBody);
});

it('handles vhosts, TLS records, certificates, HEAD and site errors', () => {
  const { server, client, net, shell } = setup();
  const name = 'www.onenetlab.local';
  const site = createSite(name);
  server.web.sites.set(name, site);
  site.files.set('/a', { contentType: 'text/plain', body: 'Lab example' });
  const url = 'https://' + name + '/a';
  expect(shell.execute('wget ' + url)).toBe('Lab example');
  expect(shell.execute('curl -I ' + url)).toMatch(/^HTTP\/1.1 200 OK[^]*\r\n\r\n$/);
  expect(net.trace.map((e) => summarize(e.frame).info)).toEqual(expect.arrayContaining(['ClientHello', 'ServerHello', 'Certificate']));
  site.certificate.cn = 'wrong';
  expect(client.web.fetch(url).error).toContain('mismatch');
  site.certificate.expires = 0;
  expect(client.web.fetch(url).error).toContain('expired');
  expect(shell.execute('curl -vk ' + url)).toContain('Lab example');
  const status = () => client.web.fetch(name + '/a').response?.status;
  site.files.get('/a')!.redirect = '/b';
  expect(status()).toBe(301);
  site.files.get('/a')!.forbidden = true;
  expect(status()).toBe(403);
  site.files.delete('/a');
  expect(status()).toBe(404);
  site.maintenance = true;
  expect(status()).toBe(503);
});

it('expires the resolver cache on virtual time and flushes it from the shell', () => {
  const { client, server, shell, net } = setup();
  const resolve = () => client.resolveName('www.onenetlab.local').address;
  expect(resolve()).toBe('10.0.0.2');
  const zone = 'onenetlab.local.zone';
  server.files.set(zone, server.files.get(zone)!.replace('10.0.0.2', '10.0.0.3'));
  expect(resolve()).toBe('10.0.0.2');
  expect(shell.execute('ipconfig /displaydns')).toContain('www.onenetlab.local');
  net.advance(30001);
  expect(resolve()).toBe('10.0.0.3');
  shell.execute('ipconfig /flushdns');
  expect(client.dnsCache()).toHaveLength(0);
});

it('round trips a site, disabled listener and certificate without sharing live state', () => {
  const { client, server } = setup();
  const site = createSite('www.onenetlab.local');
  server.web.sites.set(site.title, site);
  site.files.set('/saved', { body: 'saved', contentType: 'text/plain' });
  server.httpEnabled = false;
  const data = JSON.parse(JSON.stringify(server.web.snapshot()));
  server.web.sites.delete(site.title);
  server.httpEnabled = true;
  server.web.restore(data);
  data.sites[1][1].files.length = 0;
  expect(client.web.fetch('https://www.onenetlab.local/saved').response?.body).toBe('saved');
  expect(client.web.fetch('http://www.onenetlab.local/saved').error).toContain('refused');
  expect(() => server.web.restore({ ...data, sites: [] })).toThrow('Invalid web configuration');
});

it('finds the index of a folder and names with spaces or accents', () => {
  const { server, client } = setup();
  const { files } = server.web.defaultSite;
  files.set('/docs/index.html', { body: 'docs', contentType: 'text/html' });
  files.set('/%E1%BA%A3nh%201.svg', { body: '<svg/>', contentType: 'image/svg+xml' });
  const get = (path: string) => client.web.fetch('http://10.0.0.2' + path).response;
  expect(get('/docs/')?.body).toBe('docs');
  expect(get('/docs')?.body).toBe('docs');
  expect(get('/%E1%BA%A3nh%201.svg')?.body).toBe('<svg/>');
  expect(get('/%zz')?.status).toBe(404);
  expect(get('/nothing/')?.status).toBe(404);
});
