// Query expansion for search, local and dependency-free.
//
// Each query word becomes a concept with weighted variants:
//   - the word itself (1.0), matched by the index's stemmer and as a prefix,
//   - abbreviations the store itself spells out, such as "Dead letter queue (DLQ)"
//     or "Kubernetes (k8s)" (0.9),
//   - synonyms from a small table of everyday engineering vocabulary, kept only when
//     the store uses them (0.8),
//   - for a word the store never uses, the closest words it does use, by trigram
//     overlap and edit distance, to catch typos (0.7).
// Variants are kept only when the store uses them, so expansion never adds a word
// that matches nothing.

export interface Variant { text: string; weight: number; phrase: boolean }
export interface Concept { word: string; variants: Variant[] }

// Groups of words that mean the same thing in project notes. Multi-word entries are
// matched as phrases. Keep groups tight: a loose synonym costs more precision than
// it gains recall.
const SYNONYM_GROUPS: string[][] = [
  ['db', 'database', 'databases'],
  ['auth', 'authentication', 'login', 'oauth', 'sign in'],
  ['config', 'configuration', 'settings'],
  ['env', 'environment'],
  ['vars', 'variables'],
  ['var', 'variable'],
  ['cert', 'certificate'],
  ['ssl', 'tls'],
  ['k8s', 'kubernetes'],
  ['a11y', 'accessibility'],
  ['i18n', 'l10n', 'translation', 'translations', 'localisation', 'localization', 'internationalization'],
  ['perf', 'performance'],
  ['repo', 'repository'],
  ['deps', 'dependencies'],
  ['msg', 'message'],
  ['msgs', 'messages'],
  ['err', 'error'],
  ['docs', 'documentation'],
  ['pr', 'pull request'],
  ['mfa', '2fa', 'two factor'],
  ['oom', 'out of memory'],
  ['app', 'application'],
  ['spa', 'single page app'],
  ['cost', 'costs', 'bill', 'spend', 'price'],
  ['coupon', 'coupons', 'discount', 'promo', 'voucher'],
  ['yearly', 'annual', 'annually'],
  ['monthly', 'each month', 'every month'],
  ['weekly', 'every week'],
  ['nightly', 'every night'],
  ['throttle', 'throttling', 'rate limit', 'rate limiting'],
  ['manual', 'manually', 'by hand'],
  ['vat', 'tax'],
  ['check', 'validate', 'verify'],
  ['crash', 'crashes', 'panic', 'exception'],
  ['slow', 'latency'],
  ['delete', 'remove', 'drop'],
  ['start', 'boot', 'startup'],
  ['stop', 'halt'],
  ['rollback', 'roll back', 'revert'],
  ['deploy', 'deployment', 'release', 'rollout'],
  ['queue', 'queues'],
  ['dupe', 'duplicate', 'duplicates'],
  ['dedupe', 'deduplicate'],
  ['secret', 'secrets', 'credentials'],
  ['key', 'keys', 'token', 'tokens'],
  ['page', 'pages', 'paging', 'alert', 'alerts'],
  ['cache', 'cached', 'caching'],
  ['edge', 'cdn'],
  ['icon', 'icons'],
  ['screen reader', 'screen readers', 'aria'],
  ['deep link', 'deep links'],
  ['routing', 'routes', 'router'],
  ['bucket', 'buckets', 's3'],
  ['backup', 'backups', 'snapshot'],
  ['test', 'tests', 'verify'],
  ['timeout', 'timeouts', 'times out', 'timed out'],
  ['retry', 'retries', 'retried'],
  ['webhook', 'webhooks', 'callback'],
  ['pool', 'pooling', 'pooler'],
  ['upgrade', 'upgrades'],
  ['email', 'emails', 'mail'],
];

const SYNONYMS = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  for (const w of group) SYNONYMS.set(w, [...new Set([...(SYNONYMS.get(w) ?? []), ...group.filter((x) => x !== w)])]);
}

const WORD = /[\p{L}\p{N}_]+/gu;

function trigrams(word: string): Set<string> {
  const padded = `  ${word} `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= padded.length; i++) out.add(padded.slice(i, i + 3));
  return out;
}

// Optimal string alignment distance, which counts a swap of neighbours as one edit.
export function editDistance(a: string, b: string, limit = 3): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
      best = Math.min(best, v);
    }
    if (best > limit) return limit + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length]!;
}

// What expansion needs from the store. The store answers from its search index, so
// nothing is scanned unless a query asks for it.
export interface Lexicon {
  known(word: string): boolean;            // the store has the word, or a word starting with it
  near(word: string): string[];            // close terms for a word the store lacks
  abbreviationsOf(word: string): string[]; // long forms the store spells out for a short one
}

// Index terms are stems ("translations" is held as "translat"), so a typed word is
// compared with each stem over the part of the word the stem would cover.
export class StemIndex {
  private readonly grams = new Map<string, number[]>();
  private readonly terms: string[] = [];
  private readonly docs: number[] = [];

  constructor(rows: Iterable<{ term: string; doc: number }>) {
    for (const { term, doc } of rows) {
      if (term.length < 4 || /^\d+$/.test(term)) continue;
      const i = this.terms.push(term) - 1;
      this.docs.push(doc);
      for (const g of trigrams(term)) {
        const list = this.grams.get(g);
        if (list) list.push(i); else this.grams.set(g, [i]);
      }
    }
  }

  near(word: string, max = 2): string[] {
    if (word.length < 4) return [];
    const shared = new Map<number, number>();
    for (const g of trigrams(word)) for (const i of this.grams.get(g) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
    const scored: [string, number, number][] = [];
    for (const [i, n] of shared) {
      const term = this.terms[i]!;
      if (n < 2) continue;
      const limit = term.length <= 5 ? 1 : 2;
      let d = limit + 1;
      for (let k = Math.max(term.length - 1, word.length - 4); k <= Math.min(word.length, term.length + 2); k++) {
        d = Math.min(d, editDistance(word.slice(0, k), term, limit));
      }
      if (d <= limit && term !== word) scored.push([term, d, this.docs[i]!]);
    }
    scored.sort((a, b) => a[1] - b[1] || b[2] - a[2] || a[0].localeCompare(b[0]));
    return scored.slice(0, max).map((x) => x[0]);
  }
}

// Long forms a text spells out for a short word: "Dead letter queue (DLQ)",
// "DLQ (dead letter queue)" and "Kubernetes (k8s)" all count.
export function spelledOut(body: string, short: string): string[] {
  const s = short.toLowerCase();
  const out = new Set<string>();
  for (const m of body.matchAll(/([\p{L}][\p{L}\p{N} -]{1,80}?)\s*\(([\p{L}][\p{L}\p{N}]{1,9})\)/gu)) {
    if (m[2]!.toLowerCase() !== s) continue;
    const words = m[1]!.toLowerCase().match(WORD) ?? [];
    for (let k = Math.min(words.length, 6); k >= 1; k--) {
      const tail = words.slice(-k);
      if (tail.map((w) => w[0]).join('') === s || (k === 1 && numeronymFits(s, tail[0]!))) { out.add(tail.join(' ')); break; }
    }
  }
  for (const m of body.matchAll(/\b([\p{L}][\p{L}\p{N}]{1,9})\s*\(([\p{L}][\p{L}\p{N} -]{2,80}?)\)/gu)) {
    if (m[1]!.toLowerCase() !== s) continue;
    const words = m[2]!.toLowerCase().match(WORD) ?? [];
    if (words.map((w) => w[0]).join('') === s) out.add(words.join(' '));
  }
  out.delete(s);
  return [...out];
}

function numeronymFits(short: string, word: string): boolean {
  const m = /^([a-z])(\d{1,2})([a-z])$/.exec(short);
  return !!m && word.length === Number(m[2]) + 2 && word[0] === m[1] && word[word.length - 1] === m[3];
}

export function expandQuery(words: string[], vocab: Lexicon): Concept[] {
  return words.map((word) => {
    const variants: Variant[] = [{ text: word, weight: 1, phrase: false }];
    const add = (text: string, weight: number) => {
      if (variants.some((v) => v.text === text)) return;
      const parts = text.match(WORD) ?? [];
      if (!parts.length || !parts.every((p) => vocab.known(p))) return;
      variants.push({ text: parts.join(' '), weight, phrase: parts.length > 1 });
    };
    for (const a of vocab.abbreviationsOf(word)) add(a, 0.9);
    for (const s of SYNONYMS.get(word) ?? []) add(s, 0.8);
    if (!vocab.known(word)) for (const n of vocab.near(word)) add(n, 0.7);
    return { word, variants };
  });
}
