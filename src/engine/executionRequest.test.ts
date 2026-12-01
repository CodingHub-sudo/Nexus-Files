import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { executeWithConfirmation } from './executionRequest';

describe('execution confirmation boundary', () => {
  it('declining live confirmation never invokes filesystem execution', async () => {
    let executed = false;
    const result = await executeWithConfirmation(false, async () => false, async () => {
      executed = true;
      throw new Error('Execution must not run');
    });
    assert.equal(executed, false);
    assert.deepEqual(result, { cancelled: true, changed: false, message: 'Execution cancelled. No files were changed.' });
  });

  it('approved execution returns its recovery manifest', async () => {
    let confirmations = 0;
    const result = await executeWithConfirmation(false, async () => { confirmations++; return true; }, async () => 'undo.json');
    assert.equal(confirmations, 1);
    assert.deepEqual(result, { cancelled: false, manifestPath: 'undo.json' });
  });

  it('dry run bypasses live confirmation and returns an empty manifest', async () => {
    const result = await executeWithConfirmation(true, async () => { throw new Error('Unexpected confirmation'); }, async () => '');
    assert.deepEqual(result, { cancelled: false, manifestPath: '' });
  });

  it('preserves real execution failures as errors', async () => {
    const failure = new Error('destination unavailable');
    await assert.rejects(executeWithConfirmation(false, async () => true, async () => { throw failure; }), error => error === failure);
  });
});
