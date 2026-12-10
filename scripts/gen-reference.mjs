// Generates the reference parts of the documentation from the code and from real runs,
// so they cannot drift: the CLI commands, options, exit codes and --json output; the MCP
// tools with their input schemas and example results; config.json keys and defaults;
// web API routes; the per-agent install pages; the age decay table; the relevance
// benchmark; and a worked example of the store's files.
//
//   node --no-warnings --experimental-strip-types scripts/gen-reference.mjs           write
//   node --no-warnings --experimental-strip-types scripts/gen-reference.mjs --check   compare only
//
// Generated text sits between <!-- generated:NAME --> and <!-- /generated:NAME --> in the
// hand-written pages, or fills whole files that say so in their first line. Every run
// uses throwaway stores in a temporary folder and never reads ~/.verdigris. Record IDs and
// paths use stable stand-ins, and the examples run on a fixed UTC clock.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const CHECK = process.argv.includes('--check');
const DOC_DATE = '2026-03-04';
const EPOCH = Date.parse(DOC_DATE + 'T09:30:00Z');
const EXAMPLE_ARGS = ['--no-warnings', '--experimental-strip-types', '--require', join(ROOT, 'scripts/reference-clock.cjs')];
const CLI = join(ROOT, 'src/cli/main.ts');

const { COMMANDS, OPTIONS, OPTION_HELP } = await import('../src/cli/commands.ts');
const { EXIT, ERROR_NAMES } = await import('../src/cli/errors.ts');
const { CONFIG_KEYS, DEFAULT_CONFIG, configGet } = await import('../src/core/config.ts');
const { API_ROUTES } = await import('../src/web/api.ts');
const { HALF_LIFE } = await import('../src/core/scoring.ts');
const { CLIENTS, RULES_TEXT } = await import('../src/cli/clients.ts');

const work = realpathSync(mkdtempSync(join(tmpdir(), 'verdigris-ref-')));
process.on('exit', () => rmSync(work, { recursive: true, force: true }));

// ---------- normalising real output ----------

class Normaliser {
  constructor() { this.ids = new Map(); this.paths = []; }
  path(from, to) { this.paths.push([from, to]); this.paths.sort((a, b) => b[0].length - a[0].length); }
  apply(text) {
    let s = text;
    for (const [from, to] of this.paths) {
      // JSON output escapes native Windows separators.
      const escaped = JSON.stringify(from).slice(1, -1);
      s = s.split(escaped).join(to).split(from).join(to);
    }
    if (process.platform === 'win32') s = s.replace(/~[^"\n]*/g, path => path.replaceAll('\\\\', '/').replaceAll('\\', '/'));
    s = s.replace(/\b([ftsx])([0-9a-f]{8})\b/g, (m, p) => {
      if (!this.ids.has(m)) this.ids.set(m, p + createHash('sha256').update(p + this.ids.size).digest('hex').slice(0, 8));
      return this.ids.get(m);
    });
    return s;
  }
}

const GIT_ENV = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'init.defaultBranch', GIT_CONFIG_VALUE_0: 'main', GIT_AUTHOR_DATE: DOC_DATE + 'T00:00:00Z', GIT_COMMITTER_DATE: DOC_DATE + 'T00:00:00Z', GIT_AUTHOR_NAME: 'Docs', GIT_AUTHOR_EMAIL: 'docs@example.invalid', GIT_COMMITTER_NAME: 'Docs', GIT_COMMITTER_EMAIL: 'docs@example.invalid' };
const CLEAN_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !/^(NODE_OPTIONS|VERDIGRIS_|CLAUDE_CONFIG_DIR|CODEX_HOME|COPILOT_HOME|CLINE_|GIT_|XDG_|FORCE_COLOR|NO_COLOR)/.test(k)));

function sandbox(name) {
  const dir = join(work, name);
  const home = join(dir, 'home');
  const cwd = join(dir, 'work', 'billing');
  const store = join(dir, 'store');
  mkdirSync(home, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  const env = { ...CLEAN_ENV, ...GIT_ENV, HOME: home, USERPROFILE: home, VERDIGRIS_HOME: store, NO_COLOR: '1', TZ: 'UTC', LC_ALL: 'C', LANG: 'C', REFERENCE_CLOCK_MS: String(EPOCH) };
  const n = new Normaliser();
  n.path(store, '~/.verdigris');
  n.path(cwd, '~/work/billing');
  n.path(home, '~');
  n.path(dir, '~');
  return { dir, home, cwd, store, env, n, step: 0 };
}

function vg(box, args, input) {
  const r = spawnSync(process.execPath, [...EXAMPLE_ARGS, CLI, ...args], { cwd: box.cwd, env: { ...box.env, REFERENCE_CLOCK_MS: String(EPOCH + 1000 * box.step++) }, input: input ?? '', encoding: 'utf8' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const pretty = (text) => {
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text.trimEnd(); }
};
const trim = (text, max = 40) => {
  const lines = text.split('\n');
  return lines.length > max ? [...lines.slice(0, max), '…'].join('\n') : text;
};

// ---------- CLI ----------

function runCliScenario() {
  const box = sandbox('cli');
  const out = new Map();
  const ids = {};
  const json = (key, args, input) => {
    const r = vg(box, [...args, '--json'], input);
    if (r.status !== 0) throw new Error(`vg ${args.join(' ')} failed (${r.status}): ${r.stderr}`);
    if (!out.has(key)) out.set(key, { text: box.n.apply(r.stdout), args: args.map(a => box.n.apply(a)) });
    try { return JSON.parse(r.stdout); } catch { return undefined; }
  };
  writeFileSync(join(box.cwd, 'notes.md'), '# Billing notes\n\n## Pitfalls\n\n- Card retries on the same day count against the issuer limit.\n\n- [ ] Write the reconciliation runbook\n');

  utimesSync(join(box.cwd, 'notes.md'), EPOCH / 1000, EPOCH / 1000);

  json('init', ['init']);
  json('install', ['install', 'claude']);
  json('project add', ['project', 'add', 'billing', 'Invoice reconciliation']);
  json('add-finding', ['add-finding', 'billing', 'Reconcile invoices after settlement', '--type', 'decision']);
  ids.decision = json('findings', ['findings', 'billing'])[0].id;
  ids.sunday = json('add-finding:review', ['add-finding', 'billing', 'Settlement files may arrive on Sundays', '--type', 'context', '--confidence', '0.3']).id;
  json('review', ['review', 'billing']);
  json('review approve', ['review', 'approve', 'billing', ids.sunday]);
  json('finding pin', ['finding', 'pin', 'billing', ids.sunday]);
  json('finding unpin', ['finding', 'unpin', 'billing', ids.sunday]);
  json('finding edit', ['finding', 'edit', 'billing', ids.sunday, '--text', 'Settlement files may arrive on Sundays and bank holidays']);
  ids.newer = json('add-finding:2', ['add-finding', 'billing', 'Reconcile invoices nightly at 02:00 UTC', '--type', 'decision']).id;
  json('supersede', ['supersede', 'billing', ids.decision, ids.newer]);
  json('finding show', ['finding', 'show', 'billing', ids.newer]);
  json('finding reinstate', ['finding', 'reinstate', 'billing', ids.decision]);
  ids.weekly = json('add-finding:3', ['add-finding', 'billing', 'Reconcile invoices weekly', '--type', 'decision']).id;
  json('contradict', ['contradict', 'billing', ids.weekly, ids.newer, 'Two schedules cannot both hold']);
  ids.rejected = json('add-finding:4', ['add-finding', 'billing', 'Refunds settle instantly', '--confidence', '0.2']).id;
  json('review reject', ['review', 'reject', 'billing', ids.rejected, 'Refunds take two days']);
  ids.typo = json('add-finding:5', ['add-finding', 'billing', 'Settlment file names use the bank code', '--type', 'pattern']).id;
  json('retract', ['retract', 'billing', ids.typo, 'Spelling; recorded again below']);
  json('search', ['search', 'after', '--project', 'billing', '--type', 'decision', '--exact']);
  json('import-md', ['import-md', 'billing', 'notes.md']);
  json('tasks add', ['tasks', 'add', 'billing', 'Check settlement dates']);
  ids.task = json('tasks list', ['tasks', 'list', 'billing'])[0].id;
  json('tasks edit', ['tasks', 'edit', 'billing', ids.task, 'Check settlement dates for bank holidays']);
  json('tasks move', ['tasks', 'move', 'billing', ids.task, '1']);
  json('tasks done', ['tasks', 'done', 'billing', ids.task]);
  json('tasks reopen', ['tasks', 'reopen', 'billing', ids.task]);
  ids.session = json('session start', ['session', 'start', 'billing']).session.id;
  json('session end', ['session', 'end', ids.session, 'Reconciliation schedule settled; runbook next.', '--suggest', '[pitfall] Settlement files can arrive twice at month end']);
  json('suggest', ['suggest', 'billing', 'Statements close on the 25th', '--type', 'context']);
  json('session list', ['session', 'list', '--project', 'billing']);
  json('findings:history', ['findings', 'billing', '--history']);
  json('project show', ['project', 'show', 'billing']);
  json('project summary', ['project', 'summary', 'billing', 'Invoice reconciliation and settlement files.']);
  json('project export', ['project', 'export', 'billing', '--out', 'billing.json']);
  json('project import', ['project', 'import', 'billing.json', '--as', 'billing-copy']);
  json('project rename', ['project', 'rename', 'billing-copy', 'billing-trial']);
  json('project archive', ['project', 'archive', 'billing-trial']);
  json('projects', ['projects', '--archived']);
  json('project unarchive', ['project', 'unarchive', 'billing-trial']);
  json('project delete', ['project', 'delete', 'billing-trial', '--yes']);
  ids.removed = json('tasks add:2', ['tasks', 'add', 'billing', 'Temporary task']).id;
  json('tasks remove', ['tasks', 'remove', 'billing', ids.removed]);
  ids.trash = json('trash', ['trash']).find(t => t.kind === 'task').id;
  json('trash restore', ['trash', 'restore', ids.trash]);
  ids.gone = json('add-finding:6', ['add-finding', 'billing', 'Draft note to discard']).id;
  json('finding remove', ['finding', 'remove', 'billing', ids.gone]);
  json('trash empty', ['trash', 'empty', '--yes']);
  json('prune', ['prune']);
  json('maintain', ['maintain']);
  json('config set', ['config', 'set', 'retentionDays', '60']);
  json('config get', ['config', 'get', 'retentionDays']);
  json('config unset', ['config', 'unset', 'retentionDays']);
  json('config', ['config']);
  json('stats', ['stats']);
  json('status', ['status']);
  json('sync', ['sync', '--dry-run']);
  json('reindex', ['reindex']);
  json('doctor', ['doctor']);
  const hook = vg(box, ['hook', 'prompt'], JSON.stringify({ prompt: 'Which files arrive on Sundays and bank holidays?', cwd: box.cwd, hook_event_name: 'UserPromptSubmit' }));
  out.set('hook', { args: ['hook', 'prompt'], text: box.n.apply(hook.stdout), note: 'With a prompt event on standard input:' });
  const err = vg(box, ['finding', 'show', 'billing', 'f00000000', '--json']);
  const error = { status: err.status, text: box.n.apply(err.stderr) };
  return { out, error };
}

const NO_JSON = {
  open: 'Starts the viewer and opens a browser; it keeps running until Ctrl+C. With `--json` it prints `{"url":…,"port":…}` once the server listens.',
  web: 'Starts the viewer and keeps running until Ctrl+C. With `--json` it prints `{"url":…,"port":…}` once the server listens.',
  tui: 'Interactive only: it needs a terminal and refuses to start when standard input or output is redirected.',
  mcp: 'Speaks the Model Context Protocol on standard input and output until the client closes it. See the [MCP reference](mcp.md).',
  completion: 'Prints a completion script for the shell, as text.',
};

function flagsOf(args) {
  return [...new Set([...args.matchAll(/--([a-z-]+)/g)].map(m => m[1]))];
}

function cliCommands({ out, error }) {
  const rows = COMMANDS.map(([name, args, summary]) => `| [\`vg ${name}\`](#${('vg-' + name).replace(/\s/g, '-')}) | ${summary}. |`);
  const table = ['| Command | Effect |', '|---|---|', ...rows].join('\n');
  const sections = COMMANDS.map(([name, args, summary]) => {
    const lines = [`### vg ${name}`, '', '```text', `vg ${name} ${args}`.trimEnd(), '```', '', summary + '.', ''];
    const flags = flagsOf(args).filter(f => f in OPTIONS);
    if (flags.length) {
      lines.push('| Option | Meaning |', '|---|---|', ...flags.map(f => `| \`--${f}${OPTIONS[f].type === 'string' ? ' ' + (args.match(new RegExp(`--${f} ([A-Z_|a-z]+)`))?.[1] ?? 'VALUE').replace(/\|/g, '\\|') : ''}\` | ${OPTION_HELP[f]} |`), '');
    }
    const run = out.get(name);
    if (NO_JSON[name]) lines.push(NO_JSON[name], '');
    else if (run) {
      const body = pretty(run.text);
      const isJson = body.trimStart().startsWith('{') || body.trimStart().startsWith('[');
      lines.push(run.note ?? `Output of \`vg ${run.args.map(a => /\s/.test(a) ? JSON.stringify(a) : a).join(' ')}${name === 'hook' ? '' : ' --json'}\`:`, '', '```' + (isJson ? 'json' : 'text'), trim(body), '```', '');
    }
    return lines.join('\n');
  });
  const exits = ['| Code | `error.code` with `--json` | Meaning |', '|---:|---|---|',
    ...Object.entries(EXIT).map(([k, v]) => `| ${v} | ${v === 0 ? '' : '`' + ERROR_NAMES[v] + '`'} | ${{ ok: 'Success.', failure: 'The operation failed, for example a Git or file system error.', usage: 'Wrong arguments, an unknown command or option, or a refused confirmation.', notFound: 'The project, finding, task, session or trash entry does not exist.', invalid: 'A value was rejected: a type, status, confidence, setting or import.', conflict: 'A sync conflict, or the store is locked by another process.' }[k]} |`)].join('\n');
  const errorBlock = `With \`--json\`, a failure prints one object on standard error. For example, \`vg finding show billing f00000000 --json\` exits with ${error.status} and prints:\n\n\`\`\`json\n${pretty(error.text)}\n\`\`\``;
  const options = ['| Option | Meaning |', '|---|---|', ...Object.keys(OPTIONS).map(k => `| \`--${k}\`${OPTIONS[k].short ? `, \`-${OPTIONS[k].short}\`` : ''} | ${OPTION_HELP[k]} |`)].join('\n');
  return { 'cli-table': table, 'cli-commands': sections.join('\n'), 'cli-exit-codes': exits + '\n\n' + errorBlock, 'cli-options': options };
}

// ---------- MCP ----------

class McpClient {
  constructor(box) {
    this.child = spawn(process.execPath, [...EXAMPLE_ARGS, CLI, 'mcp'], { cwd: box.cwd, env: box.env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.closed = new Promise(resolve => this.child.once('close', resolve));
    this.buf = '';
    this.waiting = new Map();
    this.next = 1;
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', d => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        this.waiting.get(msg.id)?.(msg);
      }
    });
  }
  request(method, params) {
    const id = this.next++;
    return new Promise((ok, fail) => {
      const t = setTimeout(() => fail(new Error('MCP timeout: ' + method)), 20000);
      this.waiting.set(id, m => { clearTimeout(t); m.error ? fail(new Error(m.error.message)) : ok(m.result); });
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  notify(method, params) { this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'); }
  async close() {
    this.child.stdin.end();
    this.child.kill();
    await this.closed;
  }
}

// Example calls, in an order where later ones can use IDs from earlier results.
// $name stands for an ID captured by an earlier call's `capture`.
const MCP_EXAMPLES = [
  ['add_project', { project: 'billing', summary: 'Invoice reconciliation' }],
  ['list_projects', {}],
  ['set_project_summary', { project: 'billing', summary: 'Invoice reconciliation and settlement files.' }],
  ['get_project_summary', { project: 'billing' }],
  ['add_finding', { project: 'billing', text: 'Reconcile invoices after settlement', type: 'decision' }, r => ({ decision: r.id })],
  ['add_finding', { project: 'billing', text: 'Settlement files may arrive on Sundays', type: 'context', confidence: 0.3 }, r => ({ sunday: r.id })],
  ['review_queue', { project: 'billing' }],
  ['review_finding', { project: 'billing', id: '$sunday', decision: 'approve' }],
  ['search_knowledge', { query: 'invoices', project: 'billing', type: 'decision', exact: true }],
  ['get_findings', { project: 'billing', status: 'active' }],
  ['edit_finding', { project: 'billing', id: '$sunday', text: 'Settlement files may arrive on Sundays and bank holidays' }],
  ['pin_finding', { project: 'billing', id: '$sunday' }],
  ['add_finding', { project: 'billing', text: 'Reconcile invoices nightly at 02:00 UTC', type: 'decision' }, r => ({ nightly: r.id })],
  ['supersede_finding', { project: 'billing', id: '$decision', byId: '$nightly' }],
  ['get_finding', { project: 'billing', id: '$nightly' }],
  ['reinstate_finding', { project: 'billing', id: '$decision' }],
  ['add_finding', { project: 'billing', text: 'Reconcile invoices weekly', type: 'decision' }, r => ({ weekly: r.id })],
  ['contradict_finding', { project: 'billing', id: '$weekly', otherId: '$nightly', reason: 'Two schedules cannot both hold' }],
  ['retract_finding', { project: 'billing', id: '$weekly', reason: 'The nightly run replaced it' }],
  ['add_finding', { project: 'billing', text: 'Draft note to discard' }, r => ({ draft: r.id })],
  ['remove_finding', { project: 'billing', id: '$draft' }],
  ['list_trash', {}],
  ['add_task', { project: 'billing', text: 'Check settlement dates' }, r => ({ task: r.id })],
  ['add_task', { project: 'billing', text: 'Write the reconciliation runbook' }],
  ['get_tasks', { project: 'billing' }],
  ['move_task', { project: 'billing', id: '$task', position: 1 }],
  ['edit_task', { project: 'billing', id: '$task', text: 'Check settlement dates for bank holidays' }],
  ['complete_task', { project: 'billing', id: '$task' }],
  ['add_task', { project: 'billing', text: 'Temporary task' }, r => ({ temp: r.id })],
  ['remove_task', { project: 'billing', id: '$temp' }, r => ({ trashed: r.id })],
  ['restore_trash', { id: '$trashed' }],
  ['session_start', { project: 'billing' }, r => ({ session: r.session.id })],
  ['session_end', { id: '$session', summary: 'Reconciliation schedule settled; runbook next.', suggestions: [{ text: 'Settlement files can arrive twice at month end', type: 'pitfall' }] }],
  ['suggest_findings', { project: 'billing', suggestions: [{ text: 'Statements close on the 25th', type: 'context' }, { text: 'Reconcile invoices after settlement' }] }],
  ['list_sessions', { project: 'billing', limit: 5 }],
  ['export_project', { project: 'billing' }, r => ({ exported: JSON.stringify(r) })],
  ['import_project', { data: '$exported', as: 'billing-copy' }],
  ['rename_project', { project: 'billing-copy', to: 'billing-trial' }],
  ['archive_project', { project: 'billing-trial' }],
  ['list_projects', { archived: true }],
  ['unarchive_project', { project: 'billing-trial' }],
  ['delete_project', { project: 'billing-trial', confirm: 'billing-trial' }],
  ['store_stats', {}],
  ['get_config', {}],
];

async function runMcp() {
  const box = sandbox('mcp');
  vg(box, ['project', 'add', 'scratch']);
  const client = new McpClient(box);
  try {
    await client.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'reference-generator', version: '1' } });
    client.notify('notifications/initialized', {});
    const { tools } = await client.request('tools/list', {});
    const vars = {};
    const examples = new Map();
    for (const [name, args, capture] of MCP_EXAMPLES) {
      const real = JSON.parse(JSON.stringify(args), (_k, v) => typeof v === 'string' && v.startsWith('$') ? vars[v.slice(1)] : v);
      const result = await client.request('tools/call', { name, arguments: real });
      if (result.isError) throw new Error(`${name} failed: ${result.content[0].text}`);
      const value = JSON.parse(result.content[0].text);
      if (capture) Object.assign(vars, capture(value));
      if (!examples.has(name)) {
        const shown = name === 'import_project' ? { ...real, data: '<the export_project result, as a JSON string>' } : real;
        examples.set(name, { args: box.n.apply(JSON.stringify(shown)), result: box.n.apply(JSON.stringify(value, null, 2)) });
      }
    }
    const error = await client.request('tools/call', { name: 'get_finding', arguments: { project: 'billing', id: 'f00000000' } });
    return { tools, examples, error: box.n.apply(JSON.stringify(error)) };
  } finally { await client.close(); }
}

// A JSON Pointer reference such as #/properties/id. zod 3 wrote these for a reused
// schema; zod 4 inlines it, but a reference is still followed if one appears.
function deref(p, root) {
  for (let i = 0; p?.$ref && i < 10; i++) p = p.$ref.replace(/^#\/?/, '').split('/').filter(Boolean).reduce((o, k) => o?.[decodeURIComponent(k)], root);
  return p ?? {};
}

function schemaType(p, root = {}) {
  p = deref(p, root);
  if (p.enum) return p.enum.map(v => `\`${v}\``).join(', ');
  if (p.type === 'array') {
    const item = deref(p.items, root);
    const of = item.type === 'object'
      ? `{${Object.keys(item.properties ?? {}).map(k => k + ((item.required ?? []).includes(k) ? '' : '?')).join(', ')}}`
      : schemaType(item, root);
    return `list of ${of}` + (p.maxItems !== undefined ? `, at most ${p.maxItems}` : '');
  }
  let t = p.type === 'integer' ? 'integer' : p.type ?? 'any';
  const limits = [];
  if (p.minimum !== undefined) limits.push(`≥ ${p.minimum}`);
  if (p.exclusiveMinimum !== undefined) limits.push(`> ${p.exclusiveMinimum}`);
  // zod bounds every integer by Number.MAX_SAFE_INTEGER; that says nothing to a reader.
  if (p.maximum !== undefined && p.maximum !== Number.MAX_SAFE_INTEGER) limits.push(`≤ ${p.maximum}`);
  if (p.minLength) limits.push(`${p.minLength}–${p.maxLength ?? '∞'} characters`);
  else if (p.maxLength) limits.push(`up to ${p.maxLength.toLocaleString('en-GB')} characters`);
  return t + (limits.length ? ', ' + limits.join(', ') : '');
}

function mcpReference({ tools, examples, error }) {
  const missing = tools.filter(t => !examples.has(t.name)).map(t => t.name);
  const page = readFileSync(join(ROOT, 'docs/mcp.md'), 'utf8');
  const unlisted = tools.filter(t => !page.includes(`[${t.name}](#${t.name})`)).map(t => t.name);
  if (unlisted.length) throw new Error('Add these tools to the table at the top of docs/mcp.md: ' + unlisted.join(', '));
  if (missing.length) throw new Error('MCP tools without an example call: ' + missing.join(', '));
  const sections = tools.map(t => {
    const props = Object.entries(t.inputSchema?.properties ?? {});
    const req = new Set(t.inputSchema?.required ?? []);
    const ex = examples.get(t.name);
    return [`## ${t.name}`, '', t.description.replace(/([^.])$/, '$1.'), '',
      props.length ? ['| Argument | Type | Required |', '|---|---|---|', ...props.map(([k, p]) => `| \`${k}\` | ${schemaType(p, t.inputSchema)} | ${req.has(k) ? 'yes' : 'no'} |`)].join('\n') : 'No arguments.', '',
      'Example arguments:', '', '```json', ex.args, '```', '', 'Result:', '', '```json', trim(ex.result, 30), '```', ''].join('\n');
  });
  const schema = tools.map(t => ({ name: t.name, inputSchema: t.inputSchema }));
  return {
    sections: sections.join('\n') + `\n## Error results\n\nA failed call sets \`isError\`. For example, \`get_finding\` with an unknown ID returns:\n\n\`\`\`json\n${pretty(error)}\n\`\`\`\n`,
    count: tools.length,
    schema: JSON.stringify(schema, null, 2) + '\n',
  };
}

// ---------- config, API, scoring ----------

function configReference() {
  const rows = Object.entries(CONFIG_KEYS).map(([k, spec]) => {
    const def = configGet(DEFAULT_CONFIG, k);
    const range = spec.kind === 'words' ? 'List of words, up to 500, 64 characters each' : `${spec.kind === 'int' ? 'Whole number' : 'Number'} from ${spec.min} to ${spec.max}`;
    return `| \`${k}\` | \`${JSON.stringify(def)}\` | ${range} | ${spec.help} |`;
  });
  return {
    'config-keys': ['| Key | Default | Accepted values | Meaning |', '|---|---|---|---|', ...rows].join('\n'),
    'config-defaults': '```json\n' + JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n```',
  };
}

// What each route does. Generation fails if a route has no entry here or an entry has no route.
const API_HELP = {
  'GET /api/projects': 'Projects with counts and summaries. `?archived=1` lists archived ones.',
  'POST /api/projects': 'Create a project. Body: `{name, summary?}`. 201, or 409 when the name is taken.',
  'POST /api/projects/import': 'Import an export. Body: `{data, as?, merge?}`. Up to 8 MiB.',
  'PATCH /api/projects/:project': 'Change the summary and/or rename. Body: `{summary?, name?}`.',
  'DELETE /api/projects/:project': 'Move the project to the trash. Body: `{confirm}` repeating the name.',
  'POST /api/projects/:project/archive': 'Archive the project.',
  'POST /api/projects/:project/unarchive': 'Bring an archived project back.',
  'GET /api/projects/:project/export': 'The project as an export object.',
  'GET /api/findings/:project/:id': 'One finding with its supersede history and conflicts.',
  'DELETE /api/findings/:project/:id': 'Move a finding to the trash. Returns the trash entry.',
  'POST /api/findings/:project/:id/pin': 'Pin, or unpin with `{pinned: false}`.',
  'POST /api/findings/:project/:id/reinstate': 'Make the finding active again.',
  'GET /api/review': 'The review queue. `?project=` limits it to one project.',
  'POST /api/review/:project/:id': 'Settle a review. Body: `{decision: "approve"|"reject", reason?}`.',
  'PATCH /api/tasks/:project/:id': 'Change text and/or done. Body: `{text?, done?}`.',
  'DELETE /api/tasks/:project/:id': 'Move a task to the trash.',
  'POST /api/tasks/:project/:id/move': 'Move a task. Body: `{position}`, counting from 0.',
  'GET /api/sessions': 'Sessions, newest first. `?project=` and `?limit=` (default 100, at most 1000).',
  'GET /api/stats': 'Counts by status, type and age.',
  'GET /api/config': 'Settings: `{values, keys}`, where `keys` maps each key to its meaning.',
  'PATCH /api/config': 'Change settings. Body: an object of keys; `null` resets a key. All keys are checked before any is written.',
  'GET /api/trash': 'Removed items.',
  'POST /api/trash/:id/restore': 'Put a removed item back.',
  'DELETE /api/trash': 'Empty the trash. Returns `{deleted}`.',
  'POST /api/prune': 'Drop trash and ended sessions older than `retentionDays`.',
  'POST /api/maintain': 'Apply retention. Body: `{apply?}`; without `apply: true` it previews.',
  'GET /api/findings': 'Findings, newest first. Query: `project`, `type`, `status`, `history=1` and `limit` (default 500, at most 5000). With `q`, a search: results carry a `score` and `limit` defaults to 50, at most 200.',
  'POST /api/findings': 'Record a finding. Body: `{project, text, type?, force?, supersedes?, paths?, commit?}`. Its source is `web`. `paths` are relative to the top of the project\'s repository. Listed findings whose linked files changed since `commit` carry `stale: {commit, changed, deleted}`. The same text as a finding in use is refused with 409 and `duplicate`, its id. A finding that reads the same as one in use is refused with 409 and `similar`, a list of `{id, text, score}`, unless `force` is true or `supersedes` names the finding it replaces.',
  'POST /api/suggestions': 'Suggest findings for review. Body: `{project, suggestions: [{text, type?}]}`, up to 20. They wait in the review queue and stay out of search until approved. 201 with `{suggested, skipped}`; duplicates of existing findings are skipped.',
  'PATCH /api/findings/:project/:id': 'Change text, type or links. Body: `{text?, type?, paths?, commit?}`; `type: null` removes the type and `paths: null` the links. `commit` alone moves the link, `"HEAD"` to the current commit.',
  'POST /api/findings/:project/:id/supersede': 'Body: `{byId}`, the newer finding.',
  'POST /api/findings/:project/:id/retract': 'Body: `{reason}`.',
  'POST /api/findings/:project/:id/contradict': 'Body: `{otherId, reason}`.',
  'GET /api/tasks': 'Tasks. `?project=` limits them to one project.',
  'POST /api/tasks': 'Add a task. Body: `{project, text}`.',
  'POST /api/tasks/:project/:id/done': 'Complete a task.',
  'GET /api/graph': 'Nodes and links for the graph view.',
};

function apiReference() {
  const keys = API_ROUTES.map(r => `${r.method} ${r.path}`);
  const missing = keys.filter(k => !API_HELP[k]);
  const extra = Object.keys(API_HELP).filter(k => !keys.includes(k));
  if (missing.length || extra.length) throw new Error(`API_HELP out of step with the routes. Missing: ${missing.join(', ') || 'none'}. Extra: ${extra.join(', ') || 'none'}.`);
  const order = r => [r.path.replace(/:.*$/, ''), ['GET', 'POST', 'PATCH', 'DELETE'].indexOf(r.method)];
  const sorted = [...API_ROUTES].sort((a, b) => a.path.split('/')[2].localeCompare(b.path.split('/')[2], 'en') || a.path.length - b.path.length || order(a)[1] - order(b)[1]);
  return ['| Method | Path | Effect |', '|---|---|---|', '| GET | `/api/events` | Server-sent events: `data: changed` whenever store files change. |',
    ...sorted.map(r => `| ${r.method} | \`${r.path}\` | ${API_HELP[`${r.method} ${r.path}`]} |`)].join('\n');
}

function decayTable() {
  const label = { decision: 'A choice and the reason for it', pattern: 'A repeatable technique', pitfall: 'A recurring trap', workaround: 'A temporary escape hatch', bug: 'A known defect', context: 'Background likely to change', untagged: 'A general note' };
  const order = ['decision', 'pattern', 'pitfall', 'workaround', 'bug', 'context', 'untagged'];
  const missing = Object.keys(HALF_LIFE).filter(k => !order.includes(k));
  if (missing.length) throw new Error('Half-life table lacks: ' + missing.join(', '));
  const weight = (h, days) => (h ? Math.max(0.05, 0.5 ** (days / h)) : 1).toFixed(2);
  return ['| Type | Suitable for | Half-life | Weight at 30 days | 1 year |', '|---|---|---:|---:|---:|',
    ...order.map(k => `| ${k === 'untagged' ? 'Untyped' : k} | ${label[k]} | ${HALF_LIFE[k] ? HALF_LIFE[k] + ' days' : 'No age penalty'} | ${weight(HALF_LIFE[k], 30)} | ${weight(HALF_LIFE[k], 365)} |`)].join('\n');
}

const relevanceSnapshot = join(ROOT, 'scripts/reference-relevance.md');
async function recordRelevance() {
  process.env.TZ = 'UTC';
  const { evaluate, fixture, fixtureStore } = await import('../test/relevance.ts');
  const { store, keyOf, close } = fixtureStore();
  try {
    const groups = [['All', () => true], ['Dev split', q => q.split === 'dev'], ['Held-out split', q => q.split === 'held-out'],
      ...[...new Set(fixture.queries.map(q => q.kind))].map(k => [k[0].toUpperCase() + k.slice(1), q => q.kind === k])];
    const f = n => n.toFixed(3);
    const rows = groups.map(([name, filter]) => {
      const a = evaluate(store, keyOf, false, filter);
      const b = evaluate(store, keyOf, true, filter);
      return `| ${name} | ${a.queries} | ${f(a.mrr)} | ${f(b.mrr)} | ${f(a.ndcg)} | ${f(b.ndcg)} | ${f(a.top1)} | ${f(b.top1)} |`;
    });
    const table = `Measured with Node.js ${process.versions.node} and SQLite ${process.versions.sqlite}.\n\n${fixture.findings.length} findings and ${fixture.queries.length} queries in \`test/fixtures/relevance.json\`.\n\n| Queries | n | MRR@10 exact | MRR@10 expanded | nDCG@10 exact | nDCG@10 expanded | Top-1 exact | Top-1 expanded |\n|---|---:|---:|---:|---:|---:|---:|---:|\n${rows.join('\n')}\n`;
    writeFileSync(relevanceSnapshot, table);
  } finally { close(); }
}

// ---------- agents ----------

function agentPages() {
  const pages = {};
  const rows = [];
  for (const c of Object.values(CLIENTS)) {
    const scopes = Object.keys(c.scopes);
    const written = { project: '—', user: '—' };
    const ruleFiles = [];
    const parts = [`<!-- Written by scripts/gen-reference.mjs from src/cli/clients.ts. Do not edit. -->`, `# ${c.name}`, '',
      `\`vg install ${c.id}\` configures ${c.name}. It previews every change and writes nothing until you add \`--apply\`. Existing files are merged, not replaced, and backed up before they change. The paths and formats were checked against the client's documentation on ${c.verified}.`, '',
      `| | |`, `|---|---|`, `| Scopes | ${scopes.join(', ')} |`, `| Automatic context | ${c.hooks} |`, `| Instructions with \`--rules\` | ${Object.keys(c.rules ?? {}).join(', ') || 'none'} |`, ''];
    if (c.notes?.length) parts.push(...c.notes.map(n => `> [!NOTE]\n> ${n}\n`));
    for (const scope of scopes) {
      const box = sandbox(`agent-${c.id}-${scope}`);
      const run = (rules) => {
        const r = vg(box, ['install', c.id, '--scope', scope, ...(rules ? ['--rules'] : []), '--json']);
        if (r.status !== 0) throw new Error(`vg install ${c.id} --scope ${scope} failed: ${r.stderr}`);
        return JSON.parse(box.n.apply(r.stdout));
      };
      const plain = run(false);
      const withRules = c.rules?.[scope] ? run(true) : undefined;
      parts.push(`## ${scope === 'project' ? 'Project scope' : 'User scope'}`, '', '```sh', `vg install ${c.id} --scope ${scope}${withRules ? ' --rules' : ''} --apply`, '```', '');
      parts.push(scope === 'project' ? 'Run it in the project folder. ' + 'The files below are written there, shown as they look in a project with no earlier configuration:' : 'The files below are written in your home folder, shown as they look when they did not exist before:', '');
      const files = (withRules ?? plain).files;
      written[scope] = plain.files.map(f => '`' + f.path.replace(/^~\/work\/billing\//, '') + '`').join(', ');
      for (const f of files) if (!plain.files.some(p => p.path === f.path)) ruleFiles.push('`' + f.path.replace(/^~\/work\/billing\//, '') + '`' + (scopes.length > 1 ? ` (${scope})` : ''));
      for (const f of files) {
        const lang = f.path.endsWith('.json') ? 'json' : f.path.endsWith('.toml') ? 'toml' : f.path.endsWith('.yaml') || f.path.endsWith('.yml') ? 'yaml' : f.path.endsWith('.md') ? 'markdown' : 'text';
        const body = f.changes !== undefined ? JSON.stringify(Object.fromEntries(f.changes.map(c => [c.path[0], c.value])), null, 2) : (f.text ?? '').trimEnd();
        const rule = withRules && !plain.files.some(p => p.path === f.path) ? ' (with `--rules`)' : '';
        parts.push(`\`${f.path}\`${rule}`, '', '```' + lang, body, '```', '');
      }
    }
    rows.push(`| [\`${c.id}\`](agents/${c.id}.md) | ${written.project} | ${written.user} | ${ruleFiles.join(', ') || 'none'} |`);
    pages[`docs/agents/${c.id}.md`] = parts.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  }
  const table = ['| Client | Project scope | User scope | `--rules` |', '|---|---|---|---|', ...rows].join('\n');
  return { pages, table, rules: '```markdown\n' + RULES_TEXT.trimEnd() + '\n```' };
}

// ---------- store files ----------

function storeExample() {
  const box = sandbox('files');
  const run = (...args) => { const r = vg(box, [...args, '--json']); if (r.status) throw new Error(r.stderr); return JSON.parse(r.stdout || 'null'); };
  run('project', 'add', 'billing', 'Invoice reconciliation. Settlement files arrive from the bank each night.');
  const a = run('add-finding', 'billing', 'Reconcile invoices after settlement', '--type', 'decision');
  const b = run('add-finding', 'billing', 'Reconcile invoices nightly at 02:00 UTC', '--type', 'decision');
  run('supersede', 'billing', a.id, b.id);
  const c = run('add-finding', 'billing', 'Settlement files may arrive on Sundays', '--type', 'context', '--confidence', '0.3');
  run('finding', 'pin', 'billing', b.id);
  const d = run('add-finding', 'billing', 'Card retries count against the issuer limit', '--type', 'pitfall', '--source', 'incident-142');
  const e = run('add-finding', 'billing', 'Retries are free', '--type', 'pitfall');
  run('contradict', 'billing', e.id, d.id, 'The card network docs say otherwise');
  const t1 = run('tasks', 'add', 'billing', 'Check settlement dates');
  run('tasks', 'add', 'billing', 'Write the reconciliation runbook');
  run('tasks', 'done', 'billing', t1.id);
  const t3 = run('tasks', 'add', 'billing', 'Temporary task');
  run('tasks', 'remove', 'billing', t3.id);
  const s = run('session', 'start', 'billing');
  run('session', 'end', s.session.id, 'Schedule settled; runbook next.');
  run('config', 'set', 'retentionDays', '60');
  void c;
  const file = p => box.n.apply(readFileSync(join(box.store, p), 'utf8')).trimEnd();
  const sessions = readdirSync(join(box.store, '.sessions')).filter(f => f.endsWith('.json'));
  const trash = readdirSync(join(box.store, '.trash')).sort();
  const trashFiles = trash.flatMap(t => {
    const p = join(box.store, '.trash', t);
    try { return readdirSync(p).sort().map(f => join('.trash', t, f)); } catch { return [join('.trash', t)]; }
  });
  const tree = readdirSync(box.store, { recursive: true }).map(p => p.replaceAll('\\', '/'))
    .filter(p => !p.startsWith('.git') && !p.includes('.index.db') && !p.endsWith('.lock')).sort();
  const show = (p, lang) => `\`${box.n.apply(p.replaceAll('\\', '/'))}\`\n\n\`\`\`${lang}\n${lang === 'json' ? pretty(file(p)) : file(p)}\n\`\`\``;
  return [
    'The store after recording two decisions (the first superseded by the second, which is pinned), a low-confidence finding waiting for review, two pitfalls in conflict, three tasks (one done, one removed), one ended session and one setting:', '',
    '```text', '~/.verdigris/', ...tree.map(p => '  ' + box.n.apply(p)), '```', '',
    show('billing/summary.md', 'markdown'), '', show('billing/FINDINGS.md', 'markdown'), '', show('billing/tasks.md', 'markdown'), '',
    show(join('.sessions', sessions[0]), 'json'), '', ...trashFiles.filter(f => f.endsWith('.json')).map(f => show(f, 'json') + '\n'), show('config.json', 'json'),
  ].join('\n');
}

// ---------- write or check ----------

const regions = {};
const files = {};

if (process.argv.includes('--record-relevance')) {
  await recordRelevance();
  process.exit(0);
}
const cli = runCliScenario();
Object.assign(regions, cliCommands(cli));
const mcp = mcpReference(await runMcp());
regions['mcp-tools'] = mcp.sections;
regions['mcp-count'] = `The server offers ${mcp.count} tools.`;
files['docs/reference/mcp-tools.json'] = mcp.schema;
Object.assign(regions, configReference());
regions['api-routes'] = apiReference();
regions['decay-table'] = decayTable();
regions['relevance'] = readFileSync(relevanceSnapshot, 'utf8').trimEnd();
const agents = agentPages();
Object.assign(files, agents.pages);
regions['agents-table'] = agents.table;
regions['agents-rules'] = agents.rules;
regions['store-example'] = storeExample();

const stale = [];
const used = new Set();
const mdFiles = ['README.md', 'CONTRIBUTING.md', ...walk('docs').filter(f => f.endsWith('.md'))];
for (const rel of mdFiles) {
  if (files[rel]) continue;
  const path = join(ROOT, rel);
  const before = readFileSync(path, 'utf8');
  const after = before.replace(/(<!-- generated:([\w-]+) -->\n)(?:[\s\S]*?\n)?(<!-- \/generated:\2 -->)/g, (m, open, name, close) => {
    if (!(name in regions)) throw new Error(`${rel} asks for an unknown generated region: ${name}`);
    used.add(name);
    return open + regions[name] + '\n' + close;
  });
  if (after !== before) { stale.push(rel); if (!CHECK) writeFileSync(path, after); }
}
const unused = Object.keys(regions).filter(r => !used.has(r) && !mdFiles.some(f => readFileSync(join(ROOT, f), 'utf8').includes(`<!-- generated:${r} -->`)));
if (unused.length) console.error('Regions not placed in any page: ' + unused.join(', '));
for (const [rel, text] of Object.entries(files)) {
  const path = join(ROOT, rel);
  if (!existsSync(path) || readFileSync(path, 'utf8') !== text) { stale.push(rel); if (!CHECK) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); } }
}
// Generated agent pages for clients that no longer exist.
for (const f of walk('docs/agents')) if (f.endsWith('.md') && !files[f]) { stale.push(f + ' (no such client)'); if (!CHECK) rmSync(join(ROOT, f)); }

function walk(dir) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(dir, e.name)) : [relative(ROOT, join(abs, e.name)).replaceAll('\\', '/')]);
}

if (CHECK) {
  if (stale.length) { console.error('Generated reference is stale in: ' + stale.join(', ') + '\nRun: node --no-warnings --experimental-strip-types scripts/gen-reference.mjs'); process.exit(1); }
  console.log('Generated reference is up to date.');
} else console.log(stale.length ? 'Updated: ' + stale.join(', ') : 'Nothing to update.');
