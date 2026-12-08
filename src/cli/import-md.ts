// vg import-md: read Markdown notes from files or folders into a project. It
// previews by default; --apply writes through the project import, which merges.

import { nearDuplicates } from '../core/similar.ts';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import type { FindingType } from '../core/types.ts';
import { validProjectName, type ProjectExport, type VerdigrisStore } from '../core/store.ts';
import { noteKey, parseNotes, type NoteCandidate } from '../core/markdown.ts';
import { SurfaceError } from './errors.ts';

const MAX_FILES = 2000;
const MAX_BYTES = 2 * 1024 * 1024;
const SKIP_DIRS = new Set(['node_modules', '.git', '.trash', '.archive']);

export interface ImportFile { file: string; format: 'markdown' | 'findings'; findings: number; tasks: number; duplicates: number; withdrawn: number; skipped?: string }
export interface MarkdownImport {
  project: string;
  applied: boolean;
  created: boolean;
  files: ImportFile[];
  findings: { text: string; type?: FindingType; created: string; file: string; line: number }[];
  tasks: { text: string; done: boolean; file: string; line: number }[];
  duplicates: number;
  withdrawn: number;
  similar: { text: string; existing: string; existingText: string }[];   // kept, but close to a finding already there
}

// Files are named relative to the argument that found them, so output never holds a full path.
function collect(arg: string, index: number): { path: string; name: string }[] {
  let st;
  try { st = statSync(arg); } catch { throw new SurfaceError(`Path ${index} cannot be read. Check that it exists.`, 3); }
  if (st.isFile()) return [{ path: arg, name: basename(arg) }];
  if (!st.isDirectory()) throw new SurfaceError(`Path ${index} is not a file or folder.`, 4);
  const out: { path: string; name: string }[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /\.(md|markdown)$/i.test(entry.name)) {
        out.push({ path: full, name: join(basename(arg), relative(arg, full)).split(sep).join('/') });
        if (out.length > MAX_FILES) throw new SurfaceError(`Path ${index} holds more than ${MAX_FILES} Markdown files. Import a smaller folder.`, 4);
      }
    }
  };
  walk(arg);
  return out;
}

const stableId = (prefix: 'f' | 't', project: string, text: string) =>
  prefix + createHash('sha256').update(`${project}\0${noteKey(text)}`).digest('hex').slice(0, 8);

export function importMarkdown(store: VerdigrisStore, project: string, paths: string[], opts: { apply?: boolean; type?: FindingType } = {}): MarkdownImport {
  if (!paths.length) throw new SurfaceError('Give at least one Markdown file or folder to import.', 2);
  if (!validProjectName(project)) throw new SurfaceError(`Project name ${JSON.stringify(project)} is not valid. Use letters, digits, dots, dashes and underscores.`, 4);
  const files = paths.flatMap((p, i) => collect(p, i + 1));
  if (!files.length) throw new SurfaceError('No Markdown files found. Only .md and .markdown files are read.', 3);

  const exists = store.listProjects().includes(project);
  const seen = { finding: new Set<string>(), task: new Set<string>() };
  if (exists) {
    for (const f of store.getFindings(project)) seen.finding.add(noteKey(f.text));
    for (const t of store.getTasks(project)) seen.task.add(noteKey(t.text));
  }
  const today = new Date().toISOString().slice(0, 10);
  const result: MarkdownImport = { project, applied: false, created: !exists, files: [], findings: [], tasks: [], duplicates: 0, withdrawn: 0, similar: [] };
  const live = exists ? store.getFindings(project).filter((f) => f.status === 'active' || f.status === 'contradicted') : [];

  for (const { path, name } of files) {
    const st = statSync(path);
    if (st.size > MAX_BYTES) {
      result.files.push({ file: name, format: 'markdown', findings: 0, tasks: 0, duplicates: 0, withdrawn: 0, skipped: `larger than ${MAX_BYTES / 1024 / 1024} MB` });
      continue;
    }
    const mtime = st.mtime.toISOString().slice(0, 10);
    const parsed = parseNotes(readFileSync(path, 'utf8'), mtime > today ? today : mtime);
    const row: ImportFile = { file: name, format: parsed.format, findings: 0, tasks: 0, duplicates: 0, withdrawn: parsed.withdrawn };
    for (const item of parsed.items as NoteCandidate[]) {
      const key = noteKey(item.text);
      if (seen[item.kind].has(key)) { row.duplicates++; continue; }
      seen[item.kind].add(key);
      if (item.kind === 'task') { result.tasks.push({ text: item.text, done: !!item.done, file: name, line: item.line }); row.tasks++; }
      else {
        const type = item.type ?? opts.type;
        result.findings.push({ text: item.text, ...(type ? { type } : {}), created: item.created > today ? today : item.created, file: name, line: item.line });
        const close = nearDuplicates(item.text, live, 1)[0];
        if (close) result.similar.push({ text: item.text, existing: close.item.id, existingText: close.item.text });
        row.findings++;
      }
    }
    result.duplicates += row.duplicates;
    result.withdrawn += row.withdrawn;
    result.files.push(row);
  }

  if (!opts.apply || (!result.findings.length && !result.tasks.length)) return result;
  const data: ProjectExport = {
    format: 'verdigris-project', version: 1, project, exported: new Date().toISOString(), summary: '',
    findings: result.findings.map((f) => ({ id: stableId('f', project, f.text), project, text: f.text, status: 'active', created: f.created, source: `import:${f.file}`, ...(f.type ? { type: f.type } : {}) })),
    tasks: result.tasks.map((t) => ({ id: stableId('t', project, t.text), project, text: t.text, done: t.done, created: today })),
  };
  store.importProject(data, { merge: true });
  return { ...result, applied: true };
}

const clip = (text: string) => text.length > 90 ? text.slice(0, 89) + '…' : text;

export function describeMarkdownImport(r: MarkdownImport): string {
  const n = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
  const lines: string[] = [];
  for (const f of r.files) {
    if (f.skipped) { lines.push(`${f.file}: skipped, ${f.skipped}`); continue; }
    const extra = [f.duplicates && `${f.duplicates} already present`, f.withdrawn && `${f.withdrawn} withdrawn left out`].filter(Boolean).join(', ');
    lines.push(`${f.file}${f.format === 'findings' ? ' (findings file)' : ''}: ${n(f.findings, 'finding')}, ${n(f.tasks, 'task')}${extra ? `; ${extra}` : ''}`);
  }
  if (!r.applied) {
    const sample = [...r.findings.slice(0, 8).map((f) => `  ${f.created} ${f.type ? `[${f.type}] ` : ''}${f.text.length > 90 ? f.text.slice(0, 89) + '…' : f.text}`),
      ...r.tasks.slice(0, 4).map((t) => `  [${t.done ? 'x' : ' '}] ${t.text.length > 90 ? t.text.slice(0, 89) + '…' : t.text}`)];
    if (sample.length) lines.push('', ...sample);
    const more = r.findings.length + r.tasks.length - sample.length;
    if (more > 0) lines.push(`  and ${more} more`);
  }
  if (r.similar.length) {
    lines.push('', `${n(r.similar.length, 'finding')} read the same as one already in ${r.project}; ${r.applied ? 'they were imported' : 'they will be imported'} anyway. Supersede or remove the older one if so:`);
    for (const s of r.similar.slice(0, 5)) lines.push(`  ${s.existing} ${clip(s.existingText)}`, `    new: ${clip(s.text)}`);
    if (r.similar.length > 5) lines.push(`  and ${r.similar.length - 5} more`);
  }
  const total = `${n(r.findings.length, 'finding')} and ${n(r.tasks.length, 'task')}`;
  lines.push('', r.applied ? `Imported ${total} into ${r.project}${r.created ? ', a new project' : ''}.`
    : r.findings.length || r.tasks.length ? `Would import ${total} into ${r.project}${r.created ? ', a new project' : ''}. Run again with --apply to write them.`
      : 'Nothing new to import.');
  return lines.join('\n');
}
