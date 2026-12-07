// config.json: known keys, validation and defaults.

import { CONFIG_FILE } from './layout.ts';
import { VerdigrisError } from './validate.ts';

export interface StoreConfig {
  retentionDays: number;
  retention: { archiveAfterDays: number; expireAfterDays: number };
  reviewBelow: number;
  hook: { scoreFloor: number; maxResults: number };
  keywords: { stop: string[]; minLength: number };
}

export const DEFAULT_CONFIG: StoreConfig = {
  retentionDays: 30,
  retention: { archiveAfterDays: 0, expireAfterDays: 0 },
  reviewBelow: 0.5,
  hook: { scoreFloor: 0.05, maxResults: 4 },
  keywords: { stop: [], minLength: 3 },
};

export interface ConfigKey { kind: 'int' | 'number' | 'words'; min?: number; max?: number; help: string }

export const CONFIG_KEYS: Readonly<Record<string, ConfigKey>> = {
  retentionDays: { kind: 'int', min: 1, max: 3650, help: 'Days removed items stay in the trash and ended sessions are kept.' },
  'retention.archiveAfterDays': { kind: 'int', min: 0, max: 3650, help: 'Archive projects with no new findings, tasks or sessions for this many days during maintenance. 0 turns it off.' },
  'retention.expireAfterDays': { kind: 'int', min: 0, max: 3650, help: 'Move findings superseded or retracted this many days ago to the trash during maintenance. 0 turns it off.' },
  reviewBelow: { kind: 'number', min: 0, max: 1, help: 'Findings recorded with a lower confidence wait in the review queue.' },
  'hook.scoreFloor': { kind: 'number', min: 0, max: 1, help: 'Lowest search score the prompt hook will inject.' },
  'hook.maxResults': { kind: 'int', min: 1, max: 10, help: 'Most findings the prompt hook injects at once.' },
  'keywords.stop': { kind: 'words', help: 'Extra words the prompt hook never searches for.' },
  'keywords.minLength': { kind: 'int', min: 2, max: 12, help: 'Shortest prompt word the hook searches for.' },
};

export function configGet(c: StoreConfig, key: string): unknown {
  return key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], c);
}

export function configPut(c: Record<string, unknown>, key: string, value: unknown): void {
  const parts = key.split('.');
  let o = c;
  for (const k of parts.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== 'object' || Array.isArray(o[k])) o[k] = {};
    o = o[k] as Record<string, unknown>;
  }
  if (value === undefined) delete o[parts[parts.length - 1]!];
  else o[parts[parts.length - 1]!] = value;
}

// Accepts typed values from JSON and strings from the command line.
export function parseConfigValue(key: string, value: unknown): unknown {
  const spec = CONFIG_KEYS[key];
  if (!spec) throw new VerdigrisError('INVALID', `unknown config key: ${key}. Known keys: ${Object.keys(CONFIG_KEYS).join(', ')}`);
  if (spec.kind === 'words') {
    const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,]+/) : null;
    if (!list || list.some((w) => typeof w !== 'string')) throw new VerdigrisError('INVALID', `${key} must be a list of words`);
    const words = [...new Set((list as string[]).map((w) => w.trim().toLowerCase()).filter(Boolean))];
    if (words.length > 500 || words.some((w) => w.length > 64)) throw new VerdigrisError('INVALID', `${key} allows up to 500 words of 64 characters`);
    return words;
  }
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  const ok = Number.isFinite(n) && (spec.kind === 'number' || Number.isInteger(n)) && n >= spec.min! && n <= spec.max!;
  if (!ok) {
    const what = spec.kind === 'int' ? 'a whole number' : 'a number';
    throw new VerdigrisError('INVALID', `${key} must be ${what} from ${spec.min} to ${spec.max}`);
  }
  return n;
}

export function normaliseConfig(raw: unknown): StoreConfig {
  const out = structuredClone(DEFAULT_CONFIG) as unknown as Record<string, unknown>;
  if (raw === undefined) return out as unknown as StoreConfig;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new VerdigrisError('INVALID', `${CONFIG_FILE} must hold a JSON object`);
  for (const key of Object.keys(CONFIG_KEYS)) {
    const v = configGet(raw as StoreConfig, key);
    if (v !== undefined) configPut(out, key, parseConfigValue(key, v));
  }
  return out as unknown as StoreConfig;
}
