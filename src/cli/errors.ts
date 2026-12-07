// Exit codes shared by every command:
// 0 ok, 1 failure, 2 usage, 3 not found, 4 invalid input, 5 conflict or store busy.
export const EXIT = { ok: 0, failure: 1, usage: 2, notFound: 3, invalid: 4, conflict: 5 } as const;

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

export function describeError(error: unknown): SurfaceError {
  if (error instanceof SurfaceError) return error;
  const code = (error as NodeJS.ErrnoException | null)?.code;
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
    case 'EACCES': case 'EPERM': return new SurfaceError('Permission denied.');
    case 'ENOENT': return new SurfaceError('Required file or executable is missing.');
    default: return new SurfaceError('Operation failed.');
  }
}
