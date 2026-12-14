import { describe, expect, it } from 'vitest';
import { byId, clamp, cn, contrastRatio, countBy, groupBy, hashString, initials, isValidHex, slugify, sum, toCsv, uid, uniq, uuid } from './utils';
import { boundsOf, centroid, distanceM, fmtDistance, offsetM, pathDistanceKm, pointInPolygon, polygonAround, round6 } from './geo';
import { createRng } from './random';
import { DEFAULT_TERMINOLOGY, buildTerminology, injectTerms } from './terminology';
import { statusLabel, statusTone } from './status';

describe('utils', () => {
  it('joins class names and clamps / sums', () => {
    expect(cn('a', false, null, undefined, 0, 'b')).toBe('a b');
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(sum([1, 2, 3])).toBe(6);
  });

  it('generates prefixed unique ids and RFC4122 v4 uuids', () => {
    const ids = new Set(Array.from({ length: 200 }, () => uid('emp')));
    expect(ids.size).toBe(200);
    expect([...ids][0]).toMatch(/^emp_[a-z0-9]+$/);
    expect(uuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('groups, counts, dedupes and indexes', () => {
    const items = [
      { id: 'a', t: 'x' },
      { id: 'b', t: 'y' },
      { id: 'c', t: 'x' },
    ];
    expect(groupBy(items, (i) => i.t).x.map((i) => i.id)).toEqual(['a', 'c']);
    expect(countBy(items, (i) => i.t)).toEqual({ x: 2, y: 1 });
    expect(uniq([1, 1, 2])).toEqual([1, 2]);
    expect(byId(items).get('b')?.t).toBe('y');
  });

  it('slugifies, builds initials and hashes deterministically', () => {
    expect(slugify('  Zone West / Pune!! ')).toBe('zone_west_pune');
    expect(initials('Dr. Asha Rao Patil')).toBe('AP');
    expect(initials('Madonna')).toBe('M');
    expect(initials('   ')).toBe('?');
    expect(hashString('abc')).toBe(hashString('abc'));
    expect(hashString('abc')).not.toBe(hashString('abd'));
  });

  it('builds CSV with escaping and optional column labels', () => {
    expect(
      toCsv([
        { a: 1, b: 'x,y' },
        { a: null, b: 'say "hi"' },
      ]),
    ).toBe('a,b\n1,"x,y"\n,"say ""hi"""');
    expect(toCsv([{ a: 1 }], [{ key: 'a', label: 'Alpha' }])).toBe('Alpha\n1');
    expect(toCsv([])).toBe('');
  });

  it('computes WCAG contrast and validates hex', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBe(21);
    expect(contrastRatio('#fff', '#fff')).toBe(1);
    expect(contrastRatio('#1d4ed8', '#ffffff')).toBeGreaterThan(4.5);
    expect(isValidHex('#abc')).toBe(true);
    expect(isValidHex('#abcd')).toBe(false);
  });
});

describe('geo', () => {
  const pune = { lat: 18.5204, lng: 73.8567 };
  const mumbai = { lat: 19.076, lng: 72.8777 };

  it('computes great-circle and path distances', () => {
    expect(distanceM(pune, pune)).toBe(0);
    expect(distanceM(pune, mumbai) / 1000).toBeCloseTo(120, -1);
    expect(pathDistanceKm([pune])).toBe(0);
    expect(pathDistanceKm([pune, mumbai, pune])).toBeCloseTo((2 * distanceM(pune, mumbai)) / 1000, 0);
  });

  it('offsets by metres and rounds to 6 decimals', () => {
    const p = offsetM(pune, 1000, 0);
    expect(distanceM(pune, p)).toBeCloseTo(1000, -1);
    expect(round6(1.23456789)).toBe(1.234568);
  });

  it('builds polygons and tests point containment', () => {
    const poly = polygonAround(pune, 2000, 8, () => 0.5);
    expect(poly).toHaveLength(8);
    expect(pointInPolygon(pune, poly)).toBe(true);
    expect(pointInPolygon(mumbai, poly)).toBe(false);
  });

  it('computes bounds and centroids with sensible defaults', () => {
    expect(boundsOf([])).toBeNull();
    const b = boundsOf([pune])!;
    expect(b.maxLat - b.minLat).toBeCloseTo(0.008);
    expect(centroid([])).toEqual({ lat: 20.5937, lng: 78.9629 });
    expect(centroid([pune, mumbai]).lat).toBeCloseTo((pune.lat + mumbai.lat) / 2, 5);
  });

  it('formats distances in km or miles', () => {
    expect(fmtDistance(null)).toBe('—');
    expect(fmtDistance(250)).toBe('250 m');
    expect(fmtDistance(2500)).toBe('2.5 km');
    expect(fmtDistance(100, 'MI')).toBe('328 ft');
    expect(fmtDistance(3218.68, 'MI')).toBe('2.0 mi');
  });
});

describe('random (deterministic PRNG)', () => {
  it('is reproducible per seed and respects ranges', () => {
    const a = createRng(42);
    const b = createRng(42);
    expect(Array.from({ length: 5 }, () => a.next())).toEqual(Array.from({ length: 5 }, () => b.next()));
    const r = createRng(7);
    for (let i = 0; i < 100; i++) {
      const n = r.int(3, 5);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(5);
      const f = r.float(1, 2);
      expect(f).toBeGreaterThanOrEqual(1);
      expect(f).toBeLessThan(2);
    }
    expect(typeof r.chance(0.5)).toBe('boolean');
    expect(['x', 'y']).toContain(r.pick(['x', 'y']));
    expect(r.pickN([1, 2, 3, 4], 2)).toHaveLength(2);
    expect(r.pickN([1, 2], -1)).toEqual([]);
    expect(r.shuffle([1, 2, 3, 4]).sort()).toEqual([1, 2, 3, 4]);
    expect(r.weighted([['only', 1]] as const)).toBe('only');
    expect(
      r.weighted([
        ['a', 0],
        ['b', 0],
      ] as const),
    ).toBe('a'); // zero total weight → first item
  });
});

describe('terminology and status', () => {
  it('derives plurals and compounds from blueprint terms', () => {
    const t = buildTerminology({ customer: 'Doctor', visit: 'Call', beat: 'Route' });
    expect(t.customers).toBe('Doctors');
    expect(t.visits).toBe('Calls');
    expect(t.beatPlan).toBe('Route Plan');
    expect(t.beatPlans).toBe('Route Plans');
    expect(t.beats).toBe('Routes');
    expect(buildTerminology({ customer: 'Person', customers: 'People' }).customers).toBe('People');
    expect(buildTerminology({})).toEqual(DEFAULT_TERMINOLOGY);
  });

  it('injects terms into templates', () => {
    expect(injectTerms('New {{ term.customer }} added to {{term.beatPlan}} ({{term.nope}})', buildTerminology({ customer: 'Outlet' }))).toBe('New Outlet added to Beat Plan (nope)');
  });

  it('maps statuses to tones and labels', () => {
    expect(statusTone(undefined)).toBe('neutral');
    expect(statusTone('SOMETHING_UNKNOWN')).toBe('neutral');
    expect(statusLabel(null)).toBe('—');
    expect(statusLabel('NOT_TRACKING')).toBe('Not tracking');
    expect(statusLabel('WAITING_FOR_INPUT')).toBe('Waiting for input');
  });
});
