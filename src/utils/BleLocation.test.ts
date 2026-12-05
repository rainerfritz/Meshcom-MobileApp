import { describe, it, expect } from 'vitest';
import { bleNeedsLocation } from './BleLocation';

describe('bleNeedsLocation', () => {
  it('iOS never needs the location services for BLE', () => {
    expect(bleNeedsLocation('ios', undefined)).toBe(false);
  });

  it('Android 12 and newer do not need them', () => {
    expect(bleNeedsLocation('android', 31)).toBe(false);
    expect(bleNeedsLocation('android', 36)).toBe(false);
  });

  it('Android 11 and older need them', () => {
    expect(bleNeedsLocation('android', 30)).toBe(true);
    expect(bleNeedsLocation('android', 24)).toBe(true);
  });

  it('an unknown Android version counts as old', () => {
    expect(bleNeedsLocation('android', undefined)).toBe(true);
  });

  it('web never needs them', () => {
    expect(bleNeedsLocation('web', undefined)).toBe(false);
  });
});
