export async function loadStore() {
  const { openStore } = await import('../core/store.js');
  return openStore();
}

export const findingTypes = ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context'] as const;
