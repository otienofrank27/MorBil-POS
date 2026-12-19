export async function safelyPrintCompletedSale(
  print: () => Promise<{ ok: boolean; error?: string; warning?: string }>
): Promise<{ ok: boolean; error?: string; warning?: string }> {
  try {
    return await print();
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Receipt printing failed.',
    };
  }
}
