export async function sync(root: string, json = false) {
  const { gitCommitAll, gitHasRemote, gitPull, gitPush } = await import('../core/git.js');
  const result = { committed: gitCommitAll(root, 'sync store'), remote: gitHasRemote(root), pulled: false, pushed: false };
  if (result.remote) {
    result.pulled = gitPull(root);
    result.pushed = gitPush(root);
  }
  if (json) { console.log(JSON.stringify(result)); return; }
  console.log(result.committed ? 'Committed store changes.' : 'Store already clean.');
  if (!result.remote) { console.log('No remote configured. Skipped pull and push.'); return; }
  console.log(result.pulled ? 'Pulled from upstream.' : 'Skipped pull. No upstream configured.');
  if (result.pushed) console.log('Pushed store changes.');
}
