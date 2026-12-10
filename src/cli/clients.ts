// The agents vg install can configure, and where each one reads its MCP servers,
// hooks and instructions. Every path and format here was checked against the agent's
// own documentation on the date given; docs-input/agent-support.md lists the pages.

import { homedir } from 'node:os';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import { SurfaceError } from './errors.ts';
import { envValue as env } from '../core/env.ts';
import { MCP_ARGS, MCP_COMMAND, hooksEdit, mcpEdit, object, problem, runsVerdigris, type Change } from './init.ts';

export type Scope = 'project' | 'user';

export interface ClientSpec {
  id: string;
  name: string;
  verified: string;           // date the docs were checked
  hooks: string;              // what automatic context the client gets, for --list
  scopes: Partial<Record<Scope, (base: string, capture: boolean) => Change[]>>;
  capture?: boolean;          // has a stop hook that can ask the agent to suggest findings
  rules?: Partial<Record<Scope, (base: string) => Change>>;
  notes?: string[];           // shown with every preview
}

const VERIFIED = '2026-12-07';
const PROMPT_AND_START = 'prompt and session start';

// A short instruction for agents that read a rules or instructions file. The project
// name is the folder name, as the hooks use it.
export const RULES_TEXT = `## Verdigris memory

This project's findings, decisions and tasks are kept in Verdigris, available as the \`verdigris\` MCP server. The project name is this folder's name.

- Before starting on a topic, call \`search_knowledge\` with a few words about it.
- When you learn something non-obvious (a decision, pitfall, pattern or bug), record it with \`add_finding\`.
- Check open work with \`get_tasks\` and mark it done with \`complete_task\`.
- At the end of a session, call \`session_end\` with a short summary and pass \`suggestions\`: findings from this session worth keeping. They wait for the user's approval.
`;

type Edit = Extract<Change, { kind: 'json' }>['edit'];
const json = (file: string, key: string, edit: Edit): Change => ({ kind: 'json', file, key, edit });
const standard = (file: string, keys = ['mcpServers'], entry: Record<string, unknown> = { command: MCP_COMMAND, args: MCP_ARGS }) =>
  json(file, keys.join('.'), mcpEdit(keys, entry, runsVerdigris));
const block = (file: string): Change => ({ kind: 'block', file, key: 'instructions', content: RULES_TEXT });
const create = (file: string, content: string): Change => ({ kind: 'create', file, key: 'instructions', content, existing: 'keep' });

// With --capture, the Stop hook asks the agent once per session to suggest findings.
const claudeEvents = (capture: boolean): Record<string, string> =>
  ({ UserPromptSubmit: 'prompt', SessionStart: 'session-start', ...(capture ? { Stop: 'stop' } : {}) });

export const CLIENTS: Record<string, ClientSpec> = {
  claude: {
    id: 'claude', name: 'Claude Code', verified: VERIFIED, hooks: PROMPT_AND_START, capture: true,
    scopes: {
      project: (b, capture) => [standard(join(b, '.mcp.json')), json(join(b, '.claude', 'settings.json'), 'hooks', hooksEdit(['hooks'], claudeEvents(capture)))],
      user: (b, capture) => [standard(join(env('CLAUDE_CONFIG_DIR') ?? b, '.claude.json')), json(join(env('CLAUDE_CONFIG_DIR') ?? join(b, '.claude'), 'settings.json'), 'hooks', hooksEdit(['hooks'], claudeEvents(capture)))],
    },
    rules: { project: (b) => block(join(b, 'CLAUDE.md')), user: (b) => block(join(env('CLAUDE_CONFIG_DIR') ?? join(b, '.claude'), 'CLAUDE.md')) },
    notes: ['Close the client before installing at user scope, since it rewrites ~/.claude.json itself.'],
  },
  codex: {
    id: 'codex', name: 'Codex CLI', verified: VERIFIED, hooks: PROMPT_AND_START + ', after you trust them with /hooks',
    scopes: {
      project: (b) => [{ kind: 'toml-mcp', file: join(b, '.codex', 'config.toml'), key: 'mcp_servers' }, json(join(b, '.codex', 'hooks.json'), 'hooks', hooksEdit(['hooks'], { UserPromptSubmit: 'prompt', SessionStart: 'session-start' }))],
      user: (b) => [{ kind: 'toml-mcp', file: join(b, 'config.toml'), key: 'mcp_servers' }, json(join(b, 'hooks.json'), 'hooks', hooksEdit(['hooks'], { UserPromptSubmit: 'prompt', SessionStart: 'session-start' }))],
    },
    rules: { project: (b) => block(join(b, 'AGENTS.md')), user: (b) => block(join(b, 'AGENTS.md')) },
    notes: ['Codex reads project configuration only in projects you have trusted.', 'Codex runs a new hook only after you review and trust it: run /hooks in Codex.'],
  },
  gemini: {
    id: 'gemini', name: 'Gemini CLI', verified: VERIFIED, hooks: PROMPT_AND_START,
    scopes: {
      project: (b) => geminiChanges(join(b, '.gemini', 'settings.json')),
      user: (b) => geminiChanges(join(b, '.gemini', 'settings.json')),
    },
    rules: { project: (b) => block(join(b, 'GEMINI.md')), user: (b) => block(join(b, '.gemini', 'GEMINI.md')) },
    notes: ['Gemini CLI warns before it first runs a project hook.'],
  },
  copilot: {
    id: 'copilot', name: 'GitHub Copilot in VS Code', verified: VERIFIED,
    hooks: 'none installed: hooks are in preview and the docs do not show a prompt hook adding context',
    scopes: {
      project: (b) => [standard(join(b, '.mcp.json'), ['mcpServers'], { type: 'stdio', command: MCP_COMMAND, args: MCP_ARGS, tools: ['*'] })],
      user: (b) => [standard(join(b, 'mcp-config.json'), ['mcpServers'], { type: 'stdio', command: MCP_COMMAND, args: MCP_ARGS, tools: ['*'] })],
    },
    rules: { project: (b) => block(join(b, '.github', 'copilot-instructions.md')) },
    notes: ['MCP only: no hooks are installed for this client.', 'VS Code offers the workspace .mcp.json only with the chat.mcp.workspaceRootConfig.enabled setting; the user file is read by the Copilot agent.'],
  },
  cline: {
    id: 'cline', name: 'Cline CLI', verified: VERIFIED, hooks: 'none: Cline hooks are SDK plugins, not commands',
    scopes: { user: (b) => [standard(b, ['mcpServers'], { command: MCP_COMMAND, args: MCP_ARGS, disabled: false })] },
    rules: { user: () => create(join(homedir(), 'Documents', 'Cline', 'Rules', 'verdigris.md'), RULES_TEXT) },
    notes: ['MCP only: no hooks are installed for this client.', 'This is the Cline CLI file. In the editor extension, add the same entry from the MCP Servers panel.'],
  },
  continue: {
    id: 'continue', name: 'Continue', verified: VERIFIED, hooks: 'none: not offered by Continue',
    scopes: { project: (b) => [{ kind: 'create', file: join(b, '.continue', 'mcpServers', 'verdigris.yaml'), key: 'mcpServers', existing: 'error', content: CONTINUE_YAML }] },
    rules: { project: (b) => create(join(b, '.continue', 'rules', 'verdigris.md'), `---\nname: Verdigris memory\nalwaysApply: true\n---\n\n${RULES_TEXT}`) },
    notes: ['MCP only: no hooks are installed for this client.', 'Continue uses MCP tools in agent mode only.'],
  },
  devin: {
    id: 'devin', name: 'Devin CLI and Devin Desktop (formerly Windsurf)', verified: VERIFIED, hooks: PROMPT_AND_START,
    scopes: {
      project: (b) => [standard(join(b, '.devin', 'mcp_config.json')), json(join(b, '.devin', 'hooks.v1.json'), 'hooks', hooksEdit([], { UserPromptSubmit: 'prompt', SessionStart: 'session-start' }))],
      user: (b) => [standard(join(b, 'mcp_config.json')), json(join(b, 'config.json'), 'hooks', hooksEdit(['hooks'], { UserPromptSubmit: 'prompt', SessionStart: 'session-start' }))],
    },
    rules: { project: (b) => create(join(b, '.devin', 'rules', 'verdigris.md'), `---\ndescription: "Verdigris memory"\ntrigger: always_on\n---\n\n${RULES_TEXT}`) },
    notes: ['The prompt hooks are documented for Devin CLI; Devin Desktop documents the same hooks file without saying whether hooks can add context.'],
  },
  kiro: {
    id: 'kiro', name: 'Kiro', verified: VERIFIED, hooks: 'none installed: the prompt hook trigger name is not documented',
    scopes: {
      project: (b) => [standard(join(b, '.kiro', 'settings', 'mcp.json'))],
      user: (b) => [standard(join(b, '.kiro', 'settings', 'mcp.json'))],
    },
    rules: {
      project: (b) => create(join(b, '.kiro', 'steering', 'verdigris.md'), `---\ninclusion: always\n---\n\n${RULES_TEXT}`),
      user: (b) => create(join(b, '.kiro', 'steering', 'verdigris.md'), `---\ninclusion: always\n---\n\n${RULES_TEXT}`),
    },
    notes: ['MCP only: no hooks are installed for this client.'],
  },
  opencode: {
    id: 'opencode', name: 'opencode', verified: VERIFIED, hooks: 'none: opencode extends through plugins, not commands',
    scopes: {
      project: (b) => opencodeChanges(join(b, 'opencode.json')),
      user: (b) => opencodeChanges(join(b, 'opencode.json')),
    },
    rules: { project: (b) => block(join(b, 'AGENTS.md')), user: (b) => block(join(b, 'AGENTS.md')) },
    notes: ['MCP only: no hooks are installed for this client.'],
  },
  roo: {
    id: 'roo', name: 'Roo Code', verified: VERIFIED, hooks: 'none: not offered by Roo Code',
    scopes: { project: (b) => [standard(join(b, '.roo', 'mcp.json'))] },
    notes: ['MCP only: no hooks are installed for this client.'],
  },
};

const CONTINUE_YAML = `name: Verdigris
version: 0.0.1
schema: v1
mcpServers:
  - name: verdigris
    command: ${MCP_COMMAND}
    args:
${MCP_ARGS.map((a) => `      - ${a}`).join('\n')}
`;

// Gemini CLI calls the prompt event BeforeAgent.
function geminiChanges(file: string): Change[] {
  return [standard(file), json(file, 'hooks', hooksEdit(['hooks'], { BeforeAgent: 'prompt', SessionStart: 'session-start' }))];
}

// opencode keeps servers under mcp.servers, each with the command as one array.
function opencodeChanges(file: string): Change[] {
  return [json(file, 'mcp.servers', (data, f) => {
    if (data.mcp !== undefined) {
      const mcp = object(data.mcp, f, 'mcp');
      const old = Object.entries(mcp).find(([k, v]) => k !== 'servers' && v && typeof v === 'object' && ('command' in v || 'type' in v));
      if (old) throw problem(f, 'mcp', 'servers are listed in the older layout; move them under mcp.servers first');
    }
    mcpEdit(['mcp', 'servers'], { type: 'local', command: [MCP_COMMAND, ...MCP_ARGS] },
      (e) => JSON.stringify(e.command) === JSON.stringify([MCP_COMMAND, ...MCP_ARGS]))(data, f);
  })];
}

// The folder each scope's files are relative to. Clients with their own home
// variable honour it, as the client itself does.
function base(client: string, scope: Scope): string {
  if (scope === 'project') return process.cwd();
  const home = homedir();
  switch (client) {
    case 'codex': return env('CODEX_HOME') ?? join(home, '.codex');
    case 'copilot': return env('COPILOT_HOME') ?? join(home, '.copilot');
    case 'cline': return env('CLINE_MCP_SETTINGS_PATH') ?? join(home, '.cline', 'data', 'settings', 'cline_mcp_settings.json');
    case 'devin': return join(home, '.config', 'devin');
    case 'opencode': return join(home, '.config', 'opencode');
    default: return home;
  }
}

export interface InstallPlan { client: ClientSpec; scope: Scope; changes: Change[]; notes: string[] }

export function planInstall(client: string, scope: string | undefined, rules: boolean, capture = false): InstallPlan {
  const spec = CLIENTS[client];
  if (!spec) throw new SurfaceError(`Unknown client "${client}". Known clients: ${Object.keys(CLIENTS).join(', ')}. See vg install --list.`, 2);
  const scopes = Object.keys(spec.scopes) as Scope[];
  const chosen = (scope ?? (scopes.includes('project') ? 'project' : scopes[0]!)) as Scope;
  if (chosen !== 'project' && chosen !== 'user') throw new SurfaceError('--scope must be project or user.', 2);
  if (!spec.scopes[chosen]) throw new SurfaceError(`${spec.name} is configured at ${scopes.join(' or ')} scope only.`, 2);
  if (chosen === 'project' && realpathSync.native(process.cwd()) === realpathSync.native(homedir())) {
    throw new SurfaceError('Run this from a project folder, or use --scope user to configure every project.', 2);
  }
  const at = base(client, chosen);
  const changes = spec.scopes[chosen]!(at, capture && !!spec.capture);
  const notes = [...(spec.notes ?? [])];
  if (capture && !spec.capture) notes.push(`${spec.name} has no documented stop hook that can ask the agent to continue, so --capture adds nothing. The agent can still suggest findings with session_end or suggest_findings.`);
  if (rules) {
    const rule = spec.rules?.[chosen];
    if (rule) changes.push(rule(at));
    else notes.push(`No instructions file is documented for ${spec.name} at ${chosen} scope, so --rules adds nothing.`);
  }
  return { client: spec, scope: chosen, changes, notes };
}

export function listClients() {
  return Object.values(CLIENTS).map((c) => ({
    id: c.id, name: c.name, scopes: Object.keys(c.scopes), hooks: c.hooks,
    rules: Object.keys(c.rules ?? {}), verified: c.verified,
  }));
}

export function describeClients(rows: ReturnType<typeof listClients>): string {
  const w = Math.max(...rows.map((r) => r.id.length)) + 2;
  return rows.map((r) => `${r.id.padEnd(w)}${r.name}\n${' '.repeat(w)}scopes: ${r.scopes.join(', ')}; hooks: ${r.hooks}; rules: ${r.rules.length ? r.rules.join(', ') : 'none'}; docs checked ${r.verified}`).join('\n') +
    '\n\nAny other MCP client: run "verdigris mcp" as a stdio server. See docs/agents.md.';
}
