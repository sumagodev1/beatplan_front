/** Review H1: the live "Position in the hierarchy" panel shows each position's path once (inclusive breadcrumb). */
import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { tenantAuth } from '@/auth';
import { positionPath } from '@/features/hierarchy/engine';
import { LivePositionPanel } from './Profile';

const me = (hierarchy: unknown) =>
  ({
    user: { id: 'u', name: 'U' },
    tenant: { id: 't', name: 'T', orgCode: 'DEMO', status: 'ACTIVE' },
    channels: ['WEB'],
    roles: [{ key: 'ORG_ADMIN', name: 'Org admin' }],
    permissions: [],
    dataScope: 'ORG',
    authzVersion: 1,
    hierarchy,
  }) as never;

afterEach(() => tenantAuth.store.setState({ status: 'anonymous', user: null }));

describe('position path', () => {
  it('appends the node only when the breadcrumb does not already end with it', () => {
    const crumbs = [
      { id: 'w', name: 'West' },
      { id: 'p', name: 'Pune' },
    ];
    expect(positionPath({ nodeId: 'p', nodeName: 'Pune', breadcrumb: crumbs })).toEqual(['West', 'Pune']);
    expect(positionPath({ nodeId: 'p', nodeName: 'Pune', breadcrumb: crumbs.slice(0, 1) })).toEqual(['West', 'Pune']);
    expect(positionPath({ nodeId: 'p', nodeName: 'Pune', breadcrumb: [] })).toEqual(['Pune']);
  });

  it('the profile panel shows the server path (inclusive breadcrumb) without repeating the node', () => {
    tenantAuth.store.setState({
      status: 'authenticated',
      user: me({
        reporting: { nodeId: 'p', nodeName: 'Pune', nodeCode: 'PUN', levelLabel: { en: 'Area' }, breadcrumb: [{ id: 'w', name: 'West', levelLabel: { en: 'Region' } }, { id: 'p', name: 'Pune', levelLabel: { en: 'Area' } }] },
        territory: null,
      }),
    });
    render(<LivePositionPanel />);
    expect(screen.getByTestId('profile-reporting').textContent).toBe('West › Pune');
  });
});
