import { describe, expect, it } from 'vitest';
import { lazy } from 'react';
import { render, screen } from '@testing-library/react';
import { Screen } from './Screen';

describe('Screen (lazy route wrapper)', () => {
  it('shows the skeleton while the chunk loads, then the screen, and sets the title', async () => {
    let resolve!: (m: { default: () => React.JSX.Element }) => void;
    const Lazy = lazy(() => new Promise<{ default: () => React.JSX.Element }>((r) => (resolve = r)));
    render(<Screen Component={Lazy} title="Employees" suffix="Org Admin" />);
    expect(screen.getByRole('status', { name: 'Loading screen' })).toBeInTheDocument();
    expect(document.title).toBe('Employees · Org Admin');
    resolve({ default: () => <h1>Employees</h1> });
    expect(await screen.findByRole('heading', { name: 'Employees' })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading screen' })).not.toBeInTheDocument();
  });
});
