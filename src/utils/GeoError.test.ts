import { describe, it, expect } from 'vitest';
import { classifyGeoError, nodeHasNoPosition } from './GeoError';

describe('classifyGeoError', () => {
  it('a refused permission is denied', () => {
    expect(classifyGeoError(new Error('Location permission request was denied.'))).toBe('denied');
    expect(classifyGeoError(new Error('User denied access to location'))).toBe('denied');
  });

  it('switched off location services are disabled', () => {
    expect(classifyGeoError(new Error('Location services are not enabled.'))).toBe('disabled');
    expect(classifyGeoError(new Error('Request to enable location was denied.'))).toBe('disabled');
  });

  it('anything else is an error', () => {
    expect(classifyGeoError(new Error('Timeout expired'))).toBe('error');
    expect(classifyGeoError(undefined)).toBe('error');
  });
});

describe('nodeHasNoPosition', () => {
  it('a configured node at 0/0 has no position', () => {
    expect(nodeHasNoPosition('OE1KFR-1', 0, 0)).toBe(true);
  });

  it('an unconfigured node gets the "Unconfigured Node" popup instead', () => {
    expect(nodeHasNoPosition('XX0XXX-00', 0, 0)).toBe(false);
    expect(nodeHasNoPosition('', 0, 0)).toBe(false);
  });

  it('a node with a position is fine, also on the equator or the zero meridian', () => {
    expect(nodeHasNoPosition('OE1KFR-1', 48.2, 16.3)).toBe(false);
    expect(nodeHasNoPosition('OE1KFR-1', 0, 16.3)).toBe(false);
    expect(nodeHasNoPosition('OE1KFR-1', 48.2, 0)).toBe(false);
  });
});
