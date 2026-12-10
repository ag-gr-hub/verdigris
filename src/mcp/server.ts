import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { SimilarFinding } from '../core/records.ts';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { EXIT, SurfaceError, describeError } from '../cli/errors.ts';
import { z } from 'zod';
import { loadStore, findingTypes } from '../cli/store.ts';
import { MAX_PATH, MAX_PATHS } from '../core/links.ts';
import { MAX_SUGGESTIONS, MAX_TEXT } from '../core/store.ts';

export async function serve() {
  const store = await loadStore();
  const server = new McpServer({ name: 'verdigris', version: '0.1.0' });
  const string = z.string().max(MAX_TEXT).trim().min(1);
  const project = string;
  const id = string;
  const paths = z.array(z.string().min(1).max(MAX_PATH)).max(MAX_PATHS);
  const commit = string.regex(/^[0-9a-fA-F]{7,40}$/);
  const type = z.enum(findingTypes, { error: 'Invalid finding type' }).optional();
  const status = z.enum(['active','superseded','retracted','contradicted'], { error: 'Invalid status' }).optional();
  const result = (read: () => unknown) => {
    try { return { content: [{ type: 'text' as const, text: JSON.stringify(read()) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text' as const, text: describeError(error).message }] }; }
  };
  const confirmed = (name: string, confirm: string) => {
    if (confirm !== name) throw new SurfaceError('confirm must repeat the project name exactly.', EXIT.invalid);
  };

  // Projects
  server.tool('list_projects', 'List projects (archived: true lists archived ones)', { archived: z.boolean().optional() }, ({ archived }) => result(() => archived ? store.listArchived() : store.listProjects()));
  server.tool('add_project', 'Create a project', { project, summary: z.string().max(8000).optional() }, ({ project, summary }) => result(() => { store.addProject(project, summary); return { project }; }));
  server.tool('get_project_summary', 'Read a project summary', { project }, ({ project }) => result(() => store.getSummary(project) ?? ''));
  server.tool('set_project_summary', 'Replace a project summary', { project, summary: z.string().max(8000) }, ({ project, summary }) => result(() => { store.setSummary(project, summary); return { project }; }));
  server.tool('rename_project', 'Rename a project', { project, to: string }, ({ project, to }) => result(() => { store.renameProject(project, to); return { project: to }; }));
  server.tool('archive_project', 'Archive a project: hidden from search and hooks, files kept', { project }, ({ project }) => result(() => { store.archiveProject(project); return { project }; }));
  server.tool('unarchive_project', 'Bring an archived project back', { project }, ({ project }) => result(() => { store.unarchiveProject(project); return { project }; }));
  server.tool('delete_project', 'Move a project to the trash. confirm must repeat the project name', { project, confirm: string }, ({ project, confirm }) => result(() => { confirmed(project, confirm); return store.deleteProject(project); }));
  server.tool('export_project', 'Export a project as JSON', { project }, ({ project }) => result(() => store.exportProject(project)));
  server.tool('import_project', 'Import a project export (data is the JSON text)', { data: z.string().max(4_000_000), as: string.optional(), merge: z.boolean().optional() }, ({ data, as, merge }) => result(() => {
    let parsed: unknown;
    try { parsed = JSON.parse(data); } catch { throw new SurfaceError('data is not valid JSON.', EXIT.invalid); }
    return store.importProject(parsed, { as, merge });
  }));

  // Findings
  server.tool('search_knowledge', 'Search indexed memory', { query: string, project: project.optional(), type, status, limit: z.number().int().positive().optional(), includeHistory: z.boolean().optional(), exact: z.boolean().optional() }, ({ query, exact, ...opts }) => result(() => store.search(query, { ...opts, expand: !exact })));
  server.tool('add_finding', 'Record a finding. paths names the files or folders it is about, relative to the top of the repository (never absolute), so it can be flagged when they change; commit is the commit it was true at, HEAD of the project\'s repository by default. A confidence below the configured threshold sends it to review. The same text as a finding already there is refused with its id. A finding that reads the same as one already there, apart from wording, is refused with the close ones: if the new one replaces one of them, call again with supersedes set to its id; if it is a different finding after all, call again with force: true',
    { project, text: string, type, source: string.optional(), confidence: z.number().min(0).max(1).optional(), force: z.boolean().optional(), supersedes: id.optional(), paths: paths.optional(), commit: commit.optional() },
    ({ project, text, ...opts }) => result(() => {
      try { return store.addFinding(project, text, opts); }
      catch (error) {
        const similar = (error as { details?: { similar?: SimilarFinding[] } }).details?.similar;
        if (!similar) throw error;
        throw new SurfaceError(`Not recorded: ${project} has a finding that reads the same: ${JSON.stringify(similar)}. Call again with supersedes: "${similar[0]!.id}" if the new finding replaces it, or with force: true if it is a different finding.`, EXIT.conflict);
      }
    }));
  server.tool('get_findings', 'List findings', { project, status }, ({ project, status }) => result(() => store.getFindings(project, { status })));
  server.tool('get_finding', 'One finding with its supersede history and conflicts', { project, id }, ({ project, id }) => result(() => store.findingHistory(project, id)));
  server.tool('edit_finding', 'Change the text or type of a finding (type "none" removes it), or the files it is linked to: paths replaces them (an empty list unlinks it), and commit alone moves the link to that commit, or to the current one with "HEAD", once you have checked the finding still holds',
    { project, id, text: string.optional(), type: z.enum([...findingTypes, 'none']).optional(), paths: paths.optional(), commit: z.union([commit, z.literal('HEAD')]).optional() },
    ({ project, id, text, type, paths, commit }) => result(() => {
      if (text === undefined && type === undefined && paths === undefined && commit === undefined) throw new SurfaceError('Nothing to change: give text, type, paths or commit.', EXIT.invalid);
      return store.updateFinding(project, id, {
        ...(text !== undefined && { text }), ...(type !== undefined && { type: type === 'none' ? null : type }),
        ...(paths !== undefined && { paths: paths.length ? paths : null }), ...(commit !== undefined && { commit }),
      });
    }));
  server.tool('pin_finding', 'Pin a finding as a truth that never decays, or unpin it', { project, id, pinned: z.boolean().optional() }, ({ project, id, pinned }) => result(() => store.setPinned(project, id, pinned ?? true)));
  server.tool('reinstate_finding', 'Make a superseded, retracted or contradicted finding active again', { project, id }, ({ project, id }) => result(() => store.reinstate(project, id)));
  server.tool('remove_finding', 'Move a finding to the trash', { project, id }, ({ project, id }) => result(() => store.removeFinding(project, id)));
  server.tool('supersede_finding', 'Replace a finding', { project, id, byId: id }, ({ project, id, byId }) => result(() => { store.supersede(project, id, byId); return { id }; }));
  server.tool('contradict_finding', 'Record a conflicting finding', { project, id, otherId: id, reason: string }, ({ project, id, otherId, reason }) => result(() => {
    store.contradict(project, id, otherId, reason);
    return { id };
  }));
  server.tool('retract_finding', 'Retract a finding', { project, id, reason: string }, ({ project, id, reason }) => result(() => { store.retract(project, id, reason); return { id }; }));
  server.tool('review_queue', 'Findings waiting for review: suggestions, low confidence, flagged or contradicted', { project: project.optional() }, ({ project }) => result(() => store.reviewQueue(project)));
  server.tool('review_finding', 'Approve (keep; a suggestion becomes active and searchable; wins its conflicts) or reject (retract) a finding in review', { project, id, decision: z.enum(['approve', 'reject']), reason: string.optional() }, ({ project, id, decision, reason }) => result(() => store.resolveReview(project, id, decision, reason)));

  // Tasks
  server.tool('add_task', 'Record a task', { project, text: string }, ({ project, text }) => result(() => store.addTask(project, text)));
  server.tool('complete_task', 'Mark a task done', { project, id }, ({ project, id }) => result(() => { store.completeTask(project, id); return { id }; }));
  server.tool('get_tasks', 'List tasks', { project }, ({ project }) => result(() => store.getTasks(project)));
  server.tool('edit_task', 'Change task text, or reopen it with done: false', { project, id, text: string.optional(), done: z.boolean().optional() }, ({ project, id, text, done }) => result(() => store.updateTask(project, id, { text, done })));
  server.tool('move_task', 'Move a task to a position, counting from 0', { project, id, position: z.number().int().min(0) }, ({ project, id, position }) => result(() => store.moveTask(project, id, position)));
  server.tool('remove_task', 'Move a task to the trash', { project, id }, ({ project, id }) => result(() => store.removeTask(project, id)));

  // Sessions
  server.tool('session_start', 'Start a session', { project: project.optional() }, ({ project }) => result(() => store.startSession(project)));
  // Suggestions are how an agent hands over what it learned without deciding for the user:
  // they wait in the review queue and stay out of search until someone approves them.
  const suggestions = z.array(z.object({ text: string, type, project: project.optional() })).max(MAX_SUGGESTIONS);
  server.tool('session_end', 'Close a session with a handoff summary for next time. Also pass suggestions: up to 20 findings worth keeping from this session (decisions made, pitfalls hit, patterns found), each one self-contained sentence. They go to the review queue for the user to approve; they are not searchable until approved. Leave out anything already recorded or only true for this session.',
    { id, summary: string, suggestions: suggestions.optional() }, ({ id, summary, suggestions }) => result(() => store.endSession(id, summary, suggestions)));
  server.tool('suggest_findings', 'Suggest findings for the user to review, without making them active: use this instead of add_finding when you are not sure a finding is right or worth keeping, or when the user should decide. Each suggestion is one self-contained sentence with an optional type. Duplicates of existing findings are skipped.',
    { project, suggestions, source: string.optional() }, ({ project, suggestions, source }) => result(() => store.suggestFindings(suggestions, { project, source })));
  server.tool('list_sessions', 'List sessions, newest first', { project: project.optional(), limit: z.number().int().positive().optional() }, ({ project, limit }) => result(() => store.listSessions().filter((s) => !project || s.project === project).slice(0, limit ?? 50)));

  // Store
  server.tool('store_stats', 'Counts by status, type and age', {}, () => result(() => store.stats()));
  server.tool('get_config', 'Read the store settings', {}, () => result(() => store.config()));
  server.tool('list_trash', 'List removed items', {}, () => result(() => store.listTrash()));
  server.tool('restore_trash', 'Put a removed item back', { id }, ({ id }) => result(() => store.restoreTrash(id)));
  await server.connect(new StdioServerTransport());
}
