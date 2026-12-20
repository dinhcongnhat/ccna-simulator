import { describe, expect, it } from 'vitest';
import { DEVICE_PROFILES, getDeviceProfile, resolveSemanticPortSelector } from '../src';

describe('@ccna-sim/device-catalog', () => {
  it('validates all generic original chassis profiles and port invariants', () => {
    expect(DEVICE_PROFILES.length).toBeGreaterThanOrEqual(11);
    for (const profile of DEVICE_PROFILES) {
      const seenPortIds = new Set<string>();
      for (const port of profile.ports) {
        expect(seenPortIds.has(port.id)).toBe(false);
        seenPortIds.add(port.id);
        if (port.role === 'network' && port.supported) {
          expect(port.engineInterfaceSelector).toBeTruthy();
        }
        if (port.role === 'console') {
          expect(port.media).toEqual(['console']);
        }
        if (port.role === 'power') {
          expect(port.media).toEqual(['power']);
        }
      }
      for (const pair of profile.internalPairs) {
        expect(seenPortIds.has(pair.a)).toBe(true);
        expect(seenPortIds.has(pair.b)).toBe(true);
        expect(pair.a).not.toBe(pair.b);
      }
    }
  });

  it('resolves profile aliases and semantic port selectors used by fixtures', () => {
    const sw = getDeviceProfile('generic-switch');
    expect(sw?.id).toBe('generic-switch-8');
    expect(resolveSemanticPortSelector(sw!, 'first-supported-physical-ethernet')?.id).toBe('eth0');
    expect(resolveSemanticPortSelector(sw!, 'third-supported-physical-ethernet')?.id).toBe('eth2');

    const sw24 = getDeviceProfile('generic-switch-24');
    const supportedNet = sw24!.ports.filter((p) => p.role === 'network' && p.supported);
    const lockedSfp = sw24!.ports.filter((p) => p.connector === 'sfp');
    expect(supportedNet).toHaveLength(24);
    expect(lockedSfp).toHaveLength(2);
    expect(lockedSfp.every((p) => !p.supported && !!p.unsupportedReason)).toBe(true);
  });
});
