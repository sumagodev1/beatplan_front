/**
 * Shared conformance fixtures (PHASE6_CONTRACT §0, §11.1): the files of beatplan_back/packages/form-engine/fixtures,
 * vendored by `npm run gen:api`, run through the engine the screens use. The same files run in the backend and the
 * mobile app.
 */
import { describe, expect, it } from 'vitest';
import { runFixture, type Fixture } from './engine';

const files = import.meta.glob<Fixture[]>('../../generated/form-engine/fixtures/*.json', { eager: true, import: 'default' });

describe('form engine conformance fixtures', () => {
  it('the vendored fixtures are present', () => expect(Object.keys(files).length).toBeGreaterThan(0));
  for (const [file, cases] of Object.entries(files)) {
    describe(file.split('/').pop()!, () => {
      for (const fx of cases) it(fx.name, () => expect(runFixture(fx)).toEqual([]));
    });
  }
});
