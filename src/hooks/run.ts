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
    const words: string[] = typeof prompt === 'string' ? prompt.match(/[\p{L}\p{N}_-]{3,}/gu) ?? [] : [];
    const keywords = [...new Set(words.map(w => w.toLowerCase()).filter(w => !['the','this','that','with','from','what','how','can','please','and','for','are','our','does','you'].includes(w)))].slice(0, 6);
    if (event === 'prompt' && !keywords.length) return;
    const store = await loadStore();
    const name = typeof cwd === 'string' ? basename(cwd) : '';
    const project = store.listProjects().includes(name) ? name : undefined;
    let context: string;
    if (event === 'session-start') {
      context = store.startSession(project).prior?.summary ?? '';
    } else {
      const snippets = new Map<string, string>();
      for (const keyword of keywords) {
        for (const hit of store.search(keyword, { project, limit: 3 })) {
          snippets.set(hit.id, hit.project + ': ' + hit.snippet.slice(0, 350));
        }
        if (snippets.size >= 4) break;
      }
      context = [...snippets.values()].slice(0, 4).join('\n');
    }
    if (context.trim()) console.log(JSON.stringify({ hookSpecificOutput: {
      hookEventName: event === 'prompt' ? 'UserPromptSubmit' : 'SessionStart',
      additionalContext: context.slice(0, 1500)
    }}));
  } catch {
    // Hook failures must not interrupt the host.
  }
}
