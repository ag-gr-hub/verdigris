import { topKeywords } from './keywords.js';
import { basename } from 'node:path';
import { loadStore } from '../cli/store.js';

export async function runHook(event: string) {
  if (event === 'stop') return;
  if (!['prompt', 'session-start'].includes(event)) throw new Error('Unknown hook');
  try {
    process.stdin.setEncoding('utf8');
    let input = '';
    for await (const chunk of process.stdin) {
      input += chunk;
      if (input.length > 262144) return;
    }
    const { cwd, prompt } = JSON.parse(input);
    const keywords = topKeywords(prompt);
    if (event === 'prompt' && !keywords.length) return;
    const store = await loadStore();
    const name = typeof cwd === 'string' ? basename(cwd) : '';
    const project = store.listProjects().includes(name) ? name : undefined;
    let context: string;
    if (event === 'session-start') {
      context = store.lastSession(project)?.summary ?? '';
    } else {
      // Core joins these terms with OR when building its FTS expression.
      const hits = store.search(keywords.join(' '), { project, limit: 8 })
        .sort((a, b) => b.score - a.score);
      const cutoff = Math.max(0.0000005, (hits[0]?.score ?? 0) / 5);
      context = hits.filter(hit => hit.score >= cutoff).slice(0, 4)
        .map(hit => hit.project + ': ' + hit.snippet.slice(0, 350)).join('\n');
    }
    if (context.trim()) console.log(JSON.stringify({ hookSpecificOutput: {
      hookEventName: event === 'prompt' ? 'UserPromptSubmit' : 'SessionStart',
      additionalContext: context.slice(0, 1500)
    }}));
  } catch {
    // Hook failures must not interrupt the host.
  }
}
