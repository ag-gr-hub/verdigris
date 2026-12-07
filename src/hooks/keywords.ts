export const stopWords = new Set(`
  about after again all also and another any are around ask because been before being
  between both but can change check could did does doing done each else even every
  few find first for from get give had has have having help here how into its just
  know like look make many might more most much must need new now only other our out
  over please same see should show some something still such take tell than that the
  their them then there these they thing think this those through too try under until
  use used using very want was way were what when where which while who why will
  with within without work would you your
`.trim().split(/\s+/));

// rules come from the store config: extra stop words and the shortest word kept.
export function topKeywords(prompt: unknown, rules: { stop?: string[]; minLength?: number } = {}): string[] {
  if (typeof prompt !== 'string') return [];
  const extra = new Set(rules.stop ?? []);
  const min = rules.minLength ?? 3;
  const counts = new Map<string, number>();
  for (const [word] of prompt.toLowerCase().matchAll(/[\p{L}\p{N}_]+/gu)) {
    if (word.length < min || stopWords.has(word) || extra.has(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!).slice(0, 6);
}

// Keep inflected matches from the search index when measuring snippet overlap.
export function keywordRoot(word: string): string {
  if (!/^[a-z]{5,}$/.test(word)) return word;
  return word.replace(/(?:ations?|ates?)$/, 'at').replace(/(?:ing|ed|s)$/, '');
}
