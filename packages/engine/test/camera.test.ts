import { describe, expect, it } from 'vitest';
import { DEFAULT_CAMERA_AIM, Pc, Router, Switch, Topology, cameraAim, captureDevice, configureDevice, createShell, parseCameraAddress } from '../src';

describe('IP camera', () => {
  const settings = { location: 'Gate', resolution: '4K', rtspPort: 8554, httpPort: 80, motionDetect: false, streamPath: '/gate' } as const;

  it('serves RTSP on the port it is set to, and nothing on the old one', () => {
    const net = new Topology();
    const cam = net.add(new Pc('CAM', { camera: true }));
    const pc = net.add(new Pc('PC'));
    net.connect(cam.nic, pc.nic);
    cam.configure('10.0.0.5', 24);
    pc.configure('10.0.0.6', 24);
    const status = (port: number) => {
      const c = pc.connect('10.0.0.5', port);
      net.run();
      return c.status;
    };
    expect(status(554)).toBe('open');
    cam.configureCamera(settings);
    expect([status(8554), status(554)]).toEqual(['open', 'refused']);
    for (const bad of [{ rtspPort: 0 }, { rtspPort: 80 }, { streamPath: 'x y' }, { resolution: '8K' }]) expect(() => cam.configureCamera({ ...settings, ...bad } as never)).toThrow();
    expect(cam.cameraConfig).toEqual(settings);
  });

  it('keeps its settings when the lab is saved and opened', () => {
    const cam = new Pc('CAM', { camera: true });
    cam.configureCamera(settings);
    const copy = new Pc('CAM2', { camera: true });
    configureDevice(copy, JSON.parse(JSON.stringify(captureDevice(cam))));
    expect(copy.cameraConfig).toEqual(settings);
  });
});

describe('watching a camera from a computer', () => {
  const at = (text: string) => parseCameraAddress(text)!;
  function lan() {
    const net = new Topology();
    const sw = net.add(new Switch('SW1'));
    const cam = net.add(new Pc('CAM1', { camera: true }));
    const pc = net.add(new Pc('PC1'));
    net.connect(cam.nic, sw.interfaces[0]!);
    net.connect(pc.nic, sw.interfaces[1]!);
    cam.configure('192.168.1.50', 24);
    pc.configure('192.168.1.10', 24);
    net.converge();
    return { net, sw, cam, pc };
  }

  it('understands an address the way people write one', () => {
    expect(at('192.168.1.50')).toEqual({ host: '192.168.1.50', port: 554 });
    expect(at(' rtsp://192.168.1.50:8554/gate ')).toEqual({ host: '192.168.1.50', port: 8554, path: '/gate' });
    expect(at('cam.lab/')).toEqual({ host: 'cam.lab', port: 554 });
    for (const bad of ['', '192.168.1', '192.168.1.500', '192.168.1.5:0', '192.168.1.5:99999', 'rtsp://', 'a b', '10.0.0.1/x y', 'http://10.0.0.1']) expect(parseCameraAddress(bad), bad).toBeUndefined();
  });

  it('gets the picture in the same subnet, and sees what the camera is called and where it looks', () => {
    const { cam, pc } = lan();
    cam.aimCamera({ pan: 30, tilt: 5, zoom: 2 });
    const seen = pc.camera.open(at('192.168.1.50'));
    expect(seen).toMatchObject({ ok: true, ip: '192.168.1.50', port: 554, stream: { deviceId: cam.id, name: 'CAM1', resolution: '1080p', pan: 30, tilt: 5, zoom: 2 } });
    cam.aimCamera({ pan: -90 });
    expect(pc.camera.check()).toMatchObject({ ok: true, stream: { pan: -90, tilt: 5 } });
    pc.camera.close();
    expect(pc.camera.watching).toBe(false);
  });

  it('turns the camera over the network, within what it can do', () => {
    const { cam, pc } = lan();
    pc.camera.open(at('192.168.1.50'));
    expect(pc.camera.steer({ pan: 200, tilt: 400, zoom: 9 })).toMatchObject({ ok: true, stream: { pan: -160, tilt: 90, zoom: 4 } });
    expect(cam.cameraAim).toEqual({ pan: -160, tilt: 90, zoom: 4 });
    expect(pc.camera.steer({ pan: Number.NaN })).toEqual({ ok: false, error: 'invalid' });
    expect(cam.cameraAim.pan).toBe(-160);
  });

  it('needs a network that works: VLAN, cable, power, address', () => {
    const { net, sw, cam, pc } = lan();
    expect(pc.camera.open(at('192.168.1.50')).ok).toBe(true);
    const cli = createShell(sw);
    for (const line of ['enable', 'configure terminal', 'vlan 20', 'interface ' + sw.interfaces[0]!.name, 'switchport access vlan 20', 'end']) cli.execute(line);
    net.converge();
    // The picture stops, and it cannot be opened again.
    expect(pc.camera.check()).toEqual({ ok: false, error: 'lost' });
    expect(pc.camera.open(at('192.168.1.50'))).toEqual({ ok: false, error: 'offline' });
    for (const line of ['enable', 'configure terminal', 'interface ' + sw.interfaces[0]!.name, 'no switchport access vlan', 'end']) cli.execute(line);
    net.converge();
    expect(pc.camera.open(at('192.168.1.50')).ok).toBe(true);
    cam.powered = false;
    expect(pc.camera.open(at('192.168.1.50'))).toEqual({ ok: false, error: 'offline' });
    cam.powered = true;
    expect(pc.camera.open(at('172.16.0.9'))).toEqual({ ok: false, error: 'route' });
    expect(pc.camera.open(at('nobody.lab'))).toEqual({ ok: false, error: 'address' });
    net.disconnect(pc.nic.link!);
    expect(pc.camera.open(at('192.168.1.50'))).toEqual({ ok: false, error: 'local' });
  });

  it('says what is wrong when the computer reaches something else', () => {
    const { net, sw, cam, pc } = lan();
    const other = net.add(new Pc('PC2'));
    net.connect(other.nic, sw.interfaces[2]!);
    other.configure('192.168.1.20', 24);
    net.converge();
    expect(pc.camera.open(at('192.168.1.20'))).toEqual({ ok: false, error: 'refused' });
    // A web server takes the connection, but it has no picture.
    expect(pc.camera.open(at('192.168.1.20:80'))).toEqual({ ok: false, error: 'refused' });
    expect(pc.camera.open(at('192.168.1.50/other'))).toEqual({ ok: false, error: 'path' });
    expect(pc.camera.open(at('192.168.1.50/stream1')).ok).toBe(true);
    // A camera does not watch another one.
    expect(cam.camera.open(at('192.168.1.10'))).toEqual({ ok: false, error: 'local' });
  });

  it('goes through a router once both sides have their gateway', () => {
    const net = new Topology();
    const r = net.add(new Router('R1'));
    const cam = net.add(new Pc('CAM1', { camera: true }));
    const pc = net.add(new Pc('PC1'));
    net.connect(cam.nic, r.interfaces[0]!);
    net.connect(pc.nic, r.interfaces[1]!);
    cam.configure('10.0.1.5', 24);
    pc.configure('10.0.2.5', 24, '10.0.2.1');
    const cli = createShell(r);
    for (const line of ['enable', 'configure terminal', 'interface ' + r.interfaces[0]!.name, 'ip address 10.0.1.1 255.255.255.0', 'no shutdown', 'interface ' + r.interfaces[1]!.name, 'ip address 10.0.2.1 255.255.255.0', 'no shutdown', 'end']) cli.execute(line);
    net.converge();
    // The camera does not know the way back.
    expect(pc.camera.open(at('10.0.1.5'))).toEqual({ ok: false, error: 'offline' });
    cam.configure('10.0.1.5', 24, '10.0.1.1');
    expect(pc.camera.open(at('10.0.1.5'))).toMatchObject({ ok: true, stream: { name: 'CAM1' } });
    for (const line of ['enable', 'configure terminal', 'access-list 100 deny tcp any any eq 554', 'access-list 100 permit ip any any', 'interface ' + r.interfaces[1]!.name, 'ip access-group 100 in', 'end']) cli.execute(line);
    expect(pc.camera.open(at('10.0.1.5'))).toEqual({ ok: false, error: 'blocked' });
  });

  it('keeps the direction and the remembered cameras with the lab, and refuses broken ones', () => {
    const cam = new Pc('CAM', { camera: true });
    expect(cam.cameraAim).toEqual(DEFAULT_CAMERA_AIM);
    expect(captureDevice(cam).cameraSettings?.aim).toBeUndefined();
    cam.aimCamera({ pan: 45, zoom: 1.5 });
    // Other settings leave it as it is.
    cam.configureCamera({ location: 'Gate', resolution: '720p', rtspPort: 554, httpPort: 80, motionDetect: true, streamPath: '/a' });
    const copy = new Pc('CAM2', { camera: true });
    configureDevice(copy, JSON.parse(JSON.stringify(captureDevice(cam))));
    expect(copy.cameraAim).toEqual({ ...DEFAULT_CAMERA_AIM, pan: 45, zoom: 1.5 });
    expect(cameraAim({ pan: 'x' as never })).toBeUndefined();

    const pc = new Pc('PC');
    expect(pc.camera.remember('10.0.0.5')).toBe(true);
    expect(pc.camera.remember('rtsp://cam.lab/a')).toBe(true);
    expect(pc.camera.remember('not an address')).toBe(false);
    const other = new Pc('PC2');
    configureDevice(other, JSON.parse(JSON.stringify(captureDevice(pc))));
    expect(other.camera.list).toEqual(['rtsp://cam.lab/a', '10.0.0.5']);
    other.camera.restore(['10.0.0.9', 5, 'x x', '']);
    expect(other.camera.list[0]).toBe('10.0.0.9');
    other.camera.forget('10.0.0.9');
    expect(other.camera.list).toHaveLength(2);
  });
});
