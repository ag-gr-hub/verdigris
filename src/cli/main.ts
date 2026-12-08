#!/usr/bin/env -S node --no-warnings=ExperimentalWarning
import { ERROR_NAMES, EXIT, SurfaceError, describeError } from './errors.ts';
import { parseArgs } from 'node:util';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { findingTypes, loadStore } from './store.ts';
import { banner, paint } from './style.ts';
import { COMMANDS, OPTIONS } from './commands.ts';
import type { Finding, FindingStatus, FindingType, Task } from '../core/types.ts';
import type { SimilarFinding } from '../core/records.ts';

// "[pitfall] Text" suggests a typed finding; any other text an untyped one.
function suggestion(text: string): { text: string; type?: FindingType } {
  const m = /^\[(\w+)\]\s+([\s\S]+)$/.exec(text.trim());
  const type = m ? findingTypes.find(t => t === m[1]!.toLowerCase()) : undefined;
  return type ? { text: m![2]!, type } : { text };
}

function suggestedLines(v: { suggested: Finding[]; skipped: { id: string; text: string }[] }): string[] {
  return [
    ...(v.suggested.length ? [`Suggested ${plural(v.suggested.length, 'finding')} for review (vg review):`, ...v.suggested.map(f => '  ' + findingLine(f))] : []),
    ...v.skipped.map(s => `Skipped, already recorded as ${s.id}: ${s.text}`),
  ];
}

const STATUSES: FindingStatus[] = ['active', 'superseded', 'retracted', 'contradicted'];

function usage(): string {
  const width = Math.max(...COMMANDS.map(([n, a]) => (n + ' ' + a).trim().length));
  const lines = COMMANDS.map(([n, a, s]) => '  ' + (n + ' ' + a).trim().padEnd(width + 2) + s);
  return `${banner()}: memory for coding agents\n\nUsage: vg COMMAND [ARGS] [--json]\n\n${lines.join('\n')}\n\n` +
    'Every command takes --json for machine-readable output.\n' +
    'Exit codes: 0 ok, 1 failure, 2 usage, 3 not found, 4 invalid input, 5 conflict or store busy.';
}

function commandHelp(name: string): string | undefined {
  const rows = COMMANDS.filter(([n]) => n === name || n.startsWith(name + ' '));
  if (!rows.length) return undefined;
  return rows.map(([n, a, s]) => `vg ${n} ${a}`.trim() + '\n  ' + s).join('\n');
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

function version(): string {
  try { return JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; } catch { return 'unknown'; }
}

const tilde = (p: string) => (p === homedir() || p.startsWith(homedir() + sep) ? '~' + p.slice(homedir().length) : p);

function findingLine(f: Finding): string {
  const marks = [f.type ?? 'untyped', f.status !== 'active' ? f.status : '', f.pinned ? 'pinned' : '', f.suggested ? 'suggested' : f.review ? 'review' : ''].filter(Boolean);
  const tone = f.status === 'active' ? (f.pinned ? 'verdigris' : 'muted') : f.status === 'contradicted' ? 'danger' : 'muted';
  return `${paint(f.id, 'muted')}  ${f.created}  ${paint(marks.join(', '), tone)}  ${f.text}`;
}

// "changed since abc1234: a.ts; deleted since abc1234: b.ts"
function staleText(s: { commit: string; changed: string[]; deleted: string[] }): string {
  return [s.changed.length ? `changed since ${s.commit.slice(0, 7)}: ${s.changed.join(', ')}` : '', s.deleted.length ? `deleted since ${s.commit.slice(0, 7)}: ${s.deleted.join(', ')}` : ''].filter(Boolean).join('; ');
}

function linkText(f: Finding): string {
  return f.paths?.length ? `  files: ${f.paths.join(', ')}${f.commit ? ` at ${f.commit.slice(0, 7)}` : ''}` : '';
}

// --path and --commit, with paths made relative to the project's repository: to the current
// folder when it is inside the repository, otherwise to the repository's top. Without a known
// repository they are passed on as typed, and the store checks their spelling.
function linkOptions(values: { path?: string[]; commit?: string }, store: { repoFor(project: string): string | undefined }, project: string): { paths?: string[]; commit?: string } {
  const out: { paths?: string[]; commit?: string } = {};
  if (values.commit !== undefined) out.commit = values.commit;
  if (!values.path?.length) return out;
  const repo = store.repoFor(project);
  if (!repo) { out.paths = values.path; return out; }
  const top = realpathSync.native(repo);
  const here = realpathSync.native(process.cwd());
  const outside = (path: string) => path === '..' || path.startsWith('..' + sep) || isAbsolute(path);
  const base = outside(relative(top, here)) ? top : here;
  out.paths = values.path.map(p => {
    const rel = relative(top, resolve(base, p));
    if (!rel || outside(rel)) throw new SurfaceError(`A --path is outside ${project}'s repository, or is the repository itself.`, EXIT.invalid);
    return rel.split(sep).join('/');
  });
  return out;
}

function taskLine(t: Task, i: number): string {
  return `${String(i + 1).padStart(3)}. ${paint(t.done ? '[x]' : '[ ]', t.done ? 'verdigris' : 'copper')} ${t.text}  ${paint(t.id, 'muted')}`;
}

async function readStdin(): Promise<string> {
  let data = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

async function confirm(question: string, answer: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try { return (await rl.question(question)).trim() === answer; } finally { rl.close(); }
}

async function main() {
  const { positionals: [command, ...args], values } = parseArgs({ allowPositionals: true, options: OPTIONS });
  if (values.version) { console.log(values.json ? JSON.stringify({ version: version() }) : version()); return; }
  if (command === 'help') {
    const topic = args.join(' ');
    const text = topic ? commandHelp(topic) : usage();
    if (!text) throw new SurfaceError(`No command named "${topic}". See vg --help.`, EXIT.usage);
    console.log(text);
    return;
  }
  if (!command) {
    if (values.help) { console.log(usage()); return; }
    throw new SurfaceError(usage(), EXIT.usage);
  }
  if (values.help) {
    const sub = args[0] && COMMANDS.some(([n]) => n === `${command} ${args[0]}`) ? `${command} ${args[0]}` : command;
    const text = commandHelp(sub);
    if (!text) throw new SurfaceError(`Unknown command "${command}". See vg --help.`, EXIT.usage);
    console.log(text);
    return;
  }
  const json = !!values.json;
  function count(min: number, max = min) {
    if (args.length < min || args.length > max || args.some(arg => !arg.trim())) {
      const sub = COMMANDS.find(([n]) => n === `${command} ${args[0] ?? ''}`.trim()) ?? COMMANDS.find(([n]) => n === command);
      throw new SurfaceError('Wrong number of arguments.' + (sub ? ` Usage: vg ${sub[0]} ${sub[1]}`.trimEnd() : ' See --help.'), EXIT.usage);
    }
  }
  function done(message: string, value: Record<string, unknown> = {}) {
    if (json) console.log(JSON.stringify({ ok: true, ...value }));
    else console.log(message);
  }
  function show<T>(value: T, human: (v: T) => string) {
    if (json) console.log(JSON.stringify(value));
    else { const text = human(value); if (text) console.log(text); }
  }
  function findingType(raw: string | undefined, allowNone = false): FindingType | null | undefined {
    if (raw === undefined) return undefined;
    if (allowNone && raw === 'none') return null;
    if (!findingTypes.includes(raw as FindingType)) {
      throw new SurfaceError(`Unknown finding type "${raw}". Use one of: ${findingTypes.join(', ')}${allowNone ? ', none' : ''}.`, EXIT.invalid);
    }
    return raw as FindingType;
  }
  function status(raw: string | undefined): FindingStatus | undefined {
    if (raw === undefined) return undefined;
    if (!STATUSES.includes(raw as FindingStatus)) throw new SurfaceError(`Unknown status "${raw}". Use one of: ${STATUSES.join(', ')}.`, EXIT.invalid);
    return raw as FindingStatus;
  }
  function positiveInt(raw: string | undefined, name: string): number | undefined {
    if (raw === undefined) return undefined;
    if (!/^\d+$/.test(raw) || Number(raw) < 1) throw new SurfaceError(`${name} must be a whole number from 1.`, EXIT.invalid);
    return Number(raw);
  }

  if (command === 'hook') {
    count(1);
    if (!['prompt', 'session-start', 'stop'].includes(args[0]!)) throw new SurfaceError('Unknown hook. Use prompt, session-start or stop.', EXIT.usage);
    return (await import('../hooks/run.ts')).runHook(args[0]!);
  }
  if (command === 'web' || command === 'open') {
    count(0);
    const port = values.port === undefined ? undefined : Number(values.port);
    if (port !== undefined && (!/^\d+$/.test(values.port!) || !Number.isInteger(port) || port > 65535)) {
      throw new SurfaceError('Port must be an integer between 0 and 65535.', EXIT.usage);
    }
    const { startWeb } = await import('../web/server.ts');
    const viewer = await startWeb({ port, open: command === 'open' || !values['no-open'] });
    if (json) console.log(JSON.stringify({ url: viewer.url, port: viewer.port }));
    else console.log(viewer.url);
    process.once('SIGINT', () => { viewer.close().catch(() => { process.exitCode = 1; }); });
    return;
  }
  if (command === 'mcp') { count(0); return (await import('../mcp/server.ts')).serve(); }
  if (command === 'completion') {
    count(1);
    const { completion } = await import('./completion.ts');
    const script = completion(args[0]!, COMMANDS);
    if (!script) throw new SurfaceError('Unknown shell. Use bash, zsh or fish.', EXIT.usage);
    process.stdout.write(script);
    return;
  }

  const store = await loadStore();
  const [first = '', second = '', third = ''] = args;
  const sub = (name: string) => first === name;

  switch (command) {
    case 'init': {
      count(0);
      const { initialize, describeInit } = await import('./init.ts');
      const report = await initialize(store, !!values.apply, values.settings, values['mcp-config']);
      console.log(json ? JSON.stringify(report) : describeInit(report));
      return;
    }

    case 'import-md': {
      if (args.length < 2) throw new SurfaceError('Usage: vg import-md PROJECT PATH... [--type T] [--apply]', EXIT.usage);
      const { importMarkdown, describeMarkdownImport } = await import('./import-md.ts');
      const type = findingType(values.type) ?? undefined;
      return show(importMarkdown(store, first!, args.slice(1), { apply: !!values.apply, ...(type ? { type } : {}) }), describeMarkdownImport);
    }

    case 'tui': {
      count(0);
      if (!process.stdin.isTTY || !process.stdout.isTTY) throw new SurfaceError('vg tui needs an interactive terminal. Use vg findings or vg search in scripts.', EXIT.usage);
      return (await import('./tui.ts')).run(store);
    }

    case 'install': {
      const { planInstall, listClients, describeClients } = await import('./clients.ts');
      if (values.list) { count(0); return show(listClients(), describeClients); }
      count(1);
      const { runChanges, describeInit } = await import('./init.ts');
      const plan = planInstall(first!, values.scope, !!values.rules, !!values.capture);
      const report = { ...(await runChanges(store, plan.changes, !!values.apply)), notes: plan.notes };
      const result = { client: plan.client.id, scope: plan.scope, ...report };
      console.log(json ? JSON.stringify(result) : `${plan.client.name}, ${plan.scope} scope\n` + describeInit(report));
      return;
    }

    case 'status': {
      count(0);
      const { checkStore } = await import('./doctor.ts');
      const { gitState } = await import('../core/git.ts');
      const stats = store.stats();
      const checks = checkStore(store.root);
      const git = gitState(store.root);
      const value = { store: tilde(store.root), ...stats, review: stats.findings.review + stats.findings.byStatus.contradicted, checks, git };
      return show(value, v => [
        banner() + '  ' + paint(v.store, 'muted'),
        `${plural(v.projects, 'project')}${v.archived ? `, ${v.archived} archived` : ''}`,
        `${plural(v.findings.total, 'finding')}: ${v.findings.byStatus.active} active, ${v.findings.pinned} pinned, ${v.findings.byAge.fresh} fresh this month`,
        `${plural(v.tasks.open, 'open task')}, ${v.tasks.done} done`,
        v.review ? paint(`${v.review} waiting for review (vg review)`, 'copper') : 'Review queue is empty',
        `Index ${v.checks.index ? 'ready' : 'not built yet (vg reindex)'}`,
        `Git ${!v.git.repo ? 'not set up (vg init)' : v.git.clean ? 'clean' : 'has uncommitted changes (vg sync)'}${v.git.repo ? (v.git.remote ? ', remote set' : ', no remote') : ''}`,
        v.trash ? `${v.trash} items in the trash` : '',
      ].filter(Boolean).join('\n'));
    }
    case 'stats': count(0); return show(store.stats(), v => JSON.stringify(v, null, 2));

    case 'projects': {
      count(0);
      const names = values.archived ? store.listArchived() : store.listProjects();
      return show(names, v => v.join('\n'));
    }
    case 'add-project': count(1, 2); store.addProject(first, args[1]); return done(`Created ${first}.`, { project: first });
    case 'project': {
      const name = second;
      if (sub('add')) { count(2, 3); store.addProject(name, args[2]); return done(`Created ${name}.`, { project: name }); }
      if (sub('show')) {
        count(2);
        if (!store.listProjects().includes(name)) throw new SurfaceError(`Project not found: ${name}.`, EXIT.notFound);
        const findings = store.getFindings(name);
        const tasks = store.getTasks(name);
        const value = {
          name, summary: store.getSummary(name) ?? '',
          findings: findings.filter(f => f.status === 'active' || f.status === 'contradicted').length,
          pinned: findings.filter(f => f.pinned).length,
          review: store.reviewQueue(name).length,
          repo: store.repoFor(name) ? basename(store.repoFor(name)!) : null,
          openTasks: tasks.filter(t => !t.done).length, doneTasks: tasks.filter(t => t.done).length,
        };
        return show(value, v => `${paint(v.name, 'bold')}\n${v.summary.trim()}\n\n${plural(v.findings, 'finding')}, ${v.pinned} pinned, ${v.review} to review, ${plural(v.openTasks, 'open task')}`);
      }
      if (sub('repo')) {
        count(2, 3);
        if (values.clear) { if (args[2]) throw new SurfaceError('Give a folder or --clear, not both.', EXIT.usage); return show(store.setRepo(name, null), v => `${v.project} has no repository on this machine now.`); }
        if (args[2]) return show(store.setRepo(name, resolve(args[2])), v => `${v.project}'s linked findings are checked against the repository ${v.repo}.`);
        if (!store.listProjects().includes(name)) throw new SurfaceError(`Project not found: ${name}.`, EXIT.notFound);
        const repo = store.repoFor(name);
        return show({ project: name, repo: repo ? basename(repo) : null }, v => v.repo ? `${v.project}: repository ${v.repo}` : `${v.project} has no repository on this machine. Set one with vg project repo ${v.project} FOLDER.`);
      }
      if (sub('summary')) {
        count(2, 3);
        if (args.length === 2) {
          if (!store.listProjects().includes(name)) throw new SurfaceError(`Project not found: ${name}.`, EXIT.notFound);
          return show({ project: name, summary: store.getSummary(name) ?? '' }, v => v.summary.trimEnd());
        }
        store.setSummary(name, third === '-' ? await readStdin() : third);
        return done(`Updated the summary of ${name}.`, { project: name });
      }
      if (sub('rename')) { count(3); store.renameProject(name, third); return done(`Renamed ${name} to ${third}.`, { project: third }); }
      if (sub('archive')) { count(2); store.archiveProject(name); return done(`Archived ${name}. vg project unarchive ${name} brings it back.`, { project: name }); }
      if (sub('unarchive')) { count(2); store.unarchiveProject(name); return done(`Restored ${name}.`, { project: name }); }
      if (sub('delete')) {
        count(2);
        if (!store.listProjects().includes(name)) throw new SurfaceError(`Project not found: ${name}.`, EXIT.notFound);
        if (!values.yes && !(await confirm(`Type ${name} to move it to the trash: `, name))) {
          throw new SurfaceError(`Not deleted. Pass --yes to delete ${name} without asking.`, EXIT.usage);
        }
        const entry = store.deleteProject(name);
        return done(`Moved ${name} to the trash. vg trash restore ${entry.id} brings it back.`, { trash: entry });
      }
      if (sub('export')) {
        count(2);
        const data = JSON.stringify(store.exportProject(name), null, 2) + '\n';
        if (!values.out) { process.stdout.write(data); return; }
        try { writeFileSync(values.out, data, { flag: 'w' }); } catch {
          throw new SurfaceError(`Could not write ${values.out.split(/[\\/]/).pop()}.`, EXIT.failure);
        }
        return done(`Exported ${name}.`, { project: name });
      }
      if (sub('import')) {
        count(2);
        let raw: string;
        if (name === '-') raw = await readStdin();
        else {
          try { raw = readFileSync(name, 'utf8'); } catch {
            throw new SurfaceError(`Could not read ${name.split(/[\\/]/).pop()}.`, EXIT.notFound);
          }
        }
        let data: unknown;
        try { data = JSON.parse(raw); } catch { throw new SurfaceError('The import file is not valid JSON.', EXIT.invalid); }
        const r = store.importProject(data, { as: values.as, merge: !!values.merge });
        return show(r, v => [
          `Imported ${v.findings} findings and ${v.tasks} tasks into ${v.project}${v.skipped ? `, skipped ${v.skipped} already there` : ''}.`,
          ...(v.duplicates.length ? [`Left out ${plural(v.duplicates.length, 'finding')} already there under another id: ${v.duplicates.map(d => `${d.id} (${d.existing})`).join(', ')}.`] : []),
          ...(v.similar.length ? [`${plural(v.similar.length, 'imported finding')} read the same as one already there: ${v.similar.map(d => `${d.id} (${d.existing})`).join(', ')}. Supersede or remove one of each pair if so.`] : []),
        ].join('\n'));
      }
      break;
    }

    case 'add-finding': {
      count(2);
      const type = findingType(values.type) ?? undefined;
      let confidence: number | undefined;
      if (values.confidence !== undefined) {
        confidence = Number(values.confidence);
        if (!values.confidence.trim() || !(confidence >= 0 && confidence <= 1)) throw new SurfaceError('Confidence must be a number from 0 to 1.', EXIT.invalid);
      }
      try {
        return show(store.addFinding(first, second, { type, confidence, source: values.source ?? 'cli', force: !!values.force, supersedes: values.supersedes, ...linkOptions(values, store, first) }),
          v => [findingLine(v), linkText(v)].filter(Boolean).join('\n'));
      } catch (error) {
        const similar = (error as { details?: { similar?: SimilarFinding[] } }).details?.similar;
        if (!similar) throw error;
        throw Object.assign(new SurfaceError([
          `${first} has ${similar.length === 1 ? 'a finding that reads' : 'findings that read'} the same:`,
          ...similar.map(s => `  ${s.id}  ${s.text}`),
          `Add it anyway with --force, or record it as the replacement with --supersedes ${similar[0]!.id}.`,
        ].join('\n'), EXIT.conflict), { details: { similar } });
      }
    }
    case 'findings': {
      count(1);
      const wanted = status(values.status);
      const type = findingType(values.type);
      const rows = store.getFindings(first, { status: wanted })
        .filter(f => wanted || values.history || (f.status !== 'superseded' && f.status !== 'retracted'))
        .filter(f => !type || f.type === type)
        .filter(f => !values.pinned || f.pinned);
      return show(rows, v => v.map(findingLine).join('\n'));
    }
    case 'finding': {
      const project = second, id = third;
      if (sub('show')) {
        count(3);
        const h = store.findingHistory(project, id);
        const stale = store.staleness([h.finding]).get(id);
        return show({ ...h, ...(stale ? { stale } : {}) }, v => [findingLine(v.finding), linkText(v.finding), stale ? `  ${paint('may be out of date', 'danger')}: linked files ${staleText(stale)}` : '', v.finding.reason ? `  reason: ${v.finding.reason}` : '',
          v.history.length > 1 ? '\nHistory, oldest first:\n' + v.history.map(f => (f.id === id ? '> ' : '  ') + findingLine(f)).join('\n') : '',
          v.contradicts.length ? '\nIn conflict with:\n' + v.contradicts.map(f => '  ' + findingLine(f)).join('\n') : ''].filter(Boolean).join('\n'));
      }
      if (sub('edit')) {
        count(3);
        const patch: { text?: string; type?: FindingType | null; paths?: string[] | null; commit?: string } = {};
        if (values.text !== undefined) patch.text = values.text;
        const type = findingType(values.type, true);
        if (type !== undefined) patch.type = type;
        if (values.unlink) {
          if (values.path || values.commit) throw new SurfaceError('--unlink cannot go with --path or --commit.', EXIT.usage);
          patch.paths = null;
        } else Object.assign(patch, linkOptions(values, store, project));
        if (!Object.keys(patch).length) throw new SurfaceError('Nothing to change. Give --text, --type, --path, --commit or --unlink.', EXIT.usage);
        return show(store.updateFinding(project, id, patch), v => [findingLine(v), linkText(v)].filter(Boolean).join('\n'));
      }
      if (sub('pin') || sub('unpin')) { count(3); return show(store.setPinned(project, id, sub('pin')), findingLine); }
      if (sub('reinstate')) { count(3); return show(store.reinstate(project, id), findingLine); }
      if (sub('remove')) {
        count(3);
        const entry = store.removeFinding(project, id);
        return done(`Moved ${id} to the trash. vg trash restore ${entry.id} brings it back.`, { trash: entry });
      }
      break;
    }
    case 'supersede': count(3); store.supersede(first, second, third); return done(`${second} is superseded by ${third}.`, { id: second });
    case 'retract': count(3); store.retract(first, second, third); return done(`Retracted ${second}.`, { id: second });
    case 'contradict': count(4); store.contradict(first, second, third, args[3]!); return done(`${second} and ${third} are marked in conflict.`, { id: second });

    case 'suggest': {
      count(2);
      const result = store.suggestFindings([{ ...suggestion(second), ...(values.type ? { type: findingType(values.type) ?? undefined } : {}), project: first }], { source: values.source ?? 'cli' });
      return show(result, v => suggestedLines(v).join('\n'));
    }
    case 'review': {
      if (sub('approve') || sub('reject')) {
        count(3, sub('reject') ? 4 : 3);
        const f = store.resolveReview(second, third, sub('approve') ? 'approve' : 'reject', args[3]);
        return show(f, findingLine);
      }
      count(0, 1);
      const items = store.reviewQueue(first || undefined);
      return show(items, v => v.length ? v.map(i => `${findingLine(i.finding)}\n  ${paint(i.reasons.join(', '), 'copper')}` +
        (i.stale ? `\n  linked files ${staleText(i.stale)}. Approve to mark it checked at the current commit.` : '') +
        i.conflicts.map(c => `\n  conflicts with ${c.id}: ${c.text}`).join('')).join('\n') : 'Nothing waiting for review.');
    }
    case 'search': {
      count(1);
      const hits = store.search(first, {
        project: values.project, type: findingType(values.type) ?? undefined, status: status(values.status),
        limit: positiveInt(values.limit, 'Limit'), includeHistory: !!values.history, expand: !values.exact,
      });
      return show(hits, v => v.map(h => `${paint(h.id, 'muted')}  ${h.project}  ${paint(h.score.toFixed(2), 'verdigris')}  ${h.snippet}` +
        (h.stale ? `\n  ${paint('may be out of date', 'danger')}: linked files ${staleText(h.stale)}` : '')).join('\n'));
    }
    case 'tasks': {
      const project = second, id = third;
      if (sub('add')) { count(3); return show(store.addTask(project, id), t => `Added ${t.id}.`); }
      if (sub('done')) { count(3); store.completeTask(project, id); return done(`Completed ${id}.`, { id }); }
      if (sub('reopen')) { count(3); return show(store.reopenTask(project, id), t => `Reopened ${t.id}.`); }
      if (sub('edit')) { count(4); return show(store.updateTask(project, id, { text: args[3]! }), t => `Updated ${t.id}.`); }
      if (sub('move')) {
        count(4);
        const pos = positiveInt(args[3], 'Position')!;
        return show(store.moveTask(project, id, pos - 1), v => v.map(taskLine).join('\n'));
      }
      if (sub('remove')) {
        count(3);
        const entry = store.removeTask(project, id);
        return done(`Moved ${id} to the trash. vg trash restore ${entry.id} brings it back.`, { trash: entry });
      }
      if (sub('list')) { count(2); return show(store.getTasks(project), v => v.map(taskLine).join('\n')); }
      break;
    }
    case 'session':
      if (sub('start')) { count(1, 2); return show(store.startSession(args[1]), v => `Started ${v.session.id}.` + (v.prior?.summary ? `\nLast time: ${v.prior.summary}` : '')); }
      if (sub('end')) {
        count(3);
        const result = store.endSession(second, third, (values.suggest ?? []).map(suggestion));
        return show(result, v => [`Closed ${second}.`, ...suggestedLines(v)].join('\n'));
      }
      if (sub('list')) {
        count(1);
        const rows = store.listSessions().filter(s => !values.project || s.project === values.project);
        return show(rows, v => v.map(s => `${paint(s.id, 'muted')}  ${s.started.slice(0, 16).replace('T', ' ')}  ${s.project ?? '-'}  ${s.ended ? s.summary ?? '' : paint('open', 'copper')}`).join('\n'));
      }
      break;
    case 'trash': {
      if (sub('restore')) { count(2); const e = store.restoreTrash(second); return done(`Restored ${e.kind} ${e.label}.`, { restored: e }); }
      if (sub('empty')) {
        count(1);
        const n = store.listTrash().length;
        if (n && !values.yes && !(await confirm(`Delete ${n} items for good? Type yes: `, 'yes'))) {
          throw new SurfaceError('Trash not emptied. Pass --yes to empty it without asking.', EXIT.usage);
        }
        return done(`Deleted ${store.emptyTrash()} items for good.`, { deleted: n });
      }
      count(0, 1);
      if (first && first !== 'list') break;
      return show(store.listTrash(), v => v.length ? v.map(e => `${paint(e.id, 'muted')}  ${e.removed.slice(0, 10)}  ${e.kind}  ${e.project}  ${e.label}`).join('\n') : 'The trash is empty.');
    }
    case 'prune': count(0); return show(store.prune(), v => `Removed ${v.trash} trash items and ${v.sessions} ended sessions.`);
    case 'config': {
      const { CONFIG_KEYS } = await import('../core/store.ts');
      const read = (c: object, key: string) => key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], c);
      if (!first || sub('list')) {
        count(0, 1);
        const c = store.config();
        return show(c, v => Object.keys(CONFIG_KEYS).map(k => `${k} = ${JSON.stringify(read(v, k))}\n  ${paint(CONFIG_KEYS[k]!.help, 'muted')}`).join('\n'));
      }
      if (sub('get')) {
        count(2);
        if (!CONFIG_KEYS[second]) throw new SurfaceError(`Unknown config key "${second}". Known keys: ${Object.keys(CONFIG_KEYS).join(', ')}.`, EXIT.invalid);
        return show(read(store.config(), second), v => JSON.stringify(v));
      }
      if (sub('set')) { count(3, 99); const c = store.setConfig(second, args.slice(2).join(' ')); return show({ key: second, value: read(c, second) }, v => `${v.key} = ${JSON.stringify(v.value)}`); }
      if (sub('unset')) { count(2); const c = store.setConfig(second, undefined); return show({ key: second, value: read(c, second) }, v => `${v.key} = ${JSON.stringify(v.value)} (default)`); }
      break;
    }
    case 'sync': count(0); return (await import('./sync.ts')).sync(store, { json, dryRun: !!values['dry-run'] });
    case 'maintain': {
      count(0);
      const { describeMaintenance } = await import('./maintain.ts');
      return show(store.maintain({ apply: !!values.apply }), describeMaintenance);
    }
    case 'reindex': count(0); store.reindex(); return done('Rebuilt the search index.');
    case 'doctor': {
      count(0);
      const checks = (await import('./doctor.ts')).checkStore(store.root);
      if (Object.values(checks).includes(false)) process.exitCode = EXIT.failure;
      return show(checks, v => Object.entries(v).map(([k, ok]) => `${ok ? paint('ok ', 'verdigris') : paint('no ', 'danger')} ${k}`).join('\n'));
    }
  }
  const known = COMMANDS.some(([n]) => n === command || n.startsWith(command + ' '));
  throw new SurfaceError(known ? `Unknown subcommand "${first}". See vg help ${command}.` : `Unknown command "${command}". See vg --help.`, EXIT.usage);
}


main().catch(error => {
  const failure = describeError(error);
  const details = (error as { details?: Record<string, unknown> } | null)?.details;
  // With --json, errors are an object on stderr too, so scripts can read both streams the same way.
  if (process.argv.slice(2).includes('--json')) {
    console.error(JSON.stringify({ ok: false, error: { code: ERROR_NAMES[failure.status] ?? 'failure', exit: failure.status, message: failure.message, ...details } }));
  } else console.error('verdigris: ' + failure.message);
  process.exitCode = failure.status;
});
