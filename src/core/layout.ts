// Where things live inside a store.

export const FINDINGS_FILE = 'FINDINGS.md';
export const TASKS_FILE = 'tasks.md';
export const SUMMARY_FILE = 'summary.md';
export const SESSIONS_DIR = '.sessions';
export const INDEX_FILE = '.index.db';
export const CONFIG_FILE = 'config.json';
export const TRASH_DIR = '.trash';
export const ARCHIVE_DIR = '.archive';
// Where each project's repository is on this machine. Local: it holds absolute paths.
export const REPOS_FILE = '.repos.json';
export const STORE_GITIGNORE_LINES: readonly string[] = ['.index.db', '.index.db-*', '*.lock', '.sessions/*.lock', '*.tmp', '.trash/', '.repos.json'];
