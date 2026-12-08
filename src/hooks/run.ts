import { keywordRoot, topKeywords } from './keywords.ts';
import { win32 } from 'node:path';
import { loadStore } from '../cli/store.ts';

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
    const { cwd, prompt, hook_event_name: hostEvent } = JSON.parse(input);
    const store = await loadStore();
    let config = { hook: { scoreFloor: 0.05, maxResults: 4 }, keywords: { stop: [] as string[], minLength: 3 } };
    try { config = store.config(); } catch { /* a broken config file keeps the defaults */ }
    const keywords = topKeywords(prompt, config.keywords);
    if (event === 'prompt' && !keywords.length) return;
    const name = typeof cwd === 'string' ? win32.basename(cwd) : '';
    const project = store.listProjects().includes(name) ? name : undefined;
    let context: string;
    if (event === 'session-start') {
      if (!project) return;
      // Pinned findings are standing truths for the project; the last summary follows.
      const truths = store.getFindings(project).filter((f) => f.pinned && f.status === 'active').map((f) => '- ' + f.text);
      const last = store.lastSession(project)?.summary ?? '';
      context = [truths.length ? 'Pinned truths:\n' + truths.join('\n') : '', last].filter(Boolean).join('\n\n');
    } else {
      // Core joins these terms with OR when building its FTS expression. Expansion is
      // off: the overlap check below wants the prompt's own words.
      const roots = new Set(keywords.map(keywordRoot));
      const candidates = store.search(keywords.join(' '), { project, limit: 24, expand: false }).map(hit => {
        const words = new Set((hit.snippet.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).map(keywordRoot));
        const overlap = [...roots].filter(root => words.has(root)).length;
        return { hit, overlap };
      }).sort((a, b) => b.overlap - a.overlap || b.hit.score - a.hit.score);
      const best = candidates[0];
      const minimum = roots.size >= 3 ? 2 : 1;
      if (!best || best.overlap < minimum) return;
      const cutoff = Math.max(config.hook.scoreFloor, best.hit.score * 0.65);
      if (best.hit.score < config.hook.scoreFloor) return;
      context = candidates.filter(({ hit, overlap }) => overlap === best.overlap && hit.score >= cutoff)
        .map(candidate => candidate.hit).slice(0, config.hook.maxResults)
        .map(hit => hit.project + ': ' + hit.snippet.slice(0, 350)).join('\n');
    }
    if (context.trim()) console.log(JSON.stringify({ hookSpecificOutput: {
      // Hosts name these events differently (BeforeAgent, for one); answer in the host's own name.
      hookEventName: typeof hostEvent === 'string' && /^[A-Za-z]{1,40}$/.test(hostEvent) ? hostEvent : event === 'prompt' ? 'UserPromptSubmit' : 'SessionStart',
      additionalContext: context.slice(0, 1500)
    }}));
  } catch {
    // Hook failures must not interrupt the host.
  }
}
