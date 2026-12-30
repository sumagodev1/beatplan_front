import { describe, expect, it } from 'vitest';
import { openingLayers } from './MapPage';

const only =
  (...keys: string[]) =>
  (k: string) =>
    keys.includes(k);
const on = () => true;

describe('the layers the map opens with (review of the map guide)', () => {
  it('the usual ones when the person may see any of them; the server names the others as not shown', () => {
    expect(openingLayers(only('customer.record.view'), on)).toEqual(['customers', 'visits_completed', 'visits_pending']);
  });

  it('without any usual one: every layer the person may see, by key and module', () => {
    expect(openingLayers(only('territory.node.view'), on)).toEqual(['territories']);
    expect(openingLayers(only('geofence.record.view', 'beat.record.view'), on)).toEqual(['beats', 'geofences']);
    expect(openingLayers(only('beat.record.view', 'territory.node.view'), (m) => m !== 'beat_planning')).toEqual(['territories']);
    // the key without its module counts as nothing open
    expect(openingLayers(only('customer.record.view', 'geofence.record.view'), (m) => m !== 'customers')).toEqual(['geofences']);
  });

  it('nothing open at all: the usual ones, so the page says that nothing is open to the person', () => {
    expect(openingLayers(only('gps.live.view'), on)).toEqual(['customers', 'visits_completed', 'visits_pending']);
  });
});
