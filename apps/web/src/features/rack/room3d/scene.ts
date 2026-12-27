import type { Id, PhysicalTopology, ProjectedDevice, ProjectedPort, Rack } from '@ccna-sim/contracts';
import {
  RACK_BASE_HEIGHT_MM,
  RAIL_FRONT_INSET_MM,
  UNIT_HEIGHT_MM,
  benchPose,
  externalDeviceWorldPositionMm,
  mmToMeters as m,
  placementCenterYMm,
  rackTotalHeightMm,
} from '@ccna-sim/lab-domain';
import type { V3 } from './wire';

/** Where everything stands, in metres. The picture and the pointer both go by this, so they never disagree. */

/** Rack gear is as wide as this with its ears; the body behind them is narrower. */
export const GEAR_WIDTH = 0.4826;
/** Devices leave a hair of light between them. */
const GAP_MM = 1.6;

/** A device and its place. Rack gear has its middle at `at`; what stands on the desk, a point just above the desk. */
export interface Placed {
  device: ProjectedDevice;
  at: V3;
  /** Turned around the vertical axis, in radians. */
  yaw: number;
  /** Things on the desk are drawn larger than life: they are what people click most. */
  scale: number;
  /** A metal case that fits a rack, wherever it is now. */
  gear: boolean;
}

/** A box around a device in its own measures: middle and size. */
export interface Bounds {
  middle: V3;
  size: V3;
}

export const yawOf = (rack: Rack) => (rack.rotationDeg * Math.PI) / 180;
export const gearHeight = (heightU: number) => m(heightU * UNIT_HEIGHT_MM - GAP_MM);

/** The middle of a device of this depth in a rack. `startU` may be a fraction while it is being moved. */
export function rackSpot(rack: Rack, spot: { startU: number; heightU: number; mountFace: 'front' | 'rear' }, depthMm: number): V3 {
  const angle = yawOf(rack);
  const rail = rack.depthMm / 2 - RAIL_FRONT_INSET_MM - depthMm / 2;
  const z = spot.mountFace === 'front' ? rail : -rail;
  const [x0, y0, z0] = rack.positionMm;
  return [m(x0 + z * Math.sin(angle)), m(y0 + placementCenterYMm(spot.startU, spot.heightU)), m(z0 + z * Math.cos(angle))];
}

export function placeOf(state: PhysicalTopology, racks: readonly Rack[], device: ProjectedDevice): Placed {
  const spot = device.placement;
  const rack = spot && racks.find((r) => r.id === spot.rackId);
  if (rack) return { device, at: rackSpot(rack, { ...spot, heightU: device.heightU }, device.depthMm), yaw: yawOf(rack), scale: 1, gear: true };
  const { scale, offsetMm } = benchPose(device);
  const base = externalDeviceWorldPositionMm(state, device.id);
  return { device, at: base.map((v, i) => m(v + offsetMm[i]!)) as unknown as V3, yaw: 0, scale, gear: device.rackMountable };
}

/** The room taken by a device, for the pointer. Shapes on the desk are given by their models. */
export function boundsOf({ device, gear }: Placed, model?: Bounds): Bounds {
  if (gear) return { middle: [0, 0, 0], size: [GEAR_WIDTH, gearHeight(device.heightU), m(device.depthMm)] };
  return model ?? { middle: [-0.02, 0.07, 0], size: [0.34, 0.25, 0.24] };
}

/** Width and height of a socket. On the desk there are few, so they can be larger than life. */
export function socketSize(port: ProjectedPort, gear: boolean): [number, number] {
  if (!gear) return port.role === 'power' ? [0.022, 0.018] : [0.0205, 0.018];
  if (port.role === 'power') return [0.022, 0.015];
  if (port.role === 'stack') return [0.032, 0.0115];
  if (port.connector === 'sfp') return [port.cage === 'qsfp28' ? 0.019 : 0.0135, 0.0095];
  return [0.0135, 0.012];
}

/** From a device's own measures to the room. */
export function toRoom(place: Pick<Placed, 'at' | 'yaw' | 'scale'>, [x, y, z]: V3): V3 {
  const [sin, cos] = [Math.sin(place.yaw), Math.cos(place.yaw)];
  const [px, py, pz] = [x * place.scale, y * place.scale, z * place.scale];
  return [place.at[0] + px * cos + pz * sin, place.at[1] + py, place.at[2] - px * sin + pz * cos];
}

/** The inside of a cabinet, from its feet to the roof, in its own measures. */
export function rackFrame(rack: Rack) {
  return {
    width: m(rack.widthMm),
    depth: m(rack.depthMm),
    height: m(rackTotalHeightMm(rack.units)),
    /** Between the posts. */
    open: m(rack.widthMm) / 2 - 0.02,
    floor: m(RACK_BASE_HEIGHT_MM),
    ceiling: m(RACK_BASE_HEIGHT_MM + rack.units * UNIT_HEIGHT_MM),
    railZ: m(rack.depthMm / 2 - RAIL_FRONT_INSET_MM),
  };
}
export const portKey = (deviceId: Id, portId: Id) => `${deviceId}::${portId}`;
