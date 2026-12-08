// Near-duplicate detection for findings: plain word comparison, no model.
//
// Two texts are near-duplicates when they use the same content words, ignoring case,
// punctuation, word order, filler words such as "the" or "is", plural and tense endings, and
// a spelling slip or two. Changing or adding any content word makes them different, as do a
// different number, a negation that applies to another word, or a pair of opposite words
// (before/after, http/https), because those are what change a finding's meaning. This is
// conservative on purpose: a reworded finding is not caught, and a finding wrongly refused
// would be worse. test/fixtures/near-duplicates.json holds the labelled pairs it is measured on.

import { normalText } from './validate.ts';

// Words that carry little meaning on their own. Kept short on purpose: words such as
// "before", "after", "not" or "only" change what a finding says and must count.
const FILLER = new Set(`
  a an and are as at be been being but by can could did do does for from had has have
  he her his i if in into is it its may me might must my of on or our shall she should
  so that the their them then there these they this those to too us was we were what
  when where which while who why will with would you your also just very really get gets
  got per
`.trim().split(/\s+/));

const NEGATION = new Set(['not', 'no', 'never', 'none', 'nothing', 'neither', 'nor', 'without', 'cannot']);

// Words that reverse a finding's meaning when swapped for their partner.
const OPPOSITES: [string, string][] = [
  ['before', 'after'], ['enable', 'disable'], ['enabled', 'disabled'], ['true', 'false'], ['sync', 'async'],
  ['synchronous', 'asynchronous'], ['min', 'max'], ['minimum', 'maximum'], ['increase', 'decrease'],
  ['always', 'never'], ['allow', 'deny'], ['allow', 'block'], ['accept', 'reject'], ['start', 'end'],
  ['first', 'last'], ['open', 'close'], ['on', 'off'], ['upper', 'lower'], ['read', 'write'],
  ['input', 'output'], ['client', 'server'], ['local', 'remote'], ['ascending', 'descending'],
  ['old', 'new'], ['older', 'newer'], ['oldest', 'newest'], ['more', 'less'], ['higher', 'lower'],
  ['faster', 'slower'], ['dev', 'prod'], ['development', 'production'], ['staging', 'production'],
  ['include', 'exclude'], ['inside', 'outside'], ['public', 'private'], ['required', 'optional'],
  ['success', 'failure'], ['add', 'remove'], ['above', 'below'], ['left', 'right'], ['up', 'down'],
  ['debug', 'release'], ['valid', 'invalid'], ['safe', 'unsafe'], ['supported', 'unsupported'],
  ['encrypt', 'decrypt'], ['import', 'export'], ['upload', 'download'], ['push', 'pull'],
  ['lock', 'unlock'], ['mount', 'unmount'], ['install', 'uninstall'], ['show', 'hide'],
  ['visible', 'hidden'], ['allowed', 'forbidden'], ['pass', 'fail'], ['passes', 'fails'],
  ['utc', 'local'], ['monday', 'friday'], ['daily', 'weekly'], ['weekly', 'monthly'], ['daily', 'monthly'],
  ['nightly', 'weekly'], ['hourly', 'daily'], ['windows', 'linux'], ['windows', 'macos'], ['linux', 'macos'],
  ['chromium', 'firefox'], ['chromium', 'webkit'], ['firefox', 'webkit'], ['npm', 'pnpm'], ['npm', 'yarn'],
  ['pnpm', 'yarn'], ['get', 'post'], ['get', 'put'], ['post', 'put'], ['tabs', 'spaces'], ['ipv4', 'ipv6'],
  ['http', 'https'], ['seconds', 'minutes'], ['minutes', 'hours'], ['hours', 'days'], ['days', 'weeks'],
  ['ms', 'seconds'], ['kb', 'mb'], ['mb', 'gb'], ['latest', 'pinned'], ['main', 'master'],
];

const NUMBER_WORDS = new Set(`zero one two three four five six seven eight nine ten eleven twelve
  fifteen twenty thirty forty fifty sixty hundred thousand million billion half quarter double
  twice once first second third fourth fifth`.split(/\s+/));

// Light stemming, so "cache", "caches" and "cached" are one word.
function stem(word: string): string {
  if (word.length >= 5) return word.replace(/(?:ing|ed|es|s|e)$/, '');
  return word.length === 4 && /[^su]s$/.test(word) ? word.slice(0, -1) : word;
}

const OPPOSITE_STEMS = OPPOSITES.map(([a, b]) => [stem(a), stem(b)] as const);

export interface Shape {
  text: string;          // normalised
  raw: Set<string>;      // content words as written
  words: Set<string>;    // the same, stemmed
  numbers: string;       // the numbers it mentions, in digits or words
  negated: string;       // the word each negation applies to
}

export function shape(text: string): Shape {
  const norm = normalText(text)
    .replace(/\bcan['’]t\b/g, 'cannot').replace(/\bwon['’]t\b/g, 'will not').replace(/n['’]t\b/g, ' not')
    .replace(/\bcan not\b/g, 'cannot').replace(/(\p{L})['’]s\b/gu, '$1').replace(/\bvia\b/g, 'through');
  const raw = new Set<string>();
  const words = new Set<string>();
  const numbers = new Set<string>();
  const negated: string[] = [];
  let negating = false;
  for (const [token] of norm.matchAll(/\d+(?:[.:,]\d+)*|[\p{L}_][\p{L}\p{N}_]*/gu)) {
    if (/^\d/.test(token) || NUMBER_WORDS.has(token)) { numbers.add(token); continue; }
    if (NEGATION.has(token)) { negating = true; continue; }
    if (FILLER.has(token)) continue;
    if (negating) { negated.push(stem(token)); negating = false; }
    raw.add(token);
    words.add(stem(token));
  }
  if (negating) negated.push('');
  return { text: norm, raw, words, numbers: [...numbers].sort().join(' '), negated: negated.sort().join(' ') };
}

function opposed(a: Set<string>, b: Set<string>, pairs: readonly (readonly [string, string])[]): boolean {
  return pairs.some(([x, y]) => (a.has(x) && !a.has(y) && b.has(y) && !b.has(x)) || (a.has(y) && !a.has(x) && b.has(x) && !b.has(y)));
}

// Edit distance, stopping early once it passes max.
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...row) > max) return max + 1;
    prev = row;
  }
  return prev[b.length]!;
}

// Words in one text and not the other must pair up as spelling slips: long enough, the
// same first letter, and at most two edits apart.
function slips(a: string[], b: string[]): boolean {
  if (a.length !== b.length || a.length > 2) return false;
  const left = [...b];
  for (const w of a) {
    const i = left.findIndex((v) => w.length >= 6 && v.length >= 6 && w[0] === v[0] && distance(w, v, 2) <= 2);
    if (i < 0) return false;
    left.splice(i, 1);
  }
  return true;
}

export const NEAR = { minWords: 3 } as const;

// Compares two findings. score is the share of content words they have in common, for
// display; near says whether they read as the same finding.
export function compare(a: Shape | string, b: Shape | string): { near: boolean; score: number } {
  const x = typeof a === 'string' ? shape(a) : a;
  const y = typeof b === 'string' ? shape(b) : b;
  let both = 0;
  for (const w of x.words) if (y.words.has(w)) both++;
  const either = x.words.size + y.words.size - both;
  const score = x.text === y.text ? 1 : either ? both / either : 0;
  if (x.text === y.text) return { near: true, score };
  const same = x.numbers === y.numbers && x.negated === y.negated && Math.min(x.words.size, y.words.size) >= NEAR.minWords &&
    !opposed(x.words, y.words, OPPOSITE_STEMS) && !opposed(x.raw, y.raw, OPPOSITES) &&
    slips([...x.words].filter((w) => !y.words.has(w)), [...y.words].filter((w) => !x.words.has(w)));
  return { near: same, score: Math.round(score * 100) / 100 };
}

// Imports compare every new finding with every finding there, so shapes are kept a while.
const shapes = new Map<string, Shape>();
function shaped(text: string): Shape {
  let s = shapes.get(text);
  if (!s) {
    if (shapes.size >= 20000) shapes.clear();
    shapes.set(text, s = shape(text));
  }
  return s;
}

// The candidates that read as the same finding as text, closest first.
export function nearDuplicates<T extends { text: string }>(text: string, candidates: T[], limit = 3): { item: T; score: number }[] {
  const s = shaped(text);
  return candidates
    .map((item) => ({ item, ...compare(s, shaped(item.text)) }))
    .filter((m) => m.near)
    .sort((p, q) => q.score - p.score)
    .slice(0, limit)
    .map(({ item, score }) => ({ item, score }));
}
