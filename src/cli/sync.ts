export async function sync(root: string) {
  const { gitCommitAll, gitHasRemote, gitPull, gitPush } = await import('../core/git.js');
  console.log(gitCommitAll(root, 'sync store') ? 'Committed store changes.' : 'Store already clean.');
  if (!gitHasRemote(root)) {
    console.log('No remote configured. Skipped pull and push.');
    return;
  }
  console.log(gitPull(root) ? 'Pulled from upstream.' : 'Skipped pull. No upstream configured.');
  if (gitPush(root)) console.log('Pushed store changes.');
}
