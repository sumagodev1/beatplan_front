import { describe, expect, it } from 'vitest';
import { labelIn, optionSource, staticOptions, testLogic, walkFields, type Field } from './engine';

describe('form helpers', () => {
  it('tests conditions: absent is true, broken is false', () => {
    expect(testLogic(null, {})).toBe(true);
    expect(testLogic({ '>': [{ var: 'a' }, 1] }, { a: 2 })).toBe(true);
    expect(testLogic({ nope: [1] }, {})).toBe(false);
  });
  it('walks repeat children and resolves option sources', () => {
    const fields: Field[] = [
      { key: 'a', type: 'dropdown', options: 'master:x' },
      { key: 'r', type: 'repeat', fields: [{ key: 'c', type: 'lookup', lookup: { entity: 'asset' } }] },
      { key: 'm', type: 'lookup', lookup: { master: 'cat' } },
      { key: 's', type: 'radio', options: [{ value: 'y' }] },
    ];
    const seen: string[] = [];
    walkFields(fields, (f, p) => seen.push(p ? `${p.key}.${f.key}` : f.key));
    expect(seen).toEqual(['a', 'r', 'r.c', 'm', 's']);
    expect(fields.map(optionSource)).toEqual(['master:x', null, 'master:cat', null]);
    expect(optionSource(fields[1].fields![0])).toBe('entity:asset');
    expect(staticOptions(fields[3])).toEqual([{ value: 'y' }]);
    expect(labelIn({ en: 'A', hi: 'अ' }, 'hi')).toBe('अ');
    expect(labelIn({ en: 'A' }, 'mr')).toBe('A');
    expect(labelIn(undefined, 'en', 'k')).toBe('k');
  });
});
