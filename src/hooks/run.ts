import { keywordRoot, topKeywords } from './keywords.js';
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
      if (!project) return;
      context = store.lastSession(project)?.summary ?? '';
    } else {
      // Core joins these terms with OR when building its FTS expression.
      const roots = new Set(keywords.map(keywordRoot));
      const candidates = store.search(keywords.join(' '), { project, limit: 24 }).map(hit => {
        const words = new Set((hit.snippet.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).map(keywordRoot));
        const overlap = [...roots].filter(root => words.has(root)).length;
        return { hit, overlap };
      }).sort((a, b) => b.overlap - a.overlap || b.hit.score - a.hit.score);
      const best = candidates[0];
      const minimum = roots.size >= 3 ? 2 : 1;
      if (!best || best.overlap < minimum) return;
      const cutoff = Math.max(0.05, best.hit.score * 0.65);
      context = candidates.filter(({ hit, overlap }) => overlap === best.overlap && hit.score >= cutoff)
        .map(candidate => candidate.hit).slice(0, 4)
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
