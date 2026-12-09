import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertNoUserErrors } from '../scripts/src/user-errors.js';

describe('assertNoUserErrors', () => {
  it('does nothing without user errors', () => {
    assert.doesNotThrow(() => assertNoUserErrors('Saving', []));
  });

  it('lists every error with its field path and code', () => {
    assert.throws(
      () =>
        assertNoUserErrors('Saving product "cup"', [
          { field: ['input', 'variants', '0', 'price'], message: 'is invalid', code: 'INVALID' },
          { field: null, message: 'Something failed' },
        ]),
      { message: 'Saving product "cup" failed: input.variants.0.price: is invalid (INVALID); : Something failed' },
    );
  });
});
