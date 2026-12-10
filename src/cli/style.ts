// Terminal colour, only when stdout is a terminal and NO_COLOR is unset.
// FORCE_COLOR turns it on for piped output.

// Brand mid tones, since the terminal background could be light or dark:
// burnished and patina from the ramp, line for muted text, and danger halfway
// between its light (#9B3534) and dark (#FFAAA0) theme values.
const HEX = {
  copper: '#BC7049',
  verdigris: '#59937A',
  muted: '#788D80',
  danger: '#CD6F6A',
} as const;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
export const TONES = HEX;

export type Tone = keyof typeof HEX | 'bold';

export function colourEnabled(stream: NodeJS.WriteStream = process.stdout): boolean {
  if (process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '') return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return !!stream.isTTY && process.env.TERM !== 'dumb';
}

export function paint(text: string, tone: Tone, on = colourEnabled()): string {
  if (!on) return text;
  if (tone === 'bold') return `\x1b[1m${text}\x1b[22m`;
  const [r, g, b] = rgb(HEX[tone]);
  return `\x1b[38;2;${r};${g};${b}m${text}\x1b[39m`;
}

// A copper disc going green: one line, used at the top of status and help.
export function banner(on = colourEnabled()): string {
  if (!on) return 'verdigris';
  return paint('●', 'copper', on) + paint('●', 'verdigris', on) + ' ' + paint('verdigris', 'bold', on);
}

// "1 task", "2 tasks": every count the CLI prints goes through here.
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
