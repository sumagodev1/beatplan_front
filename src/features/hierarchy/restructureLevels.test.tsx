/** Insert a level: with another upper level chosen, the groups hold the nodes below the new one (review W1). */
import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const nd = (id: string, levelId: string, parentId: string | null) => ({ id, treeKey: 'T', levelId, parentId, code: id, name: `Node ${id}`, labels: {}, status: 'ACTIVE', childCount: 0, assignmentCount: 0, version: 1, metadata: {}, hasBoundary: false });
const NODES = [nd('zone1', 'L1', null), nd('area1', 'L2', 'zone1'), nd('beat1', 'L3', 'area1')];
const m = vi.hoisted(() => ({ nodes: vi.fn() }));
vi.mock('./api', () => ({ hierarchyApi: { nodes: m.nodes } }));
vi.mock('./hooks', async (o) => {
  const real = await o<object>();
  const lv = (id: string, o: number) => ({ id, treeKey: 'T', key: id, levelOrder: o, position: o, labels: { en: id }, active: true, version: 1, nodeCount: 1, userCount: 0 });
  const trees = { data: [{ key: 'T', labels: { en: 'T' } }], error: null, loading: false, reload: () => undefined };
  const levels = { data: [lv('L1', 1), lv('L2', 2), lv('L3', 3)], error: null, loading: false, reload: () => undefined };
  return { ...real, useHierarchyPerms: () => ({ view: true, restructure: true, restructureHeld: true }), useTrees: () => trees, useLevels: () => levels };
});
import { RestructureWizard } from './RestructureWizard';

it('the upper level is chosen, then another one: the groups hold the nodes of the level below the new one', async () => {
  m.nodes.mockImplementation((_t: string, q: { levelId: string }) => new Promise((r) => setTimeout(() => r({ rows: NODES.filter((n) => n.levelId === q.levelId), hasMore: false }), 20)));
  render(<MemoryRouter><RestructureWizard /></MemoryRouter>);
  fireEvent.click(await screen.findByTestId('op-INSERT_MIDDLE_LEVEL'));
  const pick = async (id: string) => {
    fireEvent.change(document.querySelector('#rs-above')!, { target: { value: id } });
    await act(() => new Promise((r) => setTimeout(r, 120)));
  };
  await pick('L1');
  const first = screen.getAllByTestId('rs-group').map((g) => g.textContent).join('|');
  await pick('L2');
  const second = screen.getAllByTestId('rs-group').map((g) => g.textContent).join('|');
  expect(first).toContain('Node area1');
  expect(second).toContain('Node beat1');
});
