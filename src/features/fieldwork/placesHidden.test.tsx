/** B6d (P11-B173, P11-B179): what a viewer reads when the server left places out or gave a distance only roughly. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FormRenderer } from '@/features/forms/FormRenderer';
import { distanceText } from './visitsText';
import { PlacesHidden } from './PlacesHidden';

const meters = (m: number | null) => (m === null ? '—' : `${m} m`);
const schema = { key: 'spot', version: 1, title: { en: 'Spot' }, fields: [{ key: 'place', type: 'geo', label: { en: 'Place' } }] } as never;
const show = (values: Record<string, unknown>, placesHidden?: boolean) => render(<FormRenderer schema={schema} values={values} onChange={vi.fn()} reviewMode placesHidden={placesHidden} idPrefix="t" />);

describe('hidden places', () => {
  it('a distance: exact, about, more than; "more than" wins', () => {
    expect(distanceText({ checkInDistanceM: 137 }, meters)).toBe('137 m');
    expect(distanceText({ checkInDistanceM: 200, checkInDistanceRounded: true }, meters)).toBe('about 200 m');
    expect(distanceText({ checkInDistanceM: 1000, checkInDistanceRounded: true, checkInDistanceOver: true }, meters)).toBe('more than 1000 m');
  });
  it('says it in one sentence', () => {
    render(<PlacesHidden />);
    expect(screen.getByTestId('places-hidden').textContent).toContain('You can’t see the exact places here.');
  });
  it('an empty place of a record with hidden places says so; without the mark, and with a value, it is shown as before', () => {
    const hidden = show({}, true);
    expect(screen.getByTestId('field-place').textContent).toBe('Not filled in, or not shown to you');
    hidden.unmount();
    const plain = show({});
    expect(screen.queryByText('Not filled in, or not shown to you')).toBeNull();
    plain.unmount();
    show({ place: { lat: 18.5, lng: 73.8 } }, true);
    expect(screen.queryByText('Not filled in, or not shown to you')).toBeNull();
  });
});
