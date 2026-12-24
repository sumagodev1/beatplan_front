import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { apiConfig } from '@/api';
import { sampleOnly } from './sampleOnly';

afterEach(() => {
  apiConfig.mode = 'mock';
});

describe('sampleOnly', () => {
  it('mock mode: loads and renders the sample part', async () => {
    const Part = sampleOnly(async () => ({ default: ({ n }: { n: number }) => <p>sample {n}</p> }));
    render(<Part n={3} />);
    expect(await screen.findByText('sample 3')).toBeTruthy();
  });
  it('live mode: renders nothing and never loads the module', () => {
    apiConfig.mode = 'live';
    const load = vi.fn(async () => ({ default: () => <p>sample</p> }));
    const Part = sampleOnly(load);
    const { container } = render(<Part />);
    expect(container.innerHTML).toBe('');
    expect(load).not.toHaveBeenCalled();
  });
});
