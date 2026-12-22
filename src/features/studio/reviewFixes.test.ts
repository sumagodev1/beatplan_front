/** Phase 6 UI review fixes on the studio side: side-effect shapes, graph layout, permission names, readable codes. */
import { describe, expect, it } from 'vitest';
import { defaultConfig, sideEffectProblems } from './sideEffects';
import { autoLayout } from './WorkflowBuilder';
import { permissionLabel, permissionOptions } from './PermissionPicker';
import { humanize } from '@/features/approvals/labels';

describe('H5: side effects mirror the strict server shapes', () => {
  it('defaults are complete except what the person must type', () => {
    // P9-S3: the template is picked from the organization's templates (no hard-coded default).
    expect(sideEffectProblems('notify', defaultConfig('notify'))).toEqual(['se.err.template']);
    expect(sideEffectProblems('startSla', defaultConfig('startSla'))).toEqual([]);
    expect(sideEffectProblems('createTask', defaultConfig('createTask'))).toEqual(['se.err.title']);
    // webhooks are refused by the server until the endpoint registry (Phase 12)
    expect(sideEffectProblems('webhook', defaultConfig('webhook'))).toEqual(['se.err.webhookUnavailable']);
  });
  it('refuses raw URLs, user ids, unknown keys and out-of-range hours', () => {
    expect(sideEffectProblems('webhook', { url: 'http://169.254.169.254' })).toContain('se.err.extra');
    expect(sideEffectProblems('createTask', { title: 'Check', assignTo: 'u-123' })).toContain('se.err.assignTo');
    expect(sideEffectProblems('startSla', { hours: 0 })).toEqual(['se.err.hours']);
    expect(sideEffectProblems('startSla', { hours: 1.5 })).toEqual(['se.err.hours']);
    expect(sideEffectProblems('webhook', { endpointId: '6f1c1a0e-1b2c-4d5e-8f90-0a1b2c3d4e5f' })).toEqual(['se.err.webhookUnavailable']);
  });
});

describe('H3: top-to-bottom layout', () => {
  it('puts the start state on top and each step lower', () => {
    const pos = autoLayout({
      states: [
        { code: 'DONE', category: 'DONE', labels: { en: 'Done' }, terminal: true },
        { code: 'NEW', category: 'OPEN', labels: { en: 'New' }, initial: true },
        { code: 'REVIEW', category: 'IN_PROGRESS', labels: { en: 'Review' } },
      ],
      transitions: [
        { from: 'NEW', to: 'REVIEW', action: 'submit' },
        { from: 'REVIEW', to: 'DONE', action: 'approve' },
        { from: 'REVIEW', to: 'NEW', action: 'send_back' },
      ],
    });
    expect(pos.NEW.y).toBeLessThan(pos.REVIEW.y);
    expect(pos.REVIEW.y).toBeLessThan(pos.DONE.y);
  });
});

describe('M8 / M9: names instead of codes', () => {
  it('labels generated entity permissions', () => {
    const opts = permissionOptions([{ key: 'asset', label: 'Asset' }], null);
    expect(opts).toHaveLength(6);
    expect(permissionLabel('entity.asset.update', opts)).toBe('Asset: edit records');
    expect(permissionLabel('entity.van.view', [])).toBe('van: view records');
    expect(permissionLabel('custom.key', [])).toBe('custom.key');
  });
  it('humanizes codes as the last fallback', () => {
    expect(humanize('IN_PROGRESS')).toBe('In progress');
    expect(humanize('send_back')).toBe('Send back');
    expect(humanize(null)).toBe('—');
  });
});
