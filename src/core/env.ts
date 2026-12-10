// An environment variable that is unset, empty or only whitespace counts as
// unset, so `VAR=` never turns into the current folder or an empty path.
export function envValue(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env[name];
  return value === undefined || value.trim() === '' ? undefined : value;
}
