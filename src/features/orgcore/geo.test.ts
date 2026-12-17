// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { openRing, polygonFromPoints, ringText } from './geo';
import { boundarySourceLabel } from './TerritoryMap';

describe('territory map helpers (UI review M3 / L8)', () => {
  const g = polygonFromPoints([
    { lat: 18.5, lng: 73.8 },
    { lat: 18.5, lng: 73.9 },
    { lat: 18.6, lng: 73.9 },
  ]);
  it('openRing drops the closing point so the drawing tools edit the real corners', () => {
    expect(openRing(g)).toEqual([
      { lat: 18.5, lng: 73.8 },
      { lat: 18.5, lng: 73.9 },
      { lat: 18.6, lng: 73.9 },
    ]);
    expect(openRing(null)).toEqual([]);
  });
  it('ringText pre-fills "Type coordinates" with one "lat, lng" per line', () => {
    expect(ringText(g)).toBe('18.5, 73.8\n18.5, 73.9\n18.6, 73.9');
    expect(ringText(null)).toBe('');
  });
  it('an unknown boundary source is shown in words, never as a raw key', () => {
    expect(boundarySourceLabel('DRAWN')).toBe('Drawn on the map');
    expect(boundarySourceLabel('SHAPEFILE')).toBe('Other source');
  });
});
