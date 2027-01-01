/** One figure, one colour: the targets page takes the colour limits of the KPI, as the dashboard does (D.2); a target just missed never looks reached. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { kpiListSchema } from '@/features/insights/answerSchemas';
import { invalidateStudio } from '@/features/studio/hooks';

const kpis = vi.hoisted(() => vi.fn());
vi.mock('@/features/insights/api', async (orig) => {
  const real = await orig<typeof import('@/features/insights/api')>();
  return { ...real, insightsApi: { ...real.insightsApi, kpis } };
});
const { AchievementBadge, usePlanFormat } = await import('./ui');

beforeEach(() => void kpis.mockReset());
afterEach(() => {
  cleanup();
  invalidateStudio();
});

describe('AchievementBadge', () => {
  it('takes the limits and the direction from the KPIs of the server', async () => {
    kpis.mockResolvedValue([
      { code: 'target_achievement_pct', direction: 'UP', thresholds: { good: 90, warn: 50 } },
      { code: 'missed_visits', direction: 'DOWN', thresholds: null },
    ]);
    render(
      <>
        <AchievementBadge pct={92} testId="up" />
        <AchievementBadge pct={92} kpiKey="missed_visits" testId="down" />
        <AchievementBadge pct={160} kpiKey="missed_visits" testId="over" />
        <AchievementBadge pct={105} kpiKey="missed_visits" testId="missed" />
      </>,
    );
    await waitFor(() => expect(screen.getByTestId('up')).toHaveAttribute('data-tone', 'green'));
    expect(screen.getByTestId('down')).toHaveAttribute('data-tone', 'green');
    expect(screen.getByTestId('over')).toHaveAttribute('data-tone', 'red');
    // the limit 90 would count as 110, but above 100 an allowed maximum is missed (P11-B220)
    expect(screen.getByTestId('missed')).toHaveAttribute('data-tone', 'amber');
    expect(kpis).toHaveBeenCalledTimes(1);
  });
  it('one odd entry of the list is left out, the limits of the others count', () => {
    const good = { code: 'target_achievement_pct', direction: 'UP', thresholds: { good: 90, warn: 50 }, label: 'x' };
    expect(kpiListSchema.parse({ items: [{ code: 'odd', direction: 'SIDEWAYS', thresholds: null }, good, null, { ...good, code: 'half', thresholds: { good: 1 } }] }).items).toEqual([good]);
  });
  it('the numbers of today (100 / 75) when the server sends none', async () => {
    kpis.mockRejectedValue(new Error('no'));
    render(<AchievementBadge pct={92} testId="up" />);
    await waitFor(() => expect(kpis).toHaveBeenCalled());
    expect(screen.getByTestId('up')).toHaveAttribute('data-tone', 'amber');
  });
});

describe('target and actual of one row', () => {
  it('an actual just over the target never reads like the target (missed where lower is better)', () => {
    const { result } = renderHook(() => usePlanFormat());
    const k = { target: 120, actual: 120.004, gap: -0.004 };
    const f = (part: 'target' | 'actual' | 'gap') => result.current.figure(k, part, 'COUNT');
    expect([f('actual'), f('target'), f('gap')]).toEqual(['120.01', '120', '-0.01']);
    expect(result.current.figure({ target: 120, actual: 130.5, gap: -10.5 }, 'actual', 'COUNT')).toBe('130.5');
  });
});
