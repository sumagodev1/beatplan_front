import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { DEFAULT_POLICIES, POLICY_FIELDS, countOverrides, getAt, mergePolicy, resolvePolicy, setAt, unsetAt } from './policy';
import { smallOrg } from '@/test/fixtures';

describe('policy path helpers', () => {
  it('gets, sets and unsets nested values', () => {
    const o: Record<string, unknown> = {};
    setAt(o, 'gps.mode', 'LIVE');
    setAt(o, 'gps.liveSeconds', 60);
    expect(getAt(o, 'gps.mode')).toBe('LIVE');
    expect(getAt(o, 'gps.missing')).toBeUndefined();
    expect(getAt(undefined, 'gps.mode')).toBeUndefined();
    unsetAt(o, 'gps.mode');
    expect(o).toEqual({ gps: { liveSeconds: 60 } });
    unsetAt(o, 'nothing.here');
    expect(o).toEqual({ gps: { liveSeconds: 60 } });
  });

  it('counts overrides per field', () => {
    expect(countOverrides(undefined)).toBe(0);
    expect(countOverrides({ gps: { mode: 'LIVE', liveSeconds: 30 }, visit: { radiusM: 100 } })).toBe(3);
  });

  it('every policy field path exists in the defaults', () => {
    for (const f of POLICY_FIELDS) expect(getAt(DEFAULT_POLICIES, f.path), f.path).not.toBeUndefined();
  });
});

describe('policy cascade Org → Role → Employee', () => {
  it('merges overrides in order without mutating the base', () => {
    const merged = mergePolicy(DEFAULT_POLICIES, { gps: { mode: 'LIVE' } }, undefined, { gps: { liveSeconds: 30 } });
    expect(merged.gps.mode).toBe('LIVE');
    expect(merged.gps.liveSeconds).toBe(30);
    expect(merged.gps.periodicMinutes).toBe(DEFAULT_POLICIES.gps.periodicMinutes);
    expect(DEFAULT_POLICIES.gps.mode).toBe('PERIODIC');
  });

  it('accepts an immer draft as base', () => {
    const out = produce({ p: DEFAULT_POLICIES }, (d) => {
      const m = mergePolicy(d.p, { visit: { radiusM: 99 } });
      expect(m.visit.radiusM).toBe(99);
    });
    expect(out.p.visit.radiusM).toBe(DEFAULT_POLICIES.visit.radiusM);
  });

  it('resolves effective values with their source', () => {
    const { ws, people } = smallOrg();
    // Org default
    ws.policies = structuredClone(DEFAULT_POLICIES);
    let r = resolvePolicy(ws, people.exec1.id);
    expect(r.effective.visit.radiusM).toBe(200);
    expect(r.sources['visit.radiusM']).toEqual({ source: 'ORG', label: 'Org default' });

    // Role override wins over org default.
    const execRole = ws.roles.find((x) => x.id === 'role_t4')!;
    execRole.policyOverride = { gps: { mode: 'LIVE', liveSeconds: 120 } };
    r = resolvePolicy(ws, people.exec1.id);
    expect(r.effective.gps.mode).toBe('LIVE');
    expect(r.sources['gps.mode']).toEqual({ source: 'ROLE', label: `Role: ${execRole.name}` });

    // Employee override wins over role.
    people.exec1.policyOverride = { gps: { mode: 'CHECKIN_ONLY' } };
    r = resolvePolicy(ws, people.exec1.id);
    expect(r.effective.gps.mode).toBe('CHECKIN_ONLY');
    expect(r.effective.gps.liveSeconds).toBe(120);
    expect(r.sources['gps.mode'].source).toBe('EMPLOYEE');
    expect(r.sources['gps.liveSeconds'].source).toBe('ROLE');

    // Someone else is unaffected.
    expect(resolvePolicy(ws, people.am.id).effective.gps.mode).toBe(ws.policies.gps.mode);
  });
});
