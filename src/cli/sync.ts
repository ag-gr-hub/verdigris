import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { duplicateIds, type VerdigrisStore } from '../core/store.ts';
import type { MergeReport } from '../core/git.ts';
import { describeMaintenance } from './maintain.ts';
import { EXIT } from './errors.ts';

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function describeMerge(m: MergeReport, dryRun: boolean): string[] {
  if (!m.upstream) return [];
  const lines: string[] = [];
  if (!m.ahead && !m.behind) { if (dryRun) lines.push(`In step with ${m.upstream}.`); }
  else if (m.diverged) lines.push(`${dryRun ? 'The store and' : 'Merged'} ${m.upstream} ${dryRun ? 'have diverged' : 'after both changed'}: ${plural(m.ahead, 'local commit')}, ${plural(m.behind, 'upstream commit')}.`);
  else if (m.behind) lines.push(`${dryRun ? 'Would fast-forward' : 'Fast-forwarded'} ${plural(m.behind, 'upstream commit')} from ${m.upstream}.`);
  else if (dryRun) lines.push(`${plural(m.ahead, 'local commit')} ahead of ${m.upstream}; sync would push them.`);
  if (dryRun && m.diverged) lines.push('Sync would merge them, keeping both sides of any conflicting findings or tasks.');
  for (const f of m.unioned) lines.push(`Both sides changed ${f}; kept the lines from each.`);
  return lines;
}

// Sync runs maintenance first, so retention is applied wherever the store is synced.
// Then it commits, brings in the upstream and pushes. Findings and task files that
// changed on both sides keep both sides' lines. Any other file that conflicts stops
// the sync before pushing, with the merge undone and local commits kept.
export async function sync(store: VerdigrisStore, opts: { json?: boolean; dryRun?: boolean } = {}) {
  const { gitCommitAll, gitHasRemote, gitIntegrate, gitPush, gitState } = await import('../core/git.ts');
  const root = store.root;
  const maintenance = store.maintain({ apply: !opts.dryRun });
  if (opts.dryRun) {
    const state = gitState(root);
    const uncommitted = state.repo && !state.clean;
    let merge = state.remote ? gitIntegrate(root, { dryRun: true }) : undefined;
    // Sync commits before it merges, so pending changes count as one more local commit.
    if (merge?.upstream && uncommitted) merge = { ...merge, ahead: merge.ahead + 1, diverged: merge.behind > 0 };
    const result = { dryRun: true, maintenance, uncommitted, remote: state.remote, ...(merge ? { merge } : {}) };
    if (opts.json) { console.log(JSON.stringify(result)); return; }
    console.log(describeMaintenance(maintenance));
    console.log(result.uncommitted ? 'Would commit store changes.' : 'Nothing to commit.');
    if (!merge) console.log(result.remote ? 'Would pull from and push to the remote.' : 'No remote configured.');
    else for (const line of describeMerge(merge, true)) console.log(line);
    return;
  }
  const committed = gitCommitAll(root, 'sync store');
  const remote = gitHasRemote(root);
  const merge = remote ? gitIntegrate(root) : undefined;
  const duplicates = (merge?.unioned ?? []).flatMap((file) => duplicateIds(readFileSync(join(root, file), 'utf8')).map((id) => ({ file, id })));
  const stopped = !!merge?.conflicts.length;
  const pushed = remote && !stopped ? gitPush(root) : false;
  const result = { maintenance, committed, remote, pulled: !!merge?.upstream && !stopped, pushed, ...(merge ? { merge } : {}), duplicates };
  if (stopped) process.exitCode = EXIT.conflict;
  if (opts.json) { console.log(JSON.stringify(result)); return; }
  const tidy = describeMaintenance(maintenance);
  if (tidy !== 'Nothing to tidy.') console.log(tidy);
  console.log(committed ? 'Committed store changes.' : 'Store already clean.');
  if (!remote) { console.log('No remote configured. Skipped pull and push.'); return; }
  if (!merge?.upstream) console.log('Skipped pull. No upstream configured.');
  else if (!stopped) console.log('Pulled from upstream.');
  for (const line of describeMerge(merge!, false)) console.log(line);
  for (const d of duplicates) console.log(`${d.id} now has two versions in ${d.file}. Keep the right one and delete the other line.`);
  if (stopped) {
    console.log(`Stopped before pushing: ${merge!.conflicts.join(', ')} changed on both sides and cannot be merged line by line. The merge was undone and your commits are kept. Resolve it with git in the store, then sync again.`);
    return;
  }
  if (pushed) console.log('Pushed store changes.');
}
