import { describe, expect, it } from 'vitest';
import { Pc, Topology, captureDevice, configureDevice } from '../src';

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
