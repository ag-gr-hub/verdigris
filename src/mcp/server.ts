import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadStore, findingTypes, summary } from '../cli/store.js';

export async function serve() {
  const store = await loadStore();
  const server = new McpServer({ name: 'verdigris', version: '0.1.0' });
  const string = z.string().trim().min(1);
  const project = string;
  const id = string;
  const type = z.enum(findingTypes).optional();
  const status = z.enum(['active','superseded','retracted','contradicted']).optional();
  const result = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }] });
  server.tool('search_knowledge', 'Search indexed memory', { query: string, project: project.optional(), type, status, limit: z.number().int().positive().optional(), includeHistory: z.boolean().optional() }, ({ query, ...opts }) => result(store.search(query, opts)));
  server.tool('add_finding', 'Record a finding', { project, text: string, type, source: string.optional() }, ({ project, text, ...opts }) => result(store.addFinding(project, text, opts)));
  server.tool('get_findings', 'List findings', { project, status }, ({ project, status }) => result(store.getFindings(project, { status })));
  server.tool('get_project_summary', 'Read a project summary', { project }, ({ project }) => result(summary(store, project)));
  server.tool('add_task', 'Record a task', { project, text: string }, ({ project, text }) => result(store.addTask(project, text)));
  server.tool('complete_task', 'Mark a task done', { project, id }, ({ project, id }) => { store.completeTask(project, id); return result({ id }); });
  server.tool('get_tasks', 'List tasks', { project }, ({ project }) => result(store.getTasks(project)));
  server.tool('session_start', 'Start a session', { project: project.optional() }, ({ project }) => result(store.startSession(project)));
  server.tool('session_end', 'Close a session', { id, summary: string }, ({ id, summary }) => { store.endSession(id, summary); return result({ id }); });
  server.tool('supersede_finding', 'Replace a finding', { project, id, byId: id }, ({ project, id, byId }) => { store.supersede(project, id, byId); return result({ id }); });
  server.tool('contradict_finding', 'Record a conflicting finding', { project, id, otherId: id, reason: string }, ({ project, id, otherId, reason }) => {
    store.contradict(project, id, otherId, reason);
    return result({ id });
  });
  server.tool('retract_finding', 'Retract a finding', { project, id, reason: string }, ({ project, id, reason }) => { store.retract(project, id, reason); return result({ id }); });
  await server.connect(new StdioServerTransport());
}
