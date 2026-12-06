import type { Store } from '../core/types.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export async function loadStore(): Promise<Store> {
  const { openStore } = await import('../core/store.js');
  return openStore();
}

export function summary(store: Store, project: string): string {
  if (!store.listProjects().includes(project)) throw new Error('Unknown project: ' + project);
  return readFileSync(join(store.root, project, 'summary.md'), 'utf8');
}

export const findingTypes = ['decision', 'pitfall', 'pattern', 'bug', 'workaround', 'context'] as const;
