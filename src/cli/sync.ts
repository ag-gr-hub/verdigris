import type { VerdigrisStore } from '../core/store.ts';
import { describeMaintenance } from './maintain.ts';

// Sync runs maintenance first, so retention is applied wherever the store is synced.
export async function sync(store: VerdigrisStore, opts: { json?: boolean; dryRun?: boolean } = {}) {
  const { gitCommitAll, gitHasRemote, gitPull, gitPush, gitState } = await import('../core/git.ts');
  const root = store.root;
  const maintenance = store.maintain({ apply: !opts.dryRun });
  if (opts.dryRun) {
    const state = gitState(root);
    const result = { dryRun: true, maintenance, uncommitted: state.repo && !state.clean, remote: state.remote };
    if (opts.json) { console.log(JSON.stringify(result)); return; }
    console.log(describeMaintenance(maintenance));
    console.log(result.uncommitted ? 'Would commit store changes.' : 'Nothing to commit.');
    console.log(result.remote ? 'Would pull from and push to the remote.' : 'No remote configured.');
    return;
  }
  const result = { maintenance, committed: gitCommitAll(root, 'sync store'), remote: gitHasRemote(root), pulled: false, pushed: false };
  if (result.remote) {
    result.pulled = gitPull(root);
    result.pushed = gitPush(root);
  }
  if (opts.json) { console.log(JSON.stringify(result)); return; }
  const tidy = describeMaintenance(maintenance);
  if (tidy !== 'Nothing to tidy.') console.log(tidy);
  console.log(result.committed ? 'Committed store changes.' : 'Store already clean.');
  if (!result.remote) { console.log('No remote configured. Skipped pull and push.'); return; }
  console.log(result.pulled ? 'Pulled from upstream.' : 'Skipped pull. No upstream configured.');
  if (result.pushed) console.log('Pushed store changes.');
}
