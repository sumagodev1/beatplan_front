/** P11-C78: the status filter of the visits offers every state a visit can be in, also those of an older workflow version. */
import { describe, expect, it } from 'vitest';
import { visitStatusOptions } from './Visits';

describe('choices of the visit status filter', () => {
  it('keeps the order of the server and names each code once', () => {
    const planned = { value: 'OPEN', label: 'Planned' };
    const done = { value: 'COMPLETED', label: 'Completed' };
    expect(visitStatusOptions([planned, done, { value: 'OPEN', label: 'To do' }])).toEqual([planned, done]);
  });

  it('an older state with a name of its own keeps it; one with the same name says that it is older', () => {
    const states = [
      { value: 'COMPLETED', label: 'Completed' },
      { value: 'WAITING', label: 'Waiting for the customer' },
      { value: 'FINISHED', label: 'Completed' },
    ];
    expect(visitStatusOptions(states).map((s) => s.label)).toEqual(['Completed', 'Waiting for the customer', 'Completed (earlier workflow)']);
  });
});
