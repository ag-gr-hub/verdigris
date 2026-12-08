import { keywordRoot, topKeywords } from './keywords.ts';
import { win32, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { openSync, closeSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { realpathSync } from 'node:fs';
import { repoTop } from '../core/links.ts';
import type { Finding } from '../core/types.ts';

// "files changed since abc1234: a.ts, b.ts; deleted: c.ts", for a finding whose linked
// files moved on. The paths are relative to the repository.
function staleNote(s: { commit: string; changed: string[]; deleted: string[] }): string {
  const parts = [s.changed.length ? `changed since ${s.commit.slice(0, 7)}: ${s.changed.join(', ')}` : '', s.deleted.length ? `deleted since ${s.commit.slice(0, 7)}: ${s.deleted.join(', ')}` : ''];
  return ' [may be out of date; linked files ' + parts.filter(Boolean).join('; ') + ']';
}
import { loadStore } from '../cli/store.ts';

// Asked once per host session: a marker file in the temporary folder records that the
// reminder was given, so the agent is not stopped at the end of every turn.
function firstReminder(root: string, hostSession: string): boolean {
  const dir = join(tmpdir(), 'verdigris-stop');
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const name = createHash('sha256').update(root + '\0' + hostSession).digest('hex').slice(0, 32);
    closeSync(openSync(join(dir, name), 'wx', 0o600));
    return true;
  } catch {
    return false;
  }
}

export async function runHook(event: string) {
  if (!['prompt', 'session-start', 'stop'].includes(event)) throw new Error('Unknown hook');
  try {
    process.stdin.setEncoding('utf8');
    let input = '';
    for await (const chunk of process.stdin) {
      input += chunk;
      if (input.length > 262144) return;
    }
    const { cwd, prompt, hook_event_name: hostEvent, session_id: hostSession, stop_hook_active: again } = JSON.parse(input);
    const store = await loadStore();
    if (event === 'stop') {
      // Asks the agent, once, to hand over what it learned as suggestions for review. The
      // agent decides what to suggest; nothing is recorded here.
      const name = typeof cwd === 'string' ? win32.basename(cwd) : '';
      if (again === true || typeof hostSession !== 'string' || !hostSession) return;
      if (!store.listProjects().includes(name) || !firstReminder(store.root, hostSession)) return;
      console.log(JSON.stringify({
        decision: 'block',
        reason: `Before finishing: if this session produced findings worth keeping in the "${name}" project (decisions, pitfalls, patterns or bugs that are not recorded yet), call the verdigris suggest_findings tool with them, one self-contained sentence each. They wait for the user's approval. If there is nothing new, finish without calling it.`,
      }));
      return;
    }
    let config = { hook: { scoreFloor: 0.05, maxResults: 4 }, keywords: { stop: [] as string[], minLength: 3 } };
    try { config = store.config(); } catch { /* a broken config file keeps the defaults */ }
    const keywords = topKeywords(prompt, config.keywords);
    if (event === 'prompt' && !keywords.length) return;
    const name = typeof cwd === 'string' ? win32.basename(cwd) : '';
    const project = store.listProjects().includes(name) ? name : undefined;
    let context: string;
    if (event === 'session-start') {
      if (!project) return;
      // A project opened at the top of its Git work tree learns where its repository is, so
      // linked findings can be checked. Only when none is known: an explicit choice stands.
      try {
        if (!store.repoFor(project)) {
          const top = repoTop(cwd);
          if (top && relative(top, realpathSync.native(cwd)) === '') store.setRepo(project, top);
        }
      } catch { /* checking links is optional */ }
      // Pinned findings are standing truths for the project; the last summary follows.
      const live = store.getFindings(project).filter((f: Finding) => f.status === 'active' || f.status === 'contradicted');
      const stale = store.staleness(live.filter((f: Finding) => !f.suggested));
      const truths = live.filter((f: Finding) => f.pinned && f.status === 'active').map((f: Finding) => '- ' + f.text + (stale.has(f.id) ? staleNote(stale.get(f.id)!) : ''));
      const last = store.lastSession(project)?.summary ?? '';
      const others = [...stale.keys()].filter((id) => !live.find((f: Finding) => f.id === id)?.pinned).length;
      context = [truths.length ? 'Pinned truths:\n' + truths.join('\n') : '', last,
        others ? `${others} other ${others === 1 ? 'finding links files that have' : 'findings link files that have'} changed since it was recorded; they are in the review queue.` : ''].filter(Boolean).join('\n\n');
    } else {
      // Core joins these terms with OR when building its FTS expression. Expansion is
      // off: the overlap check below wants the prompt's own words.
      const roots = new Set(keywords.map(keywordRoot));
      const candidates = store.search(keywords.join(' '), { project, limit: 24, expand: false, links: false }).map(hit => {
        const words = new Set((hit.snippet.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).map(keywordRoot));
        const overlap = [...roots].filter(root => words.has(root)).length;
        return { hit, overlap };
      }).sort((a, b) => b.overlap - a.overlap || b.hit.score - a.hit.score);
      const best = candidates[0];
      const minimum = roots.size >= 3 ? 2 : 1;
      if (!best || best.overlap < minimum) return;
      const cutoff = Math.max(config.hook.scoreFloor, best.hit.score * 0.65);
      if (best.hit.score < config.hook.scoreFloor) return;
      const chosen = candidates.filter(({ hit, overlap }) => overlap === best.overlap && hit.score >= cutoff)
        .map(candidate => candidate.hit).slice(0, config.hook.maxResults);
      let stale = new Map<string, { commit: string; changed: string[]; deleted: string[] }>();
      try {
        const linked = chosen.filter(h => h.kind === 'finding').map(h => store.getFinding(h.project, h.id)).filter((f): f is Finding => !!f?.paths?.length);
        stale = store.staleness(linked);
      } catch { /* checking links is optional */ }
      context = chosen.map(hit => hit.project + ': ' + hit.snippet.slice(0, 350) + (stale.has(hit.id) ? staleNote(stale.get(hit.id)!) : '')).join('\n');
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
