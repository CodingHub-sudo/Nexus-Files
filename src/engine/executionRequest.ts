import type { DesktopExecuteResult } from '../types';

export const EXECUTION_CANCELLED_MESSAGE = 'Execution cancelled. No files were changed.';

/** Confirmation refusal is a normal result and must never enter the executor. */
export async function executeWithConfirmation(
  dryRun: boolean,
  confirm: () => Promise<boolean>,
  execute: () => Promise<string>,
): Promise<DesktopExecuteResult> {
  if (!dryRun && !await confirm()) {
    return { cancelled: true, changed: false, message: EXECUTION_CANCELLED_MESSAGE };
  }
  return { cancelled: false, manifestPath: await execute() };
}
