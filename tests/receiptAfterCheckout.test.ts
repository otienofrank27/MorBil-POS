import { describe, expect, it, vi } from 'vitest';
import { safelyPrintCompletedSale } from '../src/features/pos/receiptAfterCheckout';

describe('receipt printing after checkout', () => {
  it('converts printer exceptions to a retryable receipt error instead of rejecting checkout', async () => {
    const print = vi.fn().mockRejectedValue(new Error('Printer is offline'));

    await expect(safelyPrintCompletedSale(print)).resolves.toEqual({
      ok: false,
      error: 'Printer is offline',
    });
  });
});
