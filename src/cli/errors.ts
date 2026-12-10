import { basename } from 'node:path';

// Exit codes shared by every command:
// 0 ok, 1 failure, 2 usage, 3 not found, 4 invalid input, 5 conflict or store busy.
export const EXIT = { ok: 0, failure: 1, usage: 2, notFound: 3, invalid: 4, conflict: 5 } as const;

// The code word --json errors carry for each exit status.
export const ERROR_NAMES: Record<number, string> = { [EXIT.failure]: 'failure', [EXIT.usage]: 'usage', [EXIT.notFound]: 'not_found', [EXIT.invalid]: 'invalid', [EXIT.conflict]: 'conflict' };

export class SurfaceError extends Error {
  readonly status: number;
  constructor(message: string, status = 1) {
    super(message);
    this.status = status;
  }
}

// Store messages are written for people but may quote a path the caller gave.
export function scrubPaths(message: string): string {
  return message.replace(/(?:[A-Za-z]:)?(?:[\\/][^\s'"`:,;)]+){2,}/g, '[path]');
}

function sentence(message: string): string {
  const m = scrubPaths(message).trim();
  // Capitalise plain words only: a leading key such as retentionDays stays as written.
  const lead = /^[a-z]+\s/.test(m) ? m.charAt(0).toUpperCase() + m.slice(1) : m;
  return lead.replace(/([^.!?])$/, '$1.');
}

// The line of Git's output that says what went wrong, without paths.
function gitReason(error: Error & { stderr?: string }): string {
  const lines = (error.stderr ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const reason = lines.find((l) => /^(fatal|error):/i.test(l)) ?? lines.find((l) => !/^(To|From|hint:) /.test(l));
  if (!reason) return sentence(error.message);
  return sentence(reason.replace(/^(fatal|error):\s*/i, ''));
}

const SYSCALL_VERBS: Record<string, string> = { open: 'open', read: 'read', write: 'write', mkdir: 'create', rename: 'replace', unlink: 'remove', rmdir: 'remove', scandir: 'list', stat: 'read', access: 'reach', copyfile: 'copy', spawn: 'run' };

export function describeError(error: unknown): SurfaceError {
  if (error instanceof SurfaceError) return error;
  if (error instanceof Error && error.name === 'GitError') {
    const e = error as Error & { args?: string[]; stderr?: string };
    const custom = !/^git .* failed/.test(e.message);
    return new SurfaceError(custom ? sentence(e.message) : `Git ${e.args?.[0] ?? 'command'} failed: ${gitReason(e)}`, EXIT.failure);
  }
  const code = (error as NodeJS.ErrnoException | null)?.code;
  // Name the file, never where it lives.
  const sys = error as NodeJS.ErrnoException | null;
  const file = sys?.path ? basename(sys.path) : undefined;
  const verb = sys?.syscall ? (SYSCALL_VERBS[sys.syscall.replace(/ .*/, '')] ?? 'use') : 'use';
  if (code?.startsWith('ERR_PARSE_ARGS_')) {
    const detail = error instanceof Error ? scrubPaths(error.message).split('\n')[0]!.replace(/\. To specify.*$/, '') : '';
    return new SurfaceError((detail ? detail.replace(/\.?$/, '. ') : 'Invalid command-line options. ') + 'See --help.', EXIT.usage);
  }
  const fromStore = error instanceof Error && error.name === 'VerdigrisError';
  switch (code) {
    case 'NOT_FOUND': return new SurfaceError(fromStore ? sentence(error.message) : 'Requested record was not found.', EXIT.notFound);
    case 'INVALID': return new SurfaceError(fromStore ? sentence(error.message) : 'Invalid input.', EXIT.invalid);
    case 'CONFLICT': return new SurfaceError(fromStore ? sentence(error.message) : 'That conflicts with what is already in the store.', EXIT.conflict);
    case 'LOCKED': return new SurfaceError('Store is busy with another writer. Try again in a moment.', EXIT.conflict);
    case 'EACCES': case 'EPERM': return new SurfaceError(file ? `Permission denied: could not ${verb} ${file}.` : 'Permission denied.');
    case 'ENOENT': return new SurfaceError(file ? `Could not ${verb} ${file}: it does not exist.` : 'A required file or program is missing.');
    case 'ENOSPC': return new SurfaceError(file ? `The disk is full: could not ${verb} ${file}.` : 'The disk is full.');
    case 'EROFS': return new SurfaceError(file ? `The store is on a read-only file system: could not ${verb} ${file}.` : 'The store is on a read-only file system.');
    default:
      // Unexpected file system errors still say which file and which error.
      if (file) return new SurfaceError(`Could not ${verb} ${file}${code ? ` (${code})` : ''}.`);
      return new SurfaceError(code && /^E[A-Z]+$/.test(code) ? `Operation failed (${code}).` : 'Operation failed.');
  }
}
