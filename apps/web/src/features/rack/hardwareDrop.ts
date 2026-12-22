import type { DragEvent } from 'react';
import { getDeviceProfile } from '@ccna-sim/device-catalog';
import type { MountFace } from '@ccna-sim/contracts';
import { useStudio } from '../../state/studio';
const profileType = 'application/x-cnet-profile';
const deviceType = 'application/x-cnet-chassis';
export function hardwareDrag(e: DragEvent, id: string, existing = false) {
  e.dataTransfer.effectAllowed = existing ? 'move' : 'copy';
  e.dataTransfer.setData(existing ? deviceType : profileType, id);
}
export function hardwareOver(e: DragEvent, existing = true) {
  const move = existing && e.dataTransfer.types.includes(deviceType);
  if (!move && !e.dataTransfer.types.includes(profileType)) return false;
  e.preventDefault();
  e.dataTransfer.dropEffect = move ? 'move' : 'copy';
  return true;
}
export function dropHardware(
  e: DragEvent,
  placement?: { rackId: string; startU: number; mountFace: MountFace },
  logicalPosition?: { x: number; y: number },
) {
  e.preventDefault();
  const { dispatch, selectDevice, projection } = useStudio.getState();
  const id = e.dataTransfer.getData(deviceType);
  const profileId = e.dataTransfer.getData(profileType);
  if (id && placement && projection.devices.some((d) => d.id === id && d.rackMountable && !d.placement?.locked)) {
    if (dispatch({ type: 'device.place', deviceId: id, ...placement }).ok) selectDevice(id);
    return;
  }
  const profile = getDeviceProfile(profileId);
  if (!profile) return;
  const deviceId = profile.category.slice(0, 3) + '-' + crypto.randomUUID();
  if (
    dispatch({ type: 'device.create', profileId, deviceId, placement: profile.rackMountable ? placement : undefined, logicalPosition }).ok
  )
    selectDevice(deviceId);
}
