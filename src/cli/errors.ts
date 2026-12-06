export class SurfaceError extends Error {
  readonly status: number;
  constructor(message: string, status = 1) {
    super(message);
    this.status = status;
  }
}

export function describeError(error: unknown): SurfaceError {
  if (error instanceof SurfaceError) return error;
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code?.startsWith('ERR_PARSE_ARGS_')) return new SurfaceError('Invalid command-line options. See --help.', 2);
  switch (code) {
    case 'NOT_FOUND': return new SurfaceError('Requested record was not found.', 3);
    case 'INVALID': return new SurfaceError('Invalid input.', 4);
    case 'LOCKED': return new SurfaceError('Store is locked.');
    case 'EACCES': case 'EPERM': return new SurfaceError('Permission denied.');
    case 'ENOENT': return new SurfaceError('Required file or executable is missing.');
    default: return new SurfaceError('Operation failed.');
  }
}
